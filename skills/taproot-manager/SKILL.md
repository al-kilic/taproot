---
name: taproot-manager
description: "Audit, route, hide, promote, or restore installed Agent Skills with Taproot (`npx taproot-skills`). Use when the user has many installed skills, hits skill-listing truncation limits, wants to lint skills for broken YAML or trigger collisions (`taproot doctor`), promote stack-relevant skills for the current repo, or set up/undo Taproot routing."
---

# Taproot Manager

Use `npx taproot-skills` (requires Node 18+, zero dependencies) to inspect and manage the user's installed skills without deleting any skill files.

## Workflow

1. **Inspect and lint first (read-only):**
   ```bash
   npx taproot-skills status --include-plugins
   npx taproot-skills doctor --include-plugins
   ```
   Report total skills, estimated always-on token cost, whether the skill list exceeds the 8,000-char (1% context) budget, and any YAML, missing-description, or collision errors.

2. **Preview routing before writing anything:**
   ```bash
   npx taproot-skills hide --dry-run --hint ~/.claude/CLAUDE.md
   ```
   - For non-Claude harnesses (`codex`, `gemini`, `antigravity`, `cursor`, `copilot`, `opencode`), pass `--harness <name>` (uses `--park` off-path storage automatically on harnesses that lack `disable-model-invocation`).
   - To keep stack-specific skills always-on for a project, preview `npx taproot-skills promote .` or pass `--promote .`.

3. **Apply routing (after confirming with the user if modifying global `~/.claude`):**
   ```bash
   npx taproot-skills hide --hint ~/.claude/CLAUDE.md
   ```

4. **Undo cleanly at any time:**
   ```bash
   npx taproot-skills restore --hint ~/.claude/CLAUDE.md
   rm -rf ~/.claude/skills/taproot
   ```
