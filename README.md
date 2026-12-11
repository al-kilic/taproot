<div align="center">
  <img src="assets/banner.svg" alt="Taproot: one router skill in front of all your agent skills" width="100%">

  <p>
    <a href="https://skills.sh/al-kilic/taproot"><img src="https://skills.sh/b/al-kilic/taproot" alt="skills.sh"></a>
    <a href="https://www.npmjs.com/package/taproot-skills"><img src="https://img.shields.io/npm/v/taproot-skills?style=flat&logo=npm" alt="npm version"></a>
    <a href="https://github.com/al-kilic/taproot/actions/workflows/test.yml"><img src="https://img.shields.io/github/actions/workflow/status/al-kilic/taproot/test.yml?style=flat&logo=github&label=tests" alt="Tests"></a>
    <a href="https://nodejs.org"><img src="https://img.shields.io/badge/node-%3E%3D18-339933?style=flat&logo=node.js&logoColor=white" alt="Node 18+"></a>
    <a href="package.json"><img src="https://img.shields.io/badge/dependencies-0-059669?style=flat" alt="Zero dependencies"></a>
    <a href="https://agentskills.io"><img src="https://img.shields.io/badge/spec-Agent%20Skills-0f172a?style=flat" alt="Agent Skills standard"></a>
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue?style=flat" alt="MIT License"></a>
  </p>

  <p>
    <a href="#quickstart-30-seconds">Quickstart</a> &middot;
    <a href="#measured-results">Benchmarks</a> &middot;
    <a href="#how-it-works">How It Works</a> &middot;
    <a href="#install-everywhere">Install Everywhere</a> &middot;
    <a href="#cross-harness-support">Harnesses</a> &middot;
    <a href="#cli-reference">CLI &amp; MCP</a> &middot;
    <a href="#faq">FAQ</a> &middot;
    <a href="#limits-plainly-stated">Limits</a> &middot;
    <a href="#author--links">Author</a>
  </p>
</div>

**One router skill in front of all your agent skills. Install 200 skills, pay the context cost of one.**

