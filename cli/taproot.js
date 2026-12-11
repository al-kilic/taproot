#!/usr/bin/env node
import { existsSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { search } from "../src/bm25.js";
import { routerDescription, writeRouter } from "../src/build.js";
import { auditSkills, formatDoctorReport } from "../src/doctor.js";
import { assignGroups } from "../src/groups.js";
import { HARNESSES, resolveHarnessDefaults } from "../src/harnesses.js";
import {
  hideCodexSkills,
  hideSkills,
  parkSkills,
  restoreCodexSkills,
  restoreSkills,
  unparkAll,
  unparkSpecificSkills,
} from "../src/hide.js";
import { hintBlock, removeHint, writeHint } from "../src/hint.js";
import { runMcpServer } from "../src/mcp.js";
import { detectProjectStack, recommendPromotions } from "../src/promote.js";
import { enabledPluginSkillDirs } from "../src/plugins.js";
import { listingTokens, ROUTER_NAME, scanRoots } from "../src/scan.js";

const here = dirname(fileURLToPath(import.meta.url));
const PKG = JSON.parse(readFileSync(join(here, "..", "package.json"), "utf8"));

const HELP = `taproot: one router skill in front of all your installed skills.

Usage:
  taproot index    [options]            build the router skill from the skills found
  taproot hide     [options]            build the router, then take routed skills out of the always-on list
  taproot restore  [options]            put hidden or parked skills back in the always-on list
  taproot find     <words> [-n 5]       search the indexed skills
  taproot status   [options]            counts, token estimate, duplicates, stale index
  taproot doctor   [options]            lint skills for budget truncation, broken YAML, and trigger collisions
  taproot promote  [dir] [options]      detect a repo's tech stack and recommend skills to keep always-on
  taproot mcp      [options]            run a zero-dependency stdio MCP server (find_skill, read_skill)

Options:
  --harness <name>   preset roots, output, and hiding strategy (${Object.keys(HARNESSES).join(", ")})
  --root <dir>       skill folder to scan (repeatable). Default: ~/.claude/skills and ~/.agents/skills
  --out <dir>        where the router skill is written. Default: ~/.claude/skills
  --project          use project-local skill folders (e.g. ./.claude/skills or ./.agents/skills)
  --park             hide by moving routed folders into <out>/.taproot-parked (for Gemini, Antigravity, OpenCode)
  --codex            hide by setting allow_implicit_invocation: false in <skill>/agents/openai.yaml
  --keep a,b         skills that stay in the always-on list (not routed, not hidden)
  --promote [dir]    on index/hide, automatically keep skills matching the repo stack at [dir] (default: .)
  --max-keep <n>     max skills auto-kept by --promote (default: 8)
  --config <file>    JSON with { "keep": [], "exclude": [], "groups": { "group": ["glob*"] } }.
                     Default: <out>/taproot.config.json if it exists
  --hint <file>      also write a 3-line pointer to the router into this file (CLAUDE.md, AGENTS.md, *.mdc).
                     Makes the router trigger reliably. \`restore --hint <file>\` removes it
  --no-plugins       leave out skills from enabled Claude Code plugins. With the default roots they are
                     counted and added to the router (never hidden or edited: the plugin manager owns them)
  --include-plugins  add enabled plugin skills even when --root is given
  --strict           exit with code 1 in \`doctor\` if any error-level skill issues are found
  --json             machine-readable JSON output (find, status, doctor, promote)
  --deep             also find skills nested deeper than the first level
  --dry-run          show what would change, write nothing
  -v, --version      print version
  -h, --help         show this help
`;

function expandHome(p) {
  return resolve(String(p).replace(/^~(?=\/|$)/, homedir()));
}

function parseArgs(argv) {
  const o = { cmd: argv[0], roots: [], keep: [], rest: [], n: 5, maxKeep: 8 };
  if (o.cmd === "-v" || o.cmd === "--version" || o.cmd === "version") {
    o.cmd = "version";
    return o;
  }
  if (o.cmd === "-h" || o.cmd === "--help") {
    o.cmd = "help";
    return o;
  }
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--root") o.roots.push(expandHome(argv[++i]));
    else if (a === "--out") o.out = expandHome(argv[++i]);
    else if (a === "--harness") o.harness = argv[++i];
    else if (a === "--project") o.project = true;
    else if (a === "--park") o.park = true;
    else if (a === "--codex") o.codex = true;
    else if (a === "--keep") o.keep.push(...argv[++i].split(",").map((s) => s.trim()).filter(Boolean));
    else if (a === "--promote") {
      const next = argv[i + 1];
      if (next && !next.startsWith("-")) o.promoteDir = expandHome(argv[++i]);
      else o.promoteDir = resolve(".");
    }
    else if (a === "--max-keep") o.maxKeep = Math.max(1, Number(argv[++i]) || 8);
    else if (a === "--config") o.config = expandHome(argv[++i]);
    else if (a === "--deep") o.deep = true;
    else if (a === "--hint") o.hint = expandHome(argv[++i]);
    else if (a === "--include-plugins") o.includePlugins = true; // default without --root; needed with --root
    else if (a === "--no-plugins") o.noPlugins = true;
    else if (a === "--strict") o.strict = true;
    else if (a === "--json") o.json = true;
    else if (a === "--dry-run") o.dryRun = true;
    else if (a === "-n") o.n = Number(argv[++i]) || 5;
    else if (a === "-v" || a === "--version") o.cmd = "version";
    else if (a === "-h" || a === "--help") o.cmd = "help";
    else o.rest.push(a);
  }
  o.explicitRoots = o.roots.length > 0;
  try {
    const resolved = resolveHarnessDefaults(o, homedir());
    o.roots = resolved.roots;
    o.out = resolved.out;
    o.mode = resolved.mode;
    o.recommendedHint = resolved.recommendedHint;
    o.harnessName = resolved.harness;
  } catch (e) {
    console.error(`taproot: ${e.message}`);
    process.exit(2);
  }
  return o;
}

