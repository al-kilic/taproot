import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { splitFrontmatter } from "./frontmatter.js";
import { PARK_DIR_NAME } from "./scan.js";

// 1. Flag mode (Claude Code, Cursor, GitHub Copilot):
// Adds one marked frontmatter line. The harness leaves the skill out of the model's
// always-on context, `/skill-name` keeps working, and `restore` removes the line cleanly.
export const MARK = "disable-model-invocation: true # taproot";
const MARK_RE = /^disable-model-invocation:.*# taproot\r?\n/m;

export function addMark(text) {
  if (MARK_RE.test(text)) return null; // already hidden by us
  const { headLines } = splitFrontmatter(text);
  if (!headLines.length) return null; // no frontmatter, leave it alone
  if (headLines.some((l) => /^disable-model-invocation:/.test(l))) return null; // user set it already
  return text.replace(/^---\r?\n/, (m) => m + MARK + "\n");
}

export function removeMark(text) {
  return MARK_RE.test(text) ? text.replace(MARK_RE, "") : null;
}

export function hideSkills(skills, { dryRun = false } = {}) {
  const changed = [];
  for (const s of skills) {
    if (s.isPlugin) continue;
    const next = addMark(readFileSync(s.path, "utf8"));
    if (next === null) continue;
    if (!dryRun) writeFileSync(s.path, next);
    changed.push(s);
  }
  return changed;
}

export function restoreSkills(skills, { dryRun = false } = {}) {
  const changed = [];
  for (const s of skills) {
    if (s.isPlugin) continue;
    const next = removeMark(readFileSync(s.path, "utf8"));
    if (next === null) continue;
    if (!dryRun) writeFileSync(s.path, next);
    changed.push(s);
  }
  return changed;
}

// 2. Codex sidecar mode (`<skill>/agents/openai.yaml`):
// Sets `policy.allow_implicit_invocation: false # taproot` so Codex CLI omits the skill
// from automatic context injection while keeping `$skill-name` manual invocation active.
const CODEX_CREATED = "# taproot-created";
const CODEX_LINE = "  allow_implicit_invocation: false # taproot";
const CODEX_LINE_RE = /^[ \t]*allow_implicit_invocation:.*#\s*taproot\r?\n?/m;

export function addCodexMark(text) {
  if (CODEX_LINE_RE.test(text)) return null;
  if (/^[ \t]*allow_implicit_invocation\s*:/m.test(text)) return null; // user configured already
  if (/^policy\s*:\s*$/m.test(text)) {
    return text.replace(/^policy\s*:\s*\r?\n/m, (m) => m + CODEX_LINE + "\n");
  }
  const sep = text.endsWith("\n") || text.length === 0 ? "" : "\n";
  return `${text}${sep}policy: # taproot\n${CODEX_LINE}\n`;
}

