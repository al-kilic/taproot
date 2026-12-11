import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import * as api from "../src/index.js";
import { buildIndex, search, tokenize } from "../src/bm25.js";
import { auditSkills } from "../src/doctor.js";
import { parseFrontmatter } from "../src/frontmatter.js";
import { assignGroups } from "../src/groups.js";
import { resolveHarnessDefaults } from "../src/harnesses.js";
import { addCodexMark, addMark, removeCodexMark, removeMark } from "../src/hide.js";
import { hintBlock, removeHint, writeHint } from "../src/hint.js";
import { handleMcpRequest } from "../src/mcp.js";
import { detectProjectStack, recommendPromotions } from "../src/promote.js";
import { enabledPluginSkillDirs } from "../src/plugins.js";
import { scanRoots } from "../src/scan.js";

const cli = join(dirname(fileURLToPath(import.meta.url)), "..", "cli", "taproot.js");

function skill(root, name, description, extra = "", body = "Body.\n") {
  mkdirSync(join(root, name), { recursive: true });
  writeFileSync(join(root, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${description}\n${extra}---\n\n# ${name}\n\n${body}`);
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), "taproot-"));
  skill(root, "pptx", "Create and edit PowerPoint slide decks (.pptx).");
  skill(root, "pdf", "Read, merge, split and fill PDF files.");
  skill(root, "react-perf", "Speed up React and Next.js apps: re-renders, bundle size.");
  skill(root, "tailwind", "Tailwind CSS components and responsive layout.");
  skill(root, "semgrep", "Write Semgrep rules to find security vulnerabilities.");
  skill(root, "fuzz", "Set up a fuzzing harness and find crashes.");
  return root;
}

test("frontmatter: quoted, folded, next-line and nested values", () => {
  const { data } = parseFrontmatter(`---
name: a
description: "Says \\"hi\\""
long: >
  one
  two
next:
  starts on the next line
  and continues
metadata:
  category: design
tags: [x, y]
---
body`);
  assert.equal(data.description, 'Says "hi"');
  assert.equal(data.long, "one two");
  assert.equal(data.next, "starts on the next line and continues");
  assert.equal(data.metadata.category, "design");
  assert.deepEqual(data.tags, ["x", "y"]);
});

test("bm25 ranks the obvious skill first", () => {
  const docs = [
    { name: "pptx", description: "Create PowerPoint slide decks" },
    { name: "pdf", description: "Merge and split PDF files" },
    { name: "xlsx", description: "Spreadsheets with formulas" },
  ];
  const idx = buildIndex(docs);
  assert.equal(search(idx, "make a slide deck")[0].i, 0);
  assert.equal(search(idx, "budget spreadsheet")[0].i, 2);
  assert.deepEqual(search(idx, "zzz"), []);
  assert.ok(tokenize("The tests").includes("test"));
});

test("groups: keywords, category and config override", () => {
  const s = [
    { name: "react-perf", description: "React re-renders" },
    { name: "tailwind", description: "Tailwind CSS" },
    { name: "x", description: "whatever", category: "Payments" },
    { name: "my-thing", description: "nothing matches" },
  ];
  assignGroups(s, { groups: { mine: ["my-*"] } });
  assert.equal(s[0].group, "frontend");
  assert.equal(s[2].group, "payments");
  assert.equal(s[3].group, "mine");
});