function loadConfig(o) {
  const file = o.config ?? join(o.out, "taproot.config.json");
  if (!existsSync(file)) return {};
  try { return JSON.parse(readFileSync(file, "utf8")); } catch (e) {
    console.error(`taproot: could not read ${file}: ${e.message}`);
    process.exit(1);
  }
}

// Skills from enabled Claude Code plugins (Claude Code harness only).
function pluginSkills(o) {
  if (o.noPlugins) return [];
  // An explicit --root means "scan exactly these folders"; add plugins only if asked.
  if (o.explicitRoots && !o.includePlugins) return [];
  if (o.harnessName && o.harnessName !== "claude") return [];
  return enabledPluginSkillDirs(homedir(), { projectDir: o.project ? resolve(".") : null });
}

function collect(o) {
  const config = loadConfig(o);
  const exclude = new Set(config.exclude ?? []);
  const { skills, duplicates } = scanRoots(o.roots, {
    deep: o.deep,
    extraParkDirs: [o.out],
    pluginSkillDirs: pluginSkills(o),
  });

  let promoted = [];
  let stack = [];
  if (o.promoteDir) {
    stack = detectProjectStack(o.promoteDir);
    const candidates = skills.filter((s) => !exclude.has(s.name));
    promoted = recommendPromotions(candidates, stack, { maxKeep: o.maxKeep });
  }

  const keep = new Set([
    ...(config.keep ?? []),
    ...o.keep,
    ...promoted.map((p) => p.skill.name),
  ]);
  const routed = skills.filter((s) => !keep.has(s.name) && !exclude.has(s.name));
  const kept = skills.filter((s) => keep.has(s.name));
  const groups = assignGroups(routed, config);
  return { all: skills, routed, kept, duplicates, groups, promoted, stack };
}

const fmt = (n) => n.toLocaleString("en-US");

function tokenSummary({ routed, kept, groups }) {
  const flat = routed.reduce((a, s) => a + listingTokens(s), 0);
  const router = routed.length ? Math.ceil((`- ${ROUTER_NAME}: ${routerDescription(routed, groups)}`).length / 4) : 0;
  // Plugin skills are routed (the router can point to them) but stay in the always-on list,
  // because Taproot doesn't edit plugin files. Count them on both sides.
  const keptT = kept.reduce((a, s) => a + listingTokens(s), 0) + routed.filter((s) => s.isPlugin).reduce((a, s) => a + listingTokens(s), 0);
  return { flat, router, keptT };
}