export function removeCodexMark(text) {
  if (!CODEX_LINE_RE.test(text)) return null;
  return text
    .replace(/^policy:\s*#\s*taproot\r?\n/m, "")
    .replace(CODEX_LINE_RE, "");
}

export function hideCodexSkills(skills, { dryRun = false } = {}) {
  const changed = [];
  for (const s of skills) {
    if (s.isPlugin) continue;
    const yamlPath = join(s.dir, "agents", "openai.yaml");
    if (!existsSync(yamlPath)) {
      if (!dryRun) {
        mkdirSync(dirname(yamlPath), { recursive: true });
        writeFileSync(yamlPath, `${CODEX_CREATED}\npolicy:\n${CODEX_LINE}\n`);
      }
      changed.push(s);
      continue;
    }
    const next = addCodexMark(readFileSync(yamlPath, "utf8"));
    if (next === null) continue;
    if (!dryRun) writeFileSync(yamlPath, next);
    changed.push(s);
  }
  return changed;
}

export function restoreCodexSkills(skills, { dryRun = false } = {}) {
  const changed = [];
  for (const s of skills) {
    if (s.isPlugin) continue;
    const yamlPath = join(s.dir, "agents", "openai.yaml");
    if (!existsSync(yamlPath)) continue;
    const raw = readFileSync(yamlPath, "utf8");
    if (raw.startsWith(CODEX_CREATED)) {
      if (!dryRun) {
        rmSync(yamlPath, { force: true });
        const agentsDir = dirname(yamlPath);
        try {
          if (readdirSync(agentsDir).length === 0) rmSync(agentsDir, { recursive: true });
        } catch { /* ignore */ }
      }
      changed.push(s);
      continue;
    }
    const next = removeCodexMark(raw);
    if (next === null) continue;
    if (!dryRun) writeFileSync(yamlPath, next);
    changed.push(s);
  }
  return changed;
}

// 3. Off-path parking mode (`<out>/.taproot-parked/`):
// For harnesses without a frontmatter suppression flag (Gemini CLI, Antigravity, OpenCode,
// Windsurf, Goose, Amp), moves routed skill folders into a dot-prefixed store so harnesses
// stop auto-injecting them while the generated Taproot router still indexes their SKILL.md paths.
function moveDir(src, dest) {
  try {
    renameSync(src, dest);
  } catch (err) {
    if (err && err.code === "EXDEV") {
      cpSync(src, dest, { recursive: true });
      rmSync(src, { recursive: true, force: true });
    } else {
      throw err;
    }
  }
}

function readManifest(parkDir) {
  const mf = join(parkDir, "manifest.json");
  if (!existsSync(mf)) return { version: 1, entries: {} };
  try {
    const parsed = JSON.parse(readFileSync(mf, "utf8"));
    return { version: 1, entries: parsed.entries ?? {} };
  } catch {
    return { version: 1, entries: {} };
  }
}

export function parkSkills(skills, outDir, { dryRun = false } = {}) {
  const parkDir = join(resolve(outDir), PARK_DIR_NAME);
  const manifest = readManifest(parkDir);
  const usedSlots = new Set(Object.keys(manifest.entries));
  const changed = [];

  for (const s of skills) {
    if (s.isPlugin || s.parkedByTaproot) continue;
    const base = basename(s.entry);
    let slot = base;
    let seq = 2;
    while (usedSlots.has(slot) || (!dryRun && existsSync(join(parkDir, slot)))) {
      slot = `${base}-${seq++}`;
    }
    usedSlots.add(slot);
    const dest = join(parkDir, slot);
    manifest.entries[slot] = { name: s.name, from: resolve(s.entry), root: resolve(s.root) };
    if (!dryRun) {
      mkdirSync(parkDir, { recursive: true });
      moveDir(s.entry, dest);
      const realDest = realpathSync(dest);
      const nextFile = join(dest, "SKILL.md");
      s.entry = dest;
      s.dir = realDest;
      s.linkPath = nextFile;
      s.path = realpathSync(nextFile);
      s.parkedByTaproot = true;
    }
    changed.push(s);
  }

  if (!dryRun && changed.length) {
    writeFileSync(join(parkDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
  }
  return changed;
}

export function unparkSpecificSkills(skills, outDir, { dryRun = false } = {}) {
  const toRestore = skills.filter((s) => s.parkedByTaproot);
  if (!toRestore.length) return [];
  const parkDir = join(resolve(outDir), PARK_DIR_NAME);
  const manifest = readManifest(parkDir);
  const changed = [];

  for (const s of toRestore) {
    const slot = basename(s.entry);
    const rec = manifest.entries[slot];
    const target = rec?.from ?? s.originalEntry;
    if (!target || existsSync(target)) continue;
    if (!dryRun) {
      mkdirSync(dirname(target), { recursive: true });
      moveDir(s.entry, target);
      delete manifest.entries[slot];
      const realTarget = realpathSync(target);
      const nextFile = join(target, "SKILL.md");
      s.entry = target;
      s.dir = realTarget;
      s.linkPath = nextFile;
      s.path = realpathSync(nextFile);
      s.parkedByTaproot = false;
    }
    changed.push(s);
  }

  if (!dryRun && changed.length && existsSync(parkDir)) {
    if (Object.keys(manifest.entries).length === 0) {
      rmSync(join(parkDir, "manifest.json"), { force: true });
      try {
        if (readdirSync(parkDir).length === 0) rmSync(parkDir, { recursive: true });
      } catch { /* ignore */ }
    } else {
      writeFileSync(join(parkDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
    }
  }
  return changed;
}

export function unparkAll(searchDirs, { dryRun = false } = {}) {
  const parkDirs = [...new Set(searchDirs.map((d) => join(resolve(d), PARK_DIR_NAME)))];
  const restored = [];

  for (const parkDir of parkDirs) {
    if (!existsSync(parkDir)) continue;
    const manifest = readManifest(parkDir);
    for (const [slot, rec] of Object.entries(manifest.entries)) {
      const src = join(parkDir, slot);
      const dest = rec?.from;
      if (!existsSync(src) || !dest || existsSync(dest)) continue;
      if (!dryRun) {
        mkdirSync(dirname(dest), { recursive: true });
        moveDir(src, dest);
        delete manifest.entries[slot];
      }
      restored.push({ name: rec.name ?? slot, from: src, to: dest });
    }
    if (!dryRun) {
      if (Object.keys(manifest.entries).length === 0) {
        rmSync(join(parkDir, "manifest.json"), { force: true });
        try {
          if (readdirSync(parkDir).length === 0) rmSync(parkDir, { recursive: true });
        } catch { /* ignore */ }
      } else {
        writeFileSync(join(parkDir, "manifest.json"), JSON.stringify(manifest, null, 2) + "\n");
      }
    }
  }
  return restored;
}
