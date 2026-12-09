import { copyFileSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildIndex } from "./bm25.js";
import { groupKeywords } from "./groups.js";
import { ROUTER_NAME } from "./scan.js";

const here = dirname(fileURLToPath(import.meta.url));
const VERSION = 1;

const clip = (s, n) => (s.length > n ? s.slice(0, n - 1).replace(/\s+\S*$/, "") + "..." : s);
const oneLine = (s) => s.replace(/\s+/g, " ").trim();

export function routerDescription(skills, groups) {
  const labels = groups.filter((g) => g.id !== "other").map((g) => g.label);
  return `Index of ${skills.length} more installed skills with expert instructions. ` +
    `Load it BEFORE starting any task in: ${labels.join(", ")}, and more. It points to the one skill to read.`;
}

export function renderRouter(skills, groups, routerDir) {
  const rows = groups.map((g) => {
    const kw = groupKeywords(g, skills).join(", ");
    return `| ${g.id} | ${g.skills.length} | \`branches/${g.id}.md\` | ${kw} |`;
  });
  return `---
name: ${ROUTER_NAME}
description: "${routerDescription(skills, groups).replace(/"/g, "'")}"
---

# Taproot: skill router

${skills.length} skills are installed here but kept out of the always-on skill list to save context. Before you start a task, check whether one of them fits. It costs one or two file reads.

1. Pick the group that matches the task and read its branch file (paths below are relative to this file's folder, \`${routerDir}\`). Or search all skills at once: \`node "${join(routerDir, "find.mjs")}" "a few words about the task"\`.
2. Read the chosen skill's SKILL.md in full. Its folder is that skill's base directory: resolve its relative paths (scripts/, references/) from there.
3. Follow it exactly as if it had been loaded directly. If two skills fit, read both. If none fits, carry on without one.

| Group | Skills | Branch file | Covers |
|---|---|---|---|
${rows.join("\n")}

The user can still run any of these skills by name with \`/skill-name\`.
`;
}

export function renderBranch(group) {
  const lines = group.skills
    .slice()
    .sort((a, b) => a.name.localeCompare(b.name))
    .map((s) => `- **${s.id}**: ${clip(oneLine(s.description || "(no description)"), 220)}\n  \`${s.path}\``);
  return `# ${group.id}: ${group.label} (${group.skills.length} skills)

Read the SKILL.md of the skill that fits the task, then follow it.

${lines.join("\n")}
`;
}

export function writeRouter(outDir, skills, groups) {
  const routerDir = join(outDir, ROUTER_NAME);
  mkdirSync(join(routerDir, "branches"), { recursive: true });
  for (const f of readdirSync(join(routerDir, "branches"))) rmSync(join(routerDir, "branches", f));
  writeFileSync(join(routerDir, "SKILL.md"), renderRouter(skills, groups, routerDir));
  for (const g of groups) writeFileSync(join(routerDir, "branches", `${g.id}.md`), renderBranch(g));
  const index = {
    version: VERSION,
    generated: new Date().toISOString(),
    skills: skills.map((s) => ({ id: s.id, name: s.name, description: oneLine(s.description), group: s.group, path: s.path })),
    bm25: buildIndex(skills),
  };
  writeFileSync(join(routerDir, "index.json"), JSON.stringify(index));
  copyFileSync(join(here, "bm25.js"), join(routerDir, "bm25.mjs"));
  copyFileSync(join(here, "find-template.mjs"), join(routerDir, "find.mjs"));
  return routerDir;
}