function cmdIndex(o, { hide = false } = {}) {
  const c = collect(o);
  if (!c.routed.length && !c.kept.length) {
    console.log(`No skills found in: ${o.roots.join(", ")}`);
    return;
  }

  // Ensure any newly kept/promoted skills are unhidden or unparked so they stay always-on.
  if (c.kept.length) {
    unparkSpecificSkills(c.kept, o.out, { dryRun: o.dryRun });
    restoreSkills(c.kept, { dryRun: o.dryRun });
    restoreCodexSkills(c.kept, { dryRun: o.dryRun });
  }

  if (!c.routed.length) {
    console.log(`All ${c.kept.length} discovered skills are in the always-on keep list; nothing to route.`);
    return;
  }

  let hiddenChanged = [];
  if (hide && o.mode === "park") {
    // Park first so the router writes the final `.taproot-parked` paths into branches/ and index.json.
    hiddenChanged = parkSkills(c.routed, o.out, { dryRun: o.dryRun });
  }

  const t = tokenSummary(c);
  if (!o.dryRun) {
    const dir = writeRouter(o.out, c.routed, c.groups);
    console.log(`Router written to ${dir}`);
  }
  console.log(`${c.routed.length} skills routed in ${c.groups.length} groups: ` + c.groups.map((g) => `${g.id} ${g.skills.length}`).join(", "));
  if (c.promoted.length) {
    console.log(`Auto-promoted for stack (${c.stack.map((s) => s.tag).join(", ")}): ${c.promoted.map((p) => p.skill.name).join(", ")}`);
  }
  if (c.kept.length) console.log(`${c.kept.length} kept in the always-on list: ${c.kept.map((s) => s.name).join(", ")}`);
  if (c.duplicates.length) console.log(`${c.duplicates.length} duplicate copies skipped (same name and content).`);
  const stays = c.routed.filter((s) => s.isPlugin).length;
  console.log(`Always-on listing, estimated: ${fmt(t.flat)} tokens for the routed skills -> ${fmt(t.router + t.keptT)} tokens` +
    (t.keptT ? ` (router ${fmt(t.router)}, plus ${fmt(t.keptT)} for ${c.kept.length + stays} skill(s) that stay listed${stays ? `, ${stays} from plugins` : ""}).` : " for the router."));

  if (o.hint) {
    const changedHint = writeHint(o.hint, hintBlock(c.routed.length, c.groups, join(o.out, ROUTER_NAME)), { dryRun: o.dryRun });
    console.log(`${changedHint ? (o.dryRun ? "Would update" : "Updated") : "Unchanged:"} hint block in ${o.hint}`);
  }

  if (hide) {
    if (o.mode === "codex") {
      hiddenChanged = hideCodexSkills(c.routed, { dryRun: o.dryRun });
    } else if (o.mode === "flag") {
      hiddenChanged = hideSkills(c.routed, { dryRun: o.dryRun });
    }
    const manual = c.routed.filter((s) => s.manualOnly && !s.hiddenByTaproot && !s.parkedByTaproot).length;
    if (!o.hint) console.log(`Tip: add --hint ${o.recommendedHint}. Without it, agents open the router much less often.`);
    const verb = o.mode === "park" ? (o.dryRun ? "Would park" : "Parked") : (o.dryRun ? "Would hide" : "Hid");
    console.log(`${verb} ${hiddenChanged.length} skills` + (manual ? ` (${manual} were already manual-only)` : "") + ". Undo with: taproot restore");
  } else if (!o.dryRun) {
    console.log("Skills are still in the always-on list too. Run `taproot hide` to take them out.");
  }
  console.log("After installing or updating skills (npx skills add/update), run the same command again.");
}

