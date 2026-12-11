import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, realpathSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { parseFrontmatter } from "./frontmatter.js";

export const ROUTER_NAME = "taproot";
export const PARK_DIR_NAME = ".taproot-parked";
const SKIP_DIRS = new Set([".git", "node_modules", ".trash", ".cache", "dist", "build"]);

function isDir(p) {
  try { return statSync(p).isDirectory(); } catch { return false; }
}

function hasCodexTaprootMark(dir) {
  const f = join(dir, "agents", "openai.yaml");
  if (!existsSync(f)) return false;
  try {
    return /allow_implicit_invocation:\s*false\s*#\s*taproot/m.test(readFileSync(f, "utf8"));
  } catch {
    return false;
  }
}

export function readSkill(dir, root, extra = {}) {
  const file = join(dir, "SKILL.md");
  const text = readFileSync(file, "utf8");
  const { data, body, hasFrontmatter } = parseFrontmatter(text);
  const folderName = extra.originalFolder || basename(dir);
  const bare = String(data.name || folderName);
  // Claude Code lists plugin skills as "plugin:skill"; use the same name so counts and lookups match.
  const name = extra.plugin ? `${extra.plugin}:${bare}` : bare;
  const headings = body.split("\n").filter((l) => /^#{1,3}\s/.test(l)).slice(0, 40).map((l) => l.replace(/^#+\s*/, "")).join(" ; ");
  const meta = typeof data.metadata === "object" && data.metadata ? data.metadata : {};
  const hiddenByTaproot = /^disable-model-invocation:.*# taproot$/m.test(text);
  const hiddenByCodex = hasCodexTaprootMark(dir);
  const parkedByTaproot = Boolean(extra.parkedByTaproot);
  return {
    name,
    declaredName: data.name ? String(data.name) : null,
    folderName,
    hasFrontmatter,
    description: String(data.description ?? "").trim(),
    category: String(data.category ?? meta.category ?? "").trim() || null,
    manualOnly: String(data["disable-model-invocation"]).startsWith("true"),
    hiddenByTaproot,
    hiddenByCodex,
    parkedByTaproot,
    originalEntry: extra.originalEntry ?? null,
    isPlugin: Boolean(extra.isPlugin || extra.plugin),
    plugin: extra.plugin ?? null,
    path: realpathSync(file),
    linkPath: file,
    dir: realpathSync(dir),
    entry: dir,
    root,
    headings,
    bodyLines: body ? body.split(/\r?\n/).length : 0,
    bodyChars: body.length,
    hash: createHash("sha256").update(text.replace(/^disable-model-invocation:.*# taproot\r?\n/m, "")).digest("hex").slice(0, 16),
  };
}

function scanParkedDir(parkDir, seenReal, found) {
  if (!isDir(parkDir)) return;
  let manifest = { entries: {} };
  const mf = join(parkDir, "manifest.json");
  if (existsSync(mf)) {
    try { manifest = JSON.parse(readFileSync(mf, "utf8")); } catch { /* ignore corrupt manifest */ }
  }
  let entries;
  try { entries = readdirSync(parkDir, { withFileTypes: true }); } catch { return; }
  for (const e of entries) {
    if (e.name.startsWith(".")) continue;
    const p = join(parkDir, e.name);
    if (!(e.isDirectory() || (e.isSymbolicLink() && isDir(p)))) continue;
    if (!existsSync(join(p, "SKILL.md"))) continue;
    let real;
    try { real = realpathSync(p); } catch { continue; }
    if (seenReal.has(real)) continue;
    seenReal.add(real);
    const meta = manifest.entries?.[e.name] ?? {};
    const origEntry = meta.from ?? null;
    const origFolder = origEntry ? basename(origEntry) : e.name;
    try {
      found.push(readSkill(p, meta.root ?? parkDir, {
        parkedByTaproot: true,
        originalEntry: origEntry,
        originalFolder: origFolder,
      }));
    } catch { /* unreadable skill, skip */ }
  }
}

// Finds skill folders (a folder holding SKILL.md). By default only the first level of each
// root is scanned, which is what Claude Code and other harnesses load. `deep` walks the tree.
// `pluginSkillDirs` ([{ dir, plugin }], from plugins.js) adds skills from enabled Claude Code plugins.
// `pluginRoots` (legacy) walks a whole plugin cache folder instead.
export function scanRoots(roots, { deep = false, maxDepth = 8, extraParkDirs = [], pluginRoots = [], pluginSkillDirs = [] } = {}) {
  const found = [];
  const seenReal = new Set();
  const walk = (dir, root, depth, isPlugin = false) => {
    let entries;
    try { entries = readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (SKIP_DIRS.has(e.name) || e.name.startsWith(".")) continue;
      const p = join(dir, e.name);
      if (!(e.isDirectory() || (e.isSymbolicLink() && isDir(p)))) continue;
      if (e.name === ROUTER_NAME && depth === 0) continue;
      if (existsSync(join(p, "SKILL.md"))) {
        let real;
        try { real = realpathSync(p); } catch { continue; }
        if (seenReal.has(real)) continue;
        seenReal.add(real);
        try { found.push(readSkill(p, root, { isPlugin })); } catch { /* unreadable skill, skip */ }
        if (!deep && !isPlugin) continue;
      }
      if ((deep || isPlugin) && depth < maxDepth) walk(p, root, depth + 1, isPlugin);
    }
  };
  for (const r of roots) if (isDir(r)) walk(r, r, 0, false);

  const parkCandidates = new Set([...roots, ...extraParkDirs].map((d) => join(resolve(d), PARK_DIR_NAME)));
  for (const pd of parkCandidates) scanParkedDir(pd, seenReal, found);

  for (const pr of pluginRoots) if (isDir(pr)) walk(pr, pr, 0, true);
  for (const { dir, plugin } of pluginSkillDirs) {
    let real;
    try { real = realpathSync(dir); } catch { continue; }
    if (seenReal.has(real)) continue;
    seenReal.add(real);
    try { found.push(readSkill(dir, dir, { plugin })); } catch { /* unreadable skill, skip */ }
  }

  // Same skill installed twice (copies, plugin mirrors): keep the first by name + content hash.
  const byKey = new Map();
  const duplicates = [];
  const skills = [];
  for (const s of found) {
    const key = s.name + ":" + s.hash;
    if (byKey.has(key)) { duplicates.push({ skill: s, of: byKey.get(key) }); continue; }
    byKey.set(key, s);
    skills.push(s);
  }
  // Different skills sharing a name: keep both, suffix the later ones so lookups stay unique.
  const names = new Map();
  for (const s of skills) {
    const n = names.get(s.name) ?? 0;
    names.set(s.name, n + 1);
    s.id = n === 0 ? s.name : `${s.name}~${n + 1}`;
  }
  return { skills, duplicates };
}

// What one skill costs in the always-on listing, roughly: "- name: description", ~4 chars per token.
export function listingTokens(s) {
  return Math.ceil((`- ${s.name}: ${s.description}`.length) / 4);
}
