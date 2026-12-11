# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project follows [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.1] - 2026-12-11

### Changed
- Skills from enabled Claude Code plugins are now counted by `doctor` and `status` and added to the router by `index` and `hide`, by default. Taproot reads `installed_plugins.json` and `enabledPlugins` the way Claude Code does, so disabled plugins and old cached versions are skipped. Plugin skills are named `plugin:skill` and are never edited. Before, `--include-plugins` walked the whole plugin cache, counting disabled plugins and old versions, and doctor's default check missed plugin skills entirely.
- `doctor` says which plugins it counted and notes that connector and built-in skills are not on disk, so the real listing is longer.
- Writing group matches editing skills (prose, rewrite, tone, voice) instead of sending them to `ai-ml`.

### Added
- `--no-plugins` to leave plugin skills out. `--include-plugins` now adds them when `--root` is given.

## [0.1.0] - 2026-12-09

### Added
- Core Taproot router generator (`taproot index`, `taproot hide`, `taproot restore`, `taproot find`, `taproot status`) with zero runtime dependencies on Node 18+.
- Deterministic taxonomy grouping (`branches/<group>.md`) and standalone zero-dependency BM25 keyword search (`find.mjs` + `bm25.mjs`, under 50 ms on 224 skills).
- Three reversible hiding strategies across harnesses:
  - Frontmatter `disable-model-invocation: true # taproot` (`flag` default for Claude Code, Cursor, and GitHub Copilot).
  - Sidecar `agents/openai.yaml` (`--codex` for OpenAI Codex CLI).
  - Off-path `.taproot-parked/` directory parking (`--park` for Gemini CLI, Google Antigravity, OpenCode, and other harnesses without a frontmatter suppression flag).
- Built-in `--harness` presets (`claude`, `cursor`, `copilot`, `codex`, `gemini`, `antigravity`, `opencode`) and Cursor `.mdc` (`alwaysApply: true`) support in `--hint`.
- `taproot doctor` linter for context-budget truncation forecasts, missing or oversized descriptions (> 1,536 chars), unquoted YAML colons, post-compaction body cliffs (> 500 lines), duplicate copies, name collisions, and overlapping trigger keywords.
- `taproot promote` and `--promote` repo-aware stack detection (`package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `wrangler.toml`, `supabase/config.toml`, `Dockerfile`) to keep project-relevant skills warm while routing unrelated global skills.
- `taproot mcp` zero-dependency stdio JSON-RPC 2.0 MCP server (`find_skill` and `read_skill`).
- Companion `taproot-manager` skill and multi-harness plugin manifests (`.claude-plugin`, `.cursor-plugin`, `.codex-plugin`, `.antigravity-plugin`, `gemini-extension.json`).
- Reproducible offline and live `claude -p` evaluation suite (`eval/`) on 224 unique skills across 9 pinned public skill repositories.

[0.1.1]: https://github.com/al-kilic/taproot/releases/tag/v0.1.1
[0.1.0]: https://github.com/al-kilic/taproot/releases/tag/v0.1.0