function cmdRestore(o) {
  const unparked = unparkAll([o.out, ...o.roots], { dryRun: o.dryRun });
  const { skills } = scanRoots(o.roots, { deep: o.deep });
  const unflagged = restoreSkills(skills, { dryRun: o.dryRun });
  const uncodexed = restoreCodexSkills(skills, { dryRun: o.dryRun });
  const restoredNames = new Set([
    ...unparked.map((x) => x.name),
    ...unflagged.map((s) => s.name),
    ...uncodexed.map((s) => s.name),
  ]);
  console.log(`${o.dryRun ? "Would restore" : "Restored"} ${restoredNames.size} skills to the always-on list.`);
  if (o.hint && removeHint(o.hint, { dryRun: o.dryRun })) console.log(`Removed the hint block from ${o.hint}`);
  if (restoredNames.size && !o.dryRun) console.log(`The router is still at ${join(o.out, ROUTER_NAME)}; delete that folder to remove it.`);
}

function readIndex(o) {
  const file = join(o.out, ROUTER_NAME, "index.json");
  if (!existsSync(file)) {
    console.error(`No index at ${file}. Run: taproot index`);
    process.exit(1);
  }
  return { file, index: JSON.parse(readFileSync(file, "utf8")) };
}

function cmdFind(o) {
  const q = o.rest.join(" ").trim();
  if (!q) { console.error('Usage: taproot find "words about the task"'); process.exit(2); }
  const { index } = readIndex(o);
  const hits = search(index.bm25, q, { limit: o.n });
  if (o.json) {
    const out = hits.map((h) => ({ ...index.skills[h.i], score: +h.score.toFixed(4) }));
    console.log(JSON.stringify(out, null, 2));
    return;
  }
  if (!hits.length) console.log("No matching skill.");
  for (const h of hits) {
    const s = index.skills[h.i];
    console.log(`${s.id}  [${s.group}]  score ${h.score.toFixed(2)}\n    ${s.path}\n    ${s.description.slice(0, 200)}`);
  }
}

function isSkillHidden(s) {
  return s.hiddenByTaproot || s.hiddenByCodex || s.parkedByTaproot;
}

function cmdStatus(o) {
  const c = collect(o);
  const t = tokenSummary(c);
  const hidden = c.all.filter(isSkillHidden).length;
  const parked = c.all.filter((s) => s.parkedByTaproot).length;
  const plugins = c.all.filter((s) => s.isPlugin).length;
  const noDesc = c.all.filter((s) => !s.description);
  const file = join(o.out, ROUTER_NAME, "index.json");
  const hasRouter = existsSync(file);
  let routerState = { built: false, stale: false, indexedCount: 0, newSkills: 0, changedSkills: 0, unhidden: [] };

  if (hasRouter) {
    const built = statSync(file).mtimeMs;
    const { index } = readIndex(o);
    const indexed = new Set(index.skills.map((s) => s.path));
    const missing = c.routed.filter((s) => !s.isPlugin && !indexed.has(s.path));
    const newer = c.routed.filter((s) => !s.isPlugin && statSync(s.path).mtimeMs > built + 1000 && !isSkillHidden(s));
    const unhidden = c.routed.filter((s) => !s.isPlugin && indexed.has(s.path) && !isSkillHidden(s) && !s.manualOnly);
    routerState = {
      built: true,
      stale: Boolean(missing.length || newer.length),
      indexedCount: index.skills.length,
      newSkills: missing.length,
      changedSkills: newer.length,
      unhidden: unhidden.map((s) => s.name),
    };
  }

  if (o.json) {
    console.log(JSON.stringify({
      roots: o.roots,
      out: o.out,
      skills: {
        total: c.all.length,
        routable: c.routed.length,
        kept: c.kept.length,
        hiddenByTaproot: hidden,
        parkedByTaproot: parked,
        plugins,
        duplicates: c.duplicates.length,
        missingDescription: noDesc.map((s) => s.name),
      },
      tokens: { flat: t.flat, routedWithKept: t.router + t.keptT, routerOnly: t.router },
      router: routerState,
    }, null, 2));
    return;
  }

  console.log(`Roots: ${o.roots.join(", ")}`);
  const hiddenLabel = parked ? `${hidden} hidden by taproot (${parked} parked)` : `${hidden} hidden by taproot`;
  console.log(
    `Skills: ${c.all.length} (${c.routed.length} routable, ${c.kept.length} kept, ${hiddenLabel}` +
    (plugins ? `, ${plugins} from plugins` : "") + ")"
  );
  console.log(`Listing estimate: ${fmt(t.flat)} tokens flat vs ${fmt(t.router + t.keptT)} with the router`);
  if (c.duplicates.length) console.log(`Duplicates: ${c.duplicates.map((d) => `${d.skill.name} (${d.skill.dir})`).join(", ")}`);
  if (noDesc.length) console.log(`No description (hard to route): ${noDesc.map((s) => s.name).join(", ")}`);
  if (!hasRouter) { console.log("Router: not built yet (taproot index)"); return; }
  if (routerState.stale) {
    console.log(`Router is stale: ${routerState.newSkills} new, ${routerState.changedSkills} changed since it was built. Run taproot index (or hide) again.`);
  } else {
    console.log(`Router: up to date, ${routerState.indexedCount} skills.`);
  }
  if (hidden && routerState.unhidden.length) console.log(`Not hidden yet (updated or new?): ${routerState.unhidden.join(", ")}`);
}

