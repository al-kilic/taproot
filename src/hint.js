import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

// Optional: a 3-line block in CLAUDE.md / AGENTS.md / GEMINI.md / .cursor/rules/*.mdc
// that points at the router. A passive index in an always-loaded file triggers more
// reliably than a skill description alone, especially on smaller models.
const START = "<!-- taproot:start -->";
const END = "<!-- taproot:end -->";
const BLOCK_RE = new RegExp(`\\n?${START}[\\s\\S]*?${END}\\n?`);
const MDC_HEAD = `---\ndescription: Pointer to Taproot skill router\nalwaysApply: true\n---`;

export function hintBlock(count, groups, routerDir) {
  const areas = groups.filter((g) => g.id !== "other").map((g) => g.label).join(", ");
  return `${START}
## Skills
${count} installed skills sit behind the \`taproot\` skill (${areas}, and more). Before starting a task in one of these areas, load \`taproot\` or run \`node "${join(routerDir, "find.mjs")}" "<task words>"\`, then read the matching skill's SKILL.md and follow it.
${END}`;
}

export function writeHint(file, block, { dryRun = false } = {}) {
  const text = existsSync(file) ? readFileSync(file, "utf8") : "";
  let next;
  if (BLOCK_RE.test(text)) {
    next = text.replace(BLOCK_RE, "\n" + block + "\n");
  } else if (!text.trim() && file.endsWith(".mdc")) {
    next = `${MDC_HEAD}\n\n${block}\n`;
  } else {
    next = (text ? text.replace(/\n*$/, "\n\n") : "") + block + "\n";
  }
  if (!dryRun && next !== text) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, next);
  }
  return next !== text;
}

export function removeHint(file, { dryRun = false } = {}) {
  if (!existsSync(file)) return false;
  const text = readFileSync(file, "utf8");
  if (!BLOCK_RE.test(text)) return false;
  const cleaned = text.replace(BLOCK_RE, "\n").replace(/\n{2,}$/, "\n");
  if (!dryRun) {
    if (file.endsWith(".mdc") && cleaned.trim() === MDC_HEAD) {
      rmSync(file, { force: true });
    } else {
      writeFileSync(file, cleaned);
    }
  }
  return true;
}
