import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { tokenize } from "./bm25.js";
import { splitFrontmatter } from "./frontmatter.js";
import { listingTokens } from "./scan.js";

// Audits installed skills for silent truncation risks, frontmatter bugs,
// oversized bodies (post-compaction truncation), duplicate copies, name collisions,
// and overlapping trigger descriptions.

const ENTRY_CHAR_CAP = 1536;
const SHORT_DESC_CHARS = 25;
const COMPACTION_BODY_LINES = 500;
const COMPACTION_BODY_CHARS = 20000;
const OVERLAP_THRESHOLD = 0.58;

function detectUnquotedColon(headLines) {
  let inBlock = false;
  let blockIndent = 0;
  for (const raw of headLines) {
    const trimmed = raw.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const indent = raw.match(/^\s*/)[0].length;
    if (inBlock) {
      if (indent > blockIndent) continue;
      inBlock = false;
    }
    const m = raw.match(/^\s*([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
    if (!m) continue;
    const val = m[2].trim();
    if (/^[|>][+-]?$/.test(val)) {
      inBlock = true;
      blockIndent = indent;
      continue;
    }
    if (!val || val.startsWith('"') || val.startsWith("'") || val.startsWith("[") || val.startsWith("{")) continue;
    const noComment = val.replace(/\s+#.*$/, "");
    if (/:\s/.test(noComment)) return m[1];
  }
  return null;
}

function entryChars(s) {
  // Approximate XML/list wrapper + name + description cost in harness system prompts.
  return `<skill><name>${s.name}</name><description>${s.description}</description></skill>\n`.length;
}

export function auditSkills(skills, duplicates = [], { budget8k = 8000, budget16k = 16000 } = {}) {
  const issues = [];
  const active = skills.filter((s) => !s.hiddenByTaproot && !s.hiddenByCodex && !s.parkedByTaproot && !s.manualOnly);

  let flatChars = 0;
  let activeChars = 0;
  let cutAt8k = 0;
  let cutAt16k = 0;
  let runningActive = 0;

  for (const s of skills) flatChars += entryChars(s);
  for (const s of active) {
    const c = entryChars(s);
    runningActive += c;
    activeChars += c;
    if (runningActive > budget8k) cutAt8k++;
    if (runningActive > budget16k) cutAt16k++;
  }

  // Group distinct skills by exact name to catch collisions.
  const byName = new Map();
  for (const s of skills) {
    if (!byName.has(s.name)) byName.set(s.name, []);
    byName.get(s.name).push(s);
  }
  for (const [name, list] of byName) {
    if (list.length > 1) {
      issues.push({
        severity: "error",
        code: "name-collision",
        skill: name,
        message: `${list.length} different skills share the name "${name}": ${list.map((x) => x.path).join(" vs ")}`,
      });
    }
  }

  for (const d of duplicates) {
    issues.push({
      severity: "info",
      code: "duplicate-copy",
      skill: d.skill.name,
      message: `Identical copy of "${d.skill.name}" skipped at ${d.skill.dir} (already loaded from ${d.of.dir})`,
    });
  }

  for (const s of skills) {
    let raw = "";
    try { raw = readFileSync(s.path, "utf8"); } catch { continue; }
    const { headLines } = splitFrontmatter(raw);

    if (!s.hasFrontmatter) {
      issues.push({
        severity: "error",
        code: "missing-frontmatter",
        skill: s.name,
        path: s.path,
        message: `${s.name}: SKILL.md has no YAML frontmatter block (---).`,
      });
    } else {
      const badKey = detectUnquotedColon(headLines);
      if (badKey) {
        issues.push({
          severity: "warn",
          code: "unquoted-colon",
          skill: s.name,
          path: s.path,
          message: `${s.name}: unquoted ": " inside frontmatter field "${badKey}" can break strict YAML parsers; wrap the value in quotes.`,
        });
      }
    }

    if (!s.description) {
      issues.push({
        severity: "error",
        code: "missing-description",
        skill: s.name,
        path: s.path,
        message: `${s.name}: missing description (cannot auto-trigger or rank well in search).`,
      });
    } else {
      if (s.description.length < SHORT_DESC_CHARS) {
        issues.push({
          severity: "warn",
          code: "short-description",
          skill: s.name,
          path: s.path,
          message: `${s.name}: description is very short (${s.description.length} chars); add clear trigger phrases.`,
        });
      }
      if (s.description.length > ENTRY_CHAR_CAP) {
        issues.push({
          severity: "warn",
          code: "long-description",
          skill: s.name,
          path: s.path,
          message: `${s.name}: description is ${s.description.length} chars (exceeds Claude Code's ${ENTRY_CHAR_CAP}-char per-skill cap and will be truncated).`,
        });
      }
    }

    if (s.declaredName && s.folderName && s.declaredName !== s.folderName && !s.isPlugin) {
      issues.push({
        severity: "info",
        code: "name-mismatch",
        skill: s.name,
        path: s.path,
        message: `${s.name}: frontmatter name "${s.declaredName}" differs from folder "${s.folderName}" (agentskills.io spec recommends matching names).`,
      });
    }

    if ((s.bodyLines > COMPACTION_BODY_LINES || s.bodyChars > COMPACTION_BODY_CHARS) && !existsSync(join(s.dir, "references"))) {
      issues.push({
        severity: "warn",
        code: "compaction-cliff",
        skill: s.name,
        path: s.path,
        message: `${s.name}: SKILL.md body is ${s.bodyLines} lines (${Math.round(s.bodyChars / 1024)} KB) with no references/ folder; long skills risk post-compaction truncation (~5,000 tokens).`,
      });
    }
  }

  // Trigger overlap check: pairs of skills competing for nearly identical words.
  const tokenSets = skills.map((s) => new Set(tokenize(`${s.name.replace(/[-_]/g, " ")} ${s.description}`)));
  const overlaps = [];
  for (let i = 0; i < skills.length; i++) {
    if (tokenSets[i].size < 5) continue;
    for (let j = i + 1; j < skills.length; j++) {
      if (tokenSets[j].size < 5 || skills[i].name === skills[j].name) continue;
      let shared = 0;
      for (const t of tokenSets[i]) if (tokenSets[j].has(t)) shared++;
      if (shared < 5) continue;
      const union = tokenSets[i].size + tokenSets[j].size - shared;
      const jaccard = shared / union;
      if (jaccard >= OVERLAP_THRESHOLD) {
        overlaps.push({ a: skills[i].id, b: skills[j].id, similarity: +jaccard.toFixed(2) });
      }
    }
  }
  overlaps.sort((x, y) => y.similarity - x.similarity);
  for (const ov of overlaps.slice(0, 10)) {
    issues.push({
      severity: "warn",
      code: "trigger-overlap",
      skill: `${ov.a}, ${ov.b}`,
      message: `High trigger overlap (${Math.round(ov.similarity * 100)}% keyword similarity) between "${ov.a}" and "${ov.b}"; differentiate when each should run.`,
    });
  }

  const counts = {
    error: issues.filter((x) => x.severity === "error").length,
    warn: issues.filter((x) => x.severity === "warn").length,
    info: issues.filter((x) => x.severity === "info").length,
  };

  return {
    summary: {
      totalSkills: skills.length,
      activeListedSkills: active.length,
      flatListingChars: flatChars,
      activeListingChars: activeChars,
      flatListingTokens: skills.reduce((a, s) => a + listingTokens(s), 0),
      activeListingTokens: active.reduce((a, s) => a + listingTokens(s), 0),
      atRisk8kBudget: cutAt8k,
      atRisk16kBudget: cutAt16k,
      counts,
    },
    issues,
  };
}

export function formatDoctorReport(report) {
  const s = report.summary;
  const fmt = (n) => n.toLocaleString("en-US");
  const lines = [
    `Taproot doctor: ${s.totalSkills} skills checked (${s.activeListedSkills} currently in the always-on list)`,
    `Always-on listing size: ${fmt(s.activeListingChars)} chars (~${fmt(s.activeListingTokens)} tokens); all flat would be ${fmt(s.flatListingChars)} chars (~${fmt(s.flatListingTokens)} tokens).`,
  ];
  if (s.atRisk8kBudget > 0) {
    lines.push(
      `Budget warning: ${s.atRisk8kBudget} of ${s.activeListedSkills} active skills sit past an 8,000-char listing budget (1% of 200k context)` +
      (s.atRisk16kBudget > 0 ? `, and ${s.atRisk16kBudget} sit past 16,000 chars.` : ".") +
      " Run `taproot hide --hint <CLAUDE.md|AGENTS.md>` to route them cleanly."
    );
  } else {
    lines.push("Budget check: active always-on skill listing fits comfortably inside an 8,000-char budget.");
  }

  if (!report.issues.length) {
    lines.push("\nNo skill issues found.");
    return lines.join("\n");
  }

  lines.push(`\nFindings: ${s.counts.error} error(s), ${s.counts.warn} warning(s), ${s.counts.info} note(s)`);
  for (const sev of ["error", "warn", "info"]) {
    const group = report.issues.filter((i) => i.severity === sev);
    if (!group.length) continue;
    const heading = sev === "error" ? "Errors" : sev === "warn" ? "Warnings" : "Notes";
    lines.push(`\n${heading}:`);
    for (const item of group) lines.push(`  [${item.code}] ${item.message}`);
  }
  return lines.join("\n");
}