function cmdDoctor(o) {
  const { skills, duplicates } = scanRoots(o.roots, {
    deep: o.deep,
    extraParkDirs: [o.out],
    pluginSkillDirs: pluginSkills(o),
  });
  const report = auditSkills(skills, duplicates);
  const pluginCount = skills.filter((s) => s.isPlugin).length;
  const pluginNames = [...new Set(skills.filter((s) => s.plugin).map((s) => s.plugin))];
  report.summary.plugins = { skills: pluginCount, plugins: pluginNames };
  if (o.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(formatDoctorReport(report));
    if (pluginCount) console.log(`\nIncludes ${pluginCount} skill(s) from enabled plugins (${pluginNames.join(", ")}). Taproot routes these but never hides or edits them; disable plugins you don't use with /plugin.`);
    if (!o.harnessName || o.harnessName === "claude") console.log("Not counted: skills that MCP connectors and the app itself add to the listing. Those aren't on disk, so the real listing is longer than this; leave headroom under the budget.");
  }
  if (o.strict && report.summary.counts.error > 0) process.exit(1);
}

function cmdPromote(o) {
  const targetDir = o.rest[0] ? expandHome(o.rest[0]) : (o.promoteDir ?? resolve("."));
  const stack = detectProjectStack(targetDir);
  const { skills } = scanRoots(o.roots, { deep: o.deep, extraParkDirs: [o.out] });
  const recommended = recommendPromotions(skills, stack, { maxKeep: o.maxKeep });

  if (o.json) {
    console.log(JSON.stringify({
      project: targetDir,
      stack: stack.map((s) => ({ tag: s.tag, sources: s.sources })),
      recommended: recommended.map((r) => ({
        name: r.skill.name,
        score: r.score,
        matchedTags: r.matchedTags,
        path: r.skill.path,
      })),
    }, null, 2));
    return;
  }

  console.log(`Project: ${targetDir}`);
  if (!stack.length) {
    console.log("Detected stack: (no recognized manifest markers found)");
    return;
  }
  console.log("Detected stack: " + stack.map((s) => `${s.tag} [${s.sources.join(", ")}]`).join(", "));
  if (!recommended.length) {
    console.log("No matching installed skills found to promote.");
    return;
  }
  console.log(`\nRecommended --keep skills (${recommended.length}):`);
  for (const r of recommended) {
    console.log(`  ${r.skill.name}  (matched: ${r.matchedTags.join(", ")})`);
  }
  console.log(`\nApply with: taproot hide --keep ${recommended.map((r) => r.skill.name).join(",")}  (or: taproot hide --promote "${targetDir}")`);
}

function cmdMcp(o) {
  const indexFile = join(o.out, ROUTER_NAME, "index.json");
  runMcpServer({ indexFile, version: PKG.version });
}

const o = parseArgs(process.argv.slice(2));
switch (o.cmd) {
  case "version": console.log(PKG.version); break;
  case "index": cmdIndex(o); break;
  case "hide": cmdIndex(o, { hide: true }); break;
  case "restore": cmdRestore(o); break;
  case "find": cmdFind(o); break;
  case "status": cmdStatus(o); break;
  case "doctor": cmdDoctor(o); break;
  case "promote": cmdPromote(o); break;
  case "mcp": cmdMcp(o); break;
  default: console.log(HELP); if (o.cmd && o.cmd !== "help") process.exit(2);
}
