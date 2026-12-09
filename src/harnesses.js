import { join, resolve } from "node:path";

// Built-in presets for major coding agent harnesses.
// "flag" uses `disable-model-invocation: true # taproot` in SKILL.md frontmatter
// (supported natively by Claude Code, Cursor, and GitHub Copilot).
// "codex" toggles `policy.allow_implicit_invocation: false # taproot` in agents/openai.yaml.
// "park" moves routed skill folders into `<out>/.taproot-parked/` for harnesses that
// always inject every discovered SKILL.md description (Gemini CLI, Antigravity, OpenCode).
export const HARNESSES = {
  claude: {
    label: "Claude Code",
    userRoots: [".claude/skills", ".agents/skills"],
    userOut: ".claude/skills",
    userHint: ".claude/CLAUDE.md",
    projectRoots: [".claude/skills"],
    projectOut: ".claude/skills",
    projectHint: "CLAUDE.md",
    mode: "flag",
  },
  cursor: {
    label: "Cursor",
    userRoots: [".cursor/skills", ".agents/skills", ".claude/skills"],
    userOut: ".cursor/skills",
    userHint: ".cursor/rules/taproot.mdc",
    projectRoots: [".cursor/skills", ".agents/skills", ".claude/skills"],
    projectOut: ".cursor/skills",
    projectHint: ".cursor/rules/taproot.mdc",
    mode: "flag",
  },
  copilot: {
    label: "GitHub Copilot",
    userRoots: [".copilot/skills", ".agents/skills", ".claude/skills"],
    userOut: ".agents/skills",
    userHint: ".copilot/copilot-instructions.md",
    projectRoots: [".github/skills", ".agents/skills", ".claude/skills"],
    projectOut: ".github/skills",
    projectHint: ".github/copilot-instructions.md",
    mode: "flag",
  },
  codex: {
    label: "OpenAI Codex CLI",
    userRoots: [".codex/skills", ".agents/skills"],
    userOut: ".agents/skills",
    userHint: ".codex/AGENTS.md",
    projectRoots: [".agents/skills"],
    projectOut: ".agents/skills",
    projectHint: "AGENTS.md",
    mode: "codex",
  },
  gemini: {
    label: "Gemini CLI",
    userRoots: [".gemini/skills", ".agents/skills"],
    userOut: ".gemini/skills",
    userHint: ".gemini/GEMINI.md",
    projectRoots: [".agents/skills", ".gemini/skills"],
    projectOut: ".agents/skills",
    projectHint: "GEMINI.md",
    mode: "park",
  },
  antigravity: {
    label: "Google Antigravity",
    userRoots: [".gemini/config/skills", ".agents/skills"],
    userOut: ".gemini/config/skills",
    userHint: ".gemini/AGENTS.md",
    projectRoots: [".agents/skills"],
    projectOut: ".agents/skills",
    projectHint: "AGENTS.md",
    mode: "park",
  },
  opencode: {
    label: "OpenCode",
    userRoots: [".config/opencode/skills", ".agents/skills", ".claude/skills"],
    userOut: ".config/opencode/skills",
    userHint: ".config/opencode/AGENTS.md",
    projectRoots: [".opencode/skills", ".agents/skills", ".claude/skills"],
    projectOut: ".agents/skills",
    projectHint: "AGENTS.md",
    mode: "park",
  },
};

export function resolveHarnessDefaults(o, home, cwd = process.cwd()) {
  const name = (o.harness || "claude").toLowerCase();
  const preset = HARNESSES[name];
  if (!preset) {
    const valid = Object.keys(HARNESSES).join(", ");
    throw new Error(`Unknown --harness "${o.harness}". Expected one of: ${valid}`);
  }
  const base = o.project ? cwd : home;
  const relRoots = o.project ? preset.projectRoots : preset.userRoots;
  const relOut = o.project ? preset.projectOut : preset.userOut;
  const relHint = o.project ? preset.projectHint : preset.userHint;

  const roots = o.roots.length ? o.roots : relRoots.map((r) => resolve(join(base, r)));
  const out = o.out ?? resolve(join(base, relOut));
  const mode = o.park ? "park" : o.codex ? "codex" : (o.harness ? preset.mode : "flag");
  const recommendedHint = join(o.project ? "." : "~", relHint);
  return { preset, harness: name, roots, out, mode, recommendedHint };
}