Every installed [Agent Skill](https://agentskills.io) (`SKILL.md`) injects its name and description into every session, whether your task needs it or not. Harnesses also cap that listing (Claude Code budgets roughly 1% of the context window, around 8,000 to 16,000 characters). Once you pass ~40 to 50 skills, descriptions get silently dropped and skills stop triggering.

Taproot takes installed skills out of the always-on list and puts one ~90-token router skill in front of them. When a task fits an area, the agent opens the router, reads one short group file (or runs a `< 50 ms` local BM25 search), and loads the exact `SKILL.md` it needs. Two hops at most.

<p align="center">
  <img src="assets/terminal.svg" alt="Taproot CLI preview: doctor, hide, and BM25 find" width="100%">
</p>

---

## Quickstart (30 seconds)

Requires **Node 18+**. Zero dependencies, zero network calls, zero API keys.

```bash
# 1. Lint your installed skills for truncation risk, broken YAML, or collisions
npx taproot-skills doctor

# 2. Preview what Taproot would route and hide (writes nothing)
npx taproot-skills hide --dry-run --hint ~/.claude/CLAUDE.md

# 3. Build the router, hide routed skills, and add the 3-line pointer (recommended)
npx taproot-skills hide --hint ~/.claude/CLAUDE.md
```

Undo everything cleanly at any time:

```bash
npx taproot-skills restore --hint ~/.claude/CLAUDE.md
rm -rf ~/.claude/skills/taproot
```

Using Cursor, Codex, Gemini CLI, or Antigravity? Pass `--harness`:

```bash
npx taproot-skills hide --harness cursor --hint ~/.cursor/rules/taproot.mdc
npx taproot-skills hide --harness codex --hint ~/.codex/AGENTS.md
npx taproot-skills hide --harness gemini --hint ~/.gemini/GEMINI.md
npx taproot-skills hide --harness antigravity --hint ~/.gemini/AGENTS.md
```

---

## Measured Results

Tested on **224 unique public skills** across 9 pinned repositories (`anthropics/skills`, `vercel-labs/agent-skills`, `obra/superpowers`, `trailofbits/skills`, `cloudflare/skills`, `huggingface/skills`, `stripe/ai`, `expo/skills`, `supabase/agent-skills`; exact commit SHAs in [`eval/corpus.json`](eval/corpus.json)). Reproduce locally with `npm run eval` and `npm run eval:live`.

<p align="center">
  <img src="assets/benchmark.svg" alt="Taproot benchmark chart: 22,538 vs 90 listing tokens and live Claude Haiku 5.5 evaluation" width="100%">
</p>

### 1. Always-on skill listing cost

Estimated at ~4 characters per token ([`eval/results-offline.json`](eval/results-offline.json)):

| Skills installed | Flat listing | With Taproot | Context saved |
|---:|---:|---:|---:|
| 25 | 2,614 tokens | **70 tokens** | 97% |
| 50 | 5,131 tokens | **86 tokens** | 98% |
| 100 | 9,757 tokens | **86 tokens** | 99% |
| 200 | 19,294 tokens | **90 tokens** | 99.5% |
| 224 | 22,538 tokens | **90 tokens** | 99.6% |

Offline `taproot find` BM25 accuracy using the raw task prompt with zero query rewriting (55 positive tasks): **78% top-1**, **85% top-3**, **95% top-5**.

Search speed: `find.mjs` answers in about 30 ms wall-clock including Node startup (bare `node -e 0` takes about 20 ms) on a 224-skill index, measured on an Apple Silicon Mac on 2026-12-09 (Node 18+).

### 2. Live Claude Code sessions

Real `claude -p` runs in isolated project folders (`--setting-sources project`), **Claude Haiku 5.5**, 55 tasks where a corpus skill applies + 5 negative tasks where none fits (measured 2026-12-08, raw per-prompt output in [`eval/results-live-haiku.json`](eval/results-live-haiku.json)):

| Setup | Right skill loaded | Router opened | False loads on negatives | First-request tokens |
|---|---:|---:|---:|---:|
| All 224 skills installed flat | 13 / 55 (24%) | - | 0 / 5 | 28,451 |
| Taproot, router only | 7 / 55 (13%) | 6 / 55 | 0 / 5 | 20,269 |
| **Taproot + 3-line `--hint`** | **15 / 55 (27%)** | **21 / 55** | **0 / 5** | **20,533** |

What these numbers actually say:
- **Small models skip skills often in every setup.** Haiku's 13/55 flat rate is the model baseline, not a Taproot artifact.
- **Flat installs already truncate.** Notice the flat first request is ~8,000 tokens heavier than Taproot, not ~22,500: Claude Code hit its listing budget and silently dropped descriptions. That truncation is why flat installs miss relevant skills.
- **Use `--hint`.** A bare router skill description gets skipped by small models (opened 6/55 times). Adding the 3-line (~80-token) pointer in `CLAUDE.md` / `AGENTS.md` tripled router opens to 21/55, beat flat accuracy (15/55 vs 13/55), and saved ~7,900 tokens on every turn. When opened, the router led to the right skill **15 out of 21 times (71%)**.

---

## How It Works

<p align="center">
  <img src="assets/architecture.svg" alt="Taproot progressive two-hop routing architecture" width="100%">
</p>

```text
~/.claude/skills/
  taproot/                 generated router (~90 tokens in the always-on list)
    SKILL.md               group table: "security | 40 | branches/security.md"
    branches/*.md          one line per skill: name, description, SKILL.md path
    find.mjs, bm25.mjs     standalone zero-dep BM25 keyword search (< 50 ms)
    index.json             serialized skill metadata + BM25 index
  pdf/SKILL.md             your skills stay in place, with one marked line:
  pptx/SKILL.md            disable-model-invocation: true # taproot
  ...
```

- **Reversible hiding:** On Claude Code, Cursor, and Copilot, `taproot hide` adds `disable-model-invocation: true # taproot` to frontmatter. Hidden skills leave the model's context list, `/skill-name` slash commands keep working, and `taproot restore` strips only Taproot's line.
- **Deterministic grouping:** Keyword taxonomy over skill names and descriptions, frontmatter `category`, or your own glob rules in `taproot.config.json`. Zero LLM calls, zero network access.
- **Repo-aware promotion (`--promote`):** Inspects a project's `package.json`, `pyproject.toml`, `Cargo.toml`, `go.mod`, `wrangler.toml`, or `supabase/config.toml` and keeps stack-matching skills warm in the always-on list while routing everything else.
- **Works alongside `npx skills`:** Install and update skills normally (`npx skills add/update`), then re-run `taproot hide`. Identical copies across folders are deduplicated automatically.

---

## Install Everywhere

Taproot ships both as a zero-install CLI on **npm** (`taproot-skills`) and as a multi-harness **plugin / companion skill** (`taproot-manager`) that teaches your agent how to audit, route, promote, and restore your skills on demand.

| Channel | Command |
|---|---|
| **npm / npx (CLI)** | `npx taproot-skills doctor` (read-only check), then `npx taproot-skills hide --dry-run --hint ~/.claude/CLAUDE.md` to preview (or `npm i -g taproot-skills`) |
| **[skills.sh](https://skills.sh/al-kilic/taproot)** | `npx skills add al-kilic/taproot` |
| **Claude Code Plugin** | `/plugin marketplace add al-kilic/taproot` then `/plugin install taproot@taproot-marketplace` |
| **Cursor** | `npx skills add al-kilic/taproot` (not yet in the Cursor marketplace) |
| **OpenAI Codex** | `npx skills add al-kilic/taproot` (not yet in the Codex plugin directory) |
| **Google Antigravity** | `agy plugin install https://github.com/al-kilic/taproot` |
| **Gemini CLI** | `gemini extensions install https://github.com/al-kilic/taproot` |

_Tested on 2026-12-09 by installing from GitHub: `npx skills add`, the Claude Code plugin (`/plugin marketplace add` + `/plugin install`), and Antigravity (`agy plugin install`). Gemini CLI, Cursor, and Codex are not tested yet because those tools were not available to the author; the Gemini command follows its documented extension format. Open an issue if one fails._
| **MCP Server (`stdio`)** | `"command": "npx", "args": ["-y", "taproot-skills", "mcp"]` ([`examples/mcp-config.json`](examples/mcp-config.json)) |

---

## Cross-Harness Support

Not every coding agent implements `disable-model-invocation`. Taproot supports three reversible hiding modes and auto-selects the right one via `--harness`:

| Harness | Preset | Hiding mechanism | Manual `/skill` kept? | Recommended `--hint` target |
|---|---|---|:---:|---|
| **Claude Code** (CLI & Desktop) | `--harness claude` (default) | `disable-model-invocation: true # taproot` | Yes (`/skill`) | `~/.claude/CLAUDE.md` or `./CLAUDE.md` |
| **Cursor** | `--harness cursor` | `disable-model-invocation: true # taproot` | Yes (`/skill`) | `.cursor/rules/taproot.mdc` (`alwaysApply: true`) |
| **GitHub Copilot** | `--harness copilot` | `disable-model-invocation: true # taproot` | Yes (`/skill`) | `.github/copilot-instructions.md` |
| **OpenAI Codex CLI** | `--harness codex` | `agents/openai.yaml` (`allow_implicit_invocation: false`) | Yes (`$skill`) | `~/.codex/AGENTS.md` or `./AGENTS.md` |
| **Gemini CLI** | `--harness gemini` | Off-path `--park` (`<out>/.taproot-parked/`) | Via router | `~/.gemini/GEMINI.md` or `./GEMINI.md` |
| **Google Antigravity** | `--harness antigravity` | Off-path `--park` (`<out>/.taproot-parked/`) | Via router | `~/.gemini/AGENTS.md` or `./AGENTS.md` |
| **OpenCode / Windsurf / Goose** | `--harness opencode` or `--park` | Off-path `--park` (`<out>/.taproot-parked/`) | Via router | `AGENTS.md` |

In `--park` mode, routed skill folders move into `<out>/.taproot-parked/` with a `manifest.json` map so harnesses stop injecting them at startup while `taproot` and `find.mjs` read them directly from `.taproot-parked/`. Running `taproot restore` moves every folder back to its exact original path.

---

## CLI Reference

| Command | What it does |
|---|---|
| `taproot index` | Build the router skill and search index without hiding any skills. |
| `taproot hide` | Build the router, then hide (or `--park`) routed skills from the always-on list. |
| `taproot restore` | Restore hidden frontmatter, Codex `openai.yaml` marks, parked folders, and `--hint`. |
| `taproot find "words"` | Run BM25 keyword search over indexed skills (`-n 5`, `--json`). |
| `taproot status` | Show counts, flat vs routed token estimate, duplicates, missing descriptions, and stale index checks (`--json`). |
| `taproot doctor` | Lint skills for 8k/16k budget truncation, missing/oversized descriptions (`> 1,536` chars), unquoted YAML colons, `> 500`-line compaction cliffs, name collisions, and overlapping triggers. Counts skills from enabled Claude Code plugins by default (`--no-plugins`, `--strict`, `--json`). |
| `taproot promote [dir]` | Detect a repo's tech stack and print matching installed skills to keep warm (`--json`). |
| `taproot mcp` | Start a zero-dependency stdio MCP server exposing `find_skill` and `read_skill`. |

### Common Workflows

**Keep stack-relevant skills warm for the current project, route the rest:**
```bash
npx taproot-skills promote .
npx taproot-skills hide --project --promote . --hint ./CLAUDE.md
```

**Custom grouping and pinned skills (`~/.claude/skills/taproot.config.json`, see [`examples/taproot.config.json`](examples/taproot.config.json)):**
```json
{
  "keep": ["frontend-design"],
  "exclude": ["template-skill"],
  "groups": { "mobile": ["expo-*", "eas-*"] },
  "labels": { "mobile": "iOS, Android, and Expo apps" }
}
```

**Optional MCP server ([`examples/mcp-config.json`](examples/mcp-config.json)):**
Agents with Bash access can already run `node ~/.claude/skills/taproot/find.mjs "query"`. For subagents or MCP clients where you prefer structured tool calls (`find_skill`, `read_skill`), register `npx -y taproot-skills mcp` (published with MCP Registry identifier `io.github.al-kilic/taproot` in [`server.json`](server.json)).

---

## How Taproot Compares

| Approach | Always-on cost (200+ skills) | Hides duplicates cleanly? | Local `< 50 ms` BM25 search? | Runtime required |
|---|---|---|---|---|
| **Flat install** (`~/.claude/skills`) | ~22,500 tokens (truncated at ~1% context cap) | No | No | None |
| **`npx skills` (`find-skills`)** | Searches remote `skills.sh`, does not route local installs | No | No (LLM + network) | Node |
| **`openskills`** | Syncs all skills into `AGENTS.md` (grows linearly) | No | No | Node |
| **`openBitFun/skill_tree`** | Low (Markdown tree) | Rewrites tree folders; no `disable-model-invocation` toggle | No (LLM walks files) | Bash |
| **Python MCP skill routers** | MCP server startup + tool schema tokens | Varies | Via MCP daemon | Python + uv/pip |
| **Taproot (`taproot-skills`)** | **~90 tokens** (+ ~80-token `--hint`) | **Yes** (`flag`, `--codex`, or `--park` + `restore`) | **Yes** (zero-dep Node) | **Node 18+ (0 deps)** |

---

## FAQ

<details>
<summary><strong>Does Taproot phone home or call an LLM when indexing?</strong></summary>
<p>No. Indexing, grouping, linting (<code>doctor</code>), stack detection (<code>promote</code>), and BM25 search are 100% deterministic local code with zero network access and zero dependencies.</p>
</details>

<details>
<summary><strong>What happens when I install or update skills with <code>npx skills</code>?</strong></summary>
<p>Run your previous <code>npx taproot-skills hide ...</code> command again. It is idempotent: new or updated skills get indexed and hidden, unchanged hidden skills are untouched. You can also wire an optional <code>SessionStart</code> hook (<a href="examples/claude-hooks-autoreindex.json"><code>examples/claude-hooks-autoreindex.json</code></a>) to keep the router synced automatically.</p>
</details>

<details>
<summary><strong>Can I still invoke a hidden skill directly with <code>/skill-name</code>?</strong></summary>
<p>Yes on Claude Code, Cursor, and GitHub Copilot (<code>flag</code> mode), and as <code>$skill-name</code> on Codex CLI (<code>--codex</code> mode). In <code>--park</code> mode (used for Gemini CLI and Antigravity), skills move into <code>.taproot-parked/</code> so they are loaded through the Taproot router rather than slash autocomplete.</p>
</details>

<details>
<summary><strong>How do I run the benchmarks myself?</strong></summary>
<p>Clone the repo and run <code>npm test</code> (unit + CLI suite) and <code>npm run eval</code> (clones the 9 pinned public skill repos into <code>eval/.corpus/</code> and runs the offline token + BM25 benchmark). On macOS the first run after cloning can take over a minute while the OS scans the new files (about 95 s on the author's Mac, mostly waiting, not computing); reruns finish in under a second. <code>npm run eval:live -- --limit 10</code> runs real <code>claude -p</code> sessions and uses your Claude quota.</p>
</details>

---

## Limits (Plainly Stated)

- **Plugin skills are routed, not hidden.** Skills from enabled Claude Code plugins (`/plugin install`) are read the way Claude Code loads them: installed and enabled plugins only, installed version only, from the folders each plugin declares. `doctor`, `status`, `index` and `hide` count them and add them to the router, so they stay findable even when the listing gets cut. Taproot never edits plugin files (plugin updates would overwrite the edit anyway), so they stay in the always-on list too. Turn off plugins you don't use with `/plugin`. `--no-plugins` leaves them out; with `--root`, add `--include-plugins` to bring them in.
- **Connector and built-in skills are not counted.** Skills that MCP connectors or the app itself add to the listing never touch the disk, so Taproot can't see them. On a setup with many connectors the real listing is longer than `doctor` reports: leave headroom under the budget.
- **One or two extra file reads per routed task.** Opening a branch file (or running `find.mjs`) and reading the target `SKILL.md` adds 1 to 2 tool calls when a skill is used.
- **Small models need `--hint`.** As shown in the Haiku 5.5 live eval above, a router skill description on its own gets skipped too often; add `--hint ~/.claude/CLAUDE.md` (or `AGENTS.md` / `.mdc`).
- **Native deferral may arrive upstream.** If harnesses eventually ship built-in skill search the way Claude Code defers MCP tools (`ENABLE_TOOL_SEARCH`), you can run `taproot restore` and delete the router in five seconds.

---

## Sibling Project: Leanroot

Taproot fixes a bloated skill list. In practice, **browser screenshots, broken MCP servers, and prompt-cache misses** often burn even more tokens and startup time than skills do.

[**Leanroot**](https://github.com/al-kilic/leanroot) (`npx skills add al-kilic/leanroot`) is Taproot's companion skill and local transcript analyzer: it audits your last 30 days of Claude Code, Antigravity, Gemini CLI, and Codex sessions offline, flags idle or failing MCP servers and repeated localhost screenshot loops, and caps screenshot bloat automatically.

---

## Author & Links

Built by **[Alan Kilic](https://alankilic.com)** ([@al-kilic](https://github.com/al-kilic)), solo founder and developer building privacy-first, open-source developer tools and software.

- **Package & Registries:** [npm (`taproot-skills`)](https://www.npmjs.com/package/taproot-skills) &middot; [skills.sh (`al-kilic/taproot`)](https://skills.sh/al-kilic/taproot) &middot; [MCP Registry (`io.github.al-kilic/taproot`)](server.json)
- **Project Docs:** [Changelog](CHANGELOG.md) &middot; [Contributing](CONTRIBUTING.md) &middot; [Security Policy](SECURITY.md) &middot; [Code of Conduct](CODE_OF_CONDUCT.md)
- **Community & Support:** [Issues](https://github.com/al-kilic/taproot/issues) &middot; [Discussions](https://github.com/al-kilic/taproot/discussions) &middot; [Sibling Repo: Leanroot](https://github.com/al-kilic/leanroot)
- **License:** [MIT](LICENSE) - Copyright (c) 2026 [Alan Kilic](https://alankilic.com)