test("hide marks are added once and removed exactly", () => {
  const orig = "---\nname: a\ndescription: b\n---\nbody\n";
  const hidden = addMark(orig);
  assert.match(hidden, /disable-model-invocation: true # taproot/);
  assert.equal(addMark(hidden), null);
  assert.equal(removeMark(hidden), orig);
  assert.equal(addMark("---\nname: a\ndisable-model-invocation: true\n---\n"), null, "respects a user setting");
  assert.equal(addMark("no frontmatter"), null);
});

test("codex openai.yaml marks preserve existing content and round-trip", () => {
  const existing = "interface:\n  display_name: Demo\n";
  const marked = addCodexMark(existing);
  assert.match(marked, /allow_implicit_invocation: false # taproot/);
  assert.equal(addCodexMark(marked), null);
  assert.equal(removeCodexMark(marked), existing);
  assert.equal(addCodexMark("policy:\n  allow_implicit_invocation: true\n"), null, "respects existing policy");
});

test("hint block is idempotent, removable, and generates Cursor .mdc frontmatter", () => {
  const dir = mkdtempSync(join(tmpdir(), "taproot-hint-"));
  const f = join(dir, "CLAUDE.md");
  writeFileSync(f, "# Rules\n\nBe nice.\n");
  const block = hintBlock(3, [{ id: "frontend", label: "frontend" }], "/x/taproot");
  assert.ok(writeHint(f, block));
  assert.equal(writeHint(f, block), false);
  assert.ok(removeHint(f));
  assert.equal(readFileSync(f, "utf8"), "# Rules\n\nBe nice.\n");

  const mdc = join(dir, ".cursor", "rules", "taproot.mdc");
  assert.ok(writeHint(mdc, block));
  const mdcText = readFileSync(mdc, "utf8");
  assert.match(mdcText, /alwaysApply: true/);
  assert.match(mdcText, /<!-- taproot:start -->/);
  assert.ok(removeHint(mdc));
  assert.equal(existsSync(mdc), false, "removes standalone generated .mdc file cleanly");
});

test("scan dedupes identical copies and keeps the router out", () => {
  const root = fixture();
  const other = mkdtempSync(join(tmpdir(), "taproot-b-"));
  skill(other, "pdf", "Read, merge, split and fill PDF files.");
  skill(root, "taproot", "router");
  const { skills, duplicates } = scanRoots([root, other]);
  assert.equal(skills.length, 6);
  assert.equal(duplicates.length, 1);
  assert.ok(!skills.some((s) => s.name === "taproot"));
});

test("harness presets resolve roots, output, and hiding strategy", () => {
  const gem = resolveHarnessDefaults({ harness: "gemini", roots: [], project: false }, "/mock/home", "/mock/proj");
  assert.equal(gem.mode, "park");
  assert.equal(gem.out, "/mock/home/.gemini/skills");

  const agyProj = resolveHarnessDefaults({ harness: "antigravity", roots: [], project: true }, "/mock/home", "/mock/proj");
  assert.equal(agyProj.mode, "park");
  assert.equal(agyProj.out, "/mock/proj/.agents/skills");

  const codex = resolveHarnessDefaults({ harness: "codex", roots: [], project: false }, "/mock/home", "/mock/proj");
  assert.equal(codex.mode, "codex");

  assert.throws(() => resolveHarnessDefaults({ harness: "unknown", roots: [] }, "/mock/home"));
});

test("cli: hide, find, status, restore round trip", () => {
  const root = fixture();
  const before = readFileSync(join(root, "pdf", "SKILL.md"), "utf8");
  const run = (...a) => execFileSync("node", [cli, ...a, "--root", root, "--out", root], { encoding: "utf8" });
  assert.match(run("hide"), /Hid 6 skills/);
  assert.match(readFileSync(join(root, "pdf", "SKILL.md"), "utf8"), /# taproot/);
  const router = readFileSync(join(root, "taproot", "SKILL.md"), "utf8");
  assert.match(router, /^---\nname: taproot\ndescription: "Index of 6 more installed skills/);
  assert.match(run("find", "merge two pdf files"), /^pdf /);
  assert.match(execFileSync("node", [join(root, "taproot", "find.mjs"), "slide deck"], { encoding: "utf8" }), /^pptx /);
  assert.match(run("status"), /Router: up to date, 6 skills/);
  assert.match(run("hide"), /Hid 0 skills/, "second run changes nothing");
  assert.match(run("restore"), /Restored 6 skills/);
  assert.equal(readFileSync(join(root, "pdf", "SKILL.md"), "utf8"), before);
});

test("cli: --park moves skills off-path, keeps router search working, unparks --keep, and restores cleanly", () => {
  const root = fixture();
  const run = (...a) => execFileSync("node", [cli, ...a, "--root", root, "--out", root], { encoding: "utf8" });

  assert.match(run("hide", "--park"), /Parked 6 skills/);
  assert.equal(existsSync(join(root, "pdf")), false, "pdf moved out of active root");
  assert.equal(existsSync(join(root, ".taproot-parked", "pdf", "SKILL.md")), true);

  const hits = JSON.parse(run("find", "merge pdf", "--json"));
  assert.equal(hits[0].name, "pdf");
  assert.equal(existsSync(hits[0].path), true, "indexed path points to parked SKILL.md");

  assert.match(run("hide", "--park"), /Parked 0 skills/, "second park run is idempotent");

  // Promoting `pdf` to --keep unparks it back into the active root while leaving the rest parked.
  assert.match(run("hide", "--park", "--keep", "pdf"), /1 kept in the always-on list: pdf/);
  assert.equal(existsSync(join(root, "pdf", "SKILL.md")), true, "kept skill unparked");
  assert.equal(existsSync(join(root, "pptx")), false, "other skills remain parked");

  assert.match(run("restore"), /Restored 5 skills/);
  assert.equal(existsSync(join(root, "pptx", "SKILL.md")), true);
  assert.equal(existsSync(join(root, ".taproot-parked")), false, "park folder removed when empty");
});

test("cli: --codex sidecar round trip", () => {
  const root = fixture();
  mkdirSync(join(root, "pdf", "agents"), { recursive: true });
  writeFileSync(join(root, "pdf", "agents", "openai.yaml"), "interface:\n  display_name: PDF\n");
  const run = (...a) => execFileSync("node", [cli, ...a, "--root", root, "--out", root], { encoding: "utf8" });

  assert.match(run("hide", "--codex"), /Hid 6 skills/);
  assert.match(readFileSync(join(root, "pdf", "agents", "openai.yaml"), "utf8"), /allow_implicit_invocation: false # taproot/);
  assert.equal(existsSync(join(root, "pptx", "agents", "openai.yaml")), true);

  assert.match(run("restore"), /Restored 6 skills/);
  assert.equal(readFileSync(join(root, "pdf", "agents", "openai.yaml"), "utf8"), "interface:\n  display_name: PDF\n");
  assert.equal(existsSync(join(root, "pptx", "agents")), false, "removes taproot-created agents dir");
});

test("doctor catches missing frontmatter, collisions, unquoted colons, long bodies, and trigger overlap", () => {
  const rootA = mkdtempSync(join(tmpdir(), "taproot-docA-"));
  const rootB = mkdtempSync(join(tmpdir(), "taproot-docB-"));

  // 1. Missing frontmatter
  mkdirSync(join(rootA, "bare"));
  writeFileSync(join(rootA, "bare", "SKILL.md"), "# No frontmatter here\n");

  // 2. Unquoted colon & short description
  mkdirSync(join(rootA, "colon-trap"));
  writeFileSync(join(rootA, "colon-trap", "SKILL.md"), "---\nname: colon-trap\ndescription: Use when: things break\n---\nbody\n");

  // 3. Name collision across roots with different content
  skill(rootA, "tdd", "Run red green refactor test-driven development workflow for features.");
  skill(rootB, "tdd", "Different TDD skill from another pack with custom steps.");

  // 4. High trigger overlap + huge body
  const hugeBody = Array.from({ length: 520 }, (_, i) => `Line ${i} of instructions`).join("\n");
  skill(rootA, "stripe-webhooks-a", "Verify Stripe webhook signatures, handle checkout events, and retry failed billing webhooks.", "", hugeBody);
  skill(rootA, "stripe-webhooks-b", "Verify Stripe webhook signatures, handle checkout events, and debug failed billing webhooks.");

  const { skills, duplicates } = scanRoots([rootA, rootB]);
  const rep = auditSkills(skills, duplicates);
  const codes = new Set(rep.issues.map((i) => i.code));
  assert.ok(codes.has("missing-frontmatter"));
  assert.ok(codes.has("missing-description"));
  assert.ok(codes.has("unquoted-colon"));
  assert.ok(codes.has("name-collision"));
  assert.ok(codes.has("compaction-cliff"));
  assert.ok(codes.has("trigger-overlap"));

  const outJson = JSON.parse(execFileSync("node", [cli, "doctor", "--root", rootA, "--root", rootB, "--json"], { encoding: "utf8" }));
  assert.ok(outJson.summary.counts.error >= 2);
  assert.throws(() => execFileSync("node", [cli, "doctor", "--root", rootA, "--strict"], { stdio: "pipe" }));
});

test("promote detects repo stack and auto-keeps matching skills on hide --promote", () => {
  const root = fixture();
  const proj = mkdtempSync(join(tmpdir(), "taproot-proj-"));
  writeFileSync(join(proj, "package.json"), JSON.stringify({
    dependencies: { next: "15.0.0", react: "19.0.0", tailwindcss: "4.0.0" },
  }));

  const stack = detectProjectStack(proj);
  assert.ok(stack.some((s) => s.tag === "nextjs"));
  assert.ok(stack.some((s) => s.tag === "tailwind"));

  const { skills } = scanRoots([root]);
  const recs = recommendPromotions(skills, stack);
  const names = recs.map((r) => r.skill.name);
  assert.ok(names.includes("react-perf"));
  assert.ok(names.includes("tailwind"));
  assert.ok(!names.includes("pptx"));

  const out = execFileSync("node", [cli, "hide", "--root", root, "--out", root, "--promote", proj], { encoding: "utf8" });
  assert.match(out, /Auto-promoted for stack/);
  assert.doesNotMatch(readFileSync(join(root, "react-perf", "SKILL.md"), "utf8"), /# taproot/, "promoted skill stays unhidden");
  assert.match(readFileSync(join(root, "pptx", "SKILL.md"), "utf8"), /# taproot/, "unrelated skill is hidden");
});

test("mcp server handles initialize, tools/list, find_skill, and read_skill over stdio", async () => {
  const root = fixture();
  execFileSync("node", [cli, "index", "--root", root, "--out", root], { encoding: "utf8" });
  const index = JSON.parse(readFileSync(join(root, "taproot", "index.json"), "utf8"));

  // Direct handler unit check
  const initRes = handleMcpRequest({ jsonrpc: "2.0", id: 1, method: "initialize", params: {} }, () => index);
  assert.equal(initRes.result.serverInfo.name, "taproot-skills");
  const listRes = handleMcpRequest({ jsonrpc: "2.0", id: 2, method: "tools/list" }, () => index);
  assert.equal(listRes.result.tools.length, 2);

  // Subprocess Content-Length framing check
  const proc = spawn("node", [cli, "mcp", "--out", root], { stdio: ["pipe", "pipe", "pipe"] });
  const sendFramed = (obj) => {
    const s = JSON.stringify(obj);
    proc.stdin.write(`Content-Length: ${Buffer.byteLength(s)}\r\n\r\n${s}`);
  };

  const responses = await new Promise((resolve) => {
    let raw = "";
    const parsed = [];
    proc.stdout.on("data", (d) => {
      raw += d.toString("utf8");
      while (true) {
        const idx = raw.indexOf("\r\n\r\n");
        if (idx < 0) break;
        const m = raw.slice(0, idx).match(/Content-Length:\s*(\d+)/i);
        const len = Number(m[1]);
        if (raw.length < idx + 4 + len) break;
        parsed.push(JSON.parse(raw.slice(idx + 4, idx + 4 + len)));
        raw = raw.slice(idx + 4 + len);
      }
      if (parsed.length === 2) {
        proc.kill();
        resolve(parsed);
      }
    });
    sendFramed({ jsonrpc: "2.0", id: 10, method: "tools/call", params: { name: "find_skill", arguments: { query: "merge pdf" } } });
    sendFramed({ jsonrpc: "2.0", id: 11, method: "tools/call", params: { name: "read_skill", arguments: { id: "pdf" } } });
  });

  assert.match(responses[0].result.content[0].text, /pdf \[docs-office\]/);
  assert.match(responses[1].result.content[0].text, /Read, merge, split and fill PDF files/);
});

test("public package barrel exports core functions and CLI --version works", () => {
  assert.equal(typeof api.scanRoots, "function");
  assert.equal(typeof api.auditSkills, "function");
  assert.equal(typeof api.runMcpServer, "function");
  const ver = execFileSync("node", [cli, "--version"], { encoding: "utf8" }).trim();
  assert.match(ver, /^\d+\.\d+\.\d+$/);
});

test("enabled Claude Code plugin skills are found, named plugin:skill, and never edited by hide", () => {
  const home = mkdtempSync(join(tmpdir(), "taproot-home-"));
  const cache = join(home, ".claude", "plugins", "cache");
  // Plugin A: default skills/ layout, enabled.
  const a = join(cache, "mkt", "writer", "1.0.0");
  skill(join(a, "skills"), "polish", "Rewrite prose so it reads like the writer.");
  mkdirSync(join(a, ".claude-plugin"), { recursive: true });
  writeFileSync(join(a, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "writer" }));
  // Plugin B: skill at the plugin root ("skills": ["./"]), enabled.
  const b = join(cache, "mkt2", "solo", "2.0.0");
  mkdirSync(join(b, ".claude-plugin"), { recursive: true });
  writeFileSync(join(b, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "solo", skills: ["./"] }));
  writeFileSync(join(b, "SKILL.md"), "---\nname: solo\ndescription: One skill at the plugin root.\n---\n\nBody.\n");
  // Plugin C: installed but disabled.
  const c = join(cache, "mkt", "off", "1.0.0");
  skill(join(c, "skills"), "hidden-one", "Should not be listed.");
  writeFileSync(join(home, ".claude", "plugins", "installed_plugins.json"), JSON.stringify({ version: 2, plugins: {
    "writer@mkt": [{ scope: "user", installPath: a, version: "1.0.0" }],
    "solo@mkt2": [{ scope: "user", installPath: b, version: "2.0.0" }],
    "off@mkt": [{ scope: "user", installPath: c, version: "1.0.0" }],
  } }));
  writeFileSync(join(home, ".claude", "settings.json"), JSON.stringify({ enabledPlugins: { "writer@mkt": true, "solo@mkt2": true, "off@mkt": false } }));

  const dirs = enabledPluginSkillDirs(home);
  assert.deepEqual(dirs.map((d) => d.plugin).sort(), ["solo", "writer"]);
  const { skills } = scanRoots([], { pluginSkillDirs: dirs });
  assert.deepEqual(skills.map((s) => s.name).sort(), ["solo:solo", "writer:polish"]);
  assert.ok(skills.every((s) => s.isPlugin));

  // Through the CLI with HOME pointed at the fake home: plugins are routed, but files stay untouched.
  const userSkills = join(home, ".claude", "skills");
  skill(userSkills, "pdf", "Read, merge, split and fill PDF files.");
  const before = readFileSync(join(a, "skills", "polish", "SKILL.md"), "utf8");
  execFileSync("node", [cli, "hide"], { encoding: "utf8", env: { ...process.env, HOME: home } });
  assert.equal(readFileSync(join(a, "skills", "polish", "SKILL.md"), "utf8"), before);
  const index = JSON.parse(readFileSync(join(userSkills, "taproot", "index.json"), "utf8"));
  assert.ok(index.skills.some((s) => s.name === "writer:polish"));
  assert.match(readFileSync(join(userSkills, "pdf", "SKILL.md"), "utf8"), /# taproot/);
  const doctor = execFileSync("node", [cli, "doctor", "--json"], { encoding: "utf8", env: { ...process.env, HOME: home } });
  assert.equal(JSON.parse(doctor).summary.plugins.skills, 2);
  const noPlugins = execFileSync("node", [cli, "doctor", "--json", "--no-plugins"], { encoding: "utf8", env: { ...process.env, HOME: home } });
  assert.equal(JSON.parse(noPlugins).summary.plugins.skills, 0);
});
