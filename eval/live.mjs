#!/usr/bin/env node
// Live eval: real Claude Code sessions (`claude -p`), same prompts, two setups:
//   flat:    every corpus skill installed in .claude/skills the normal way
//   taproot: the same skills, hidden by Taproot, with the router skill in front
//   taproot+hint: as taproot, plus the 3-line pointer in the project's CLAUDE.md
// Measures whether an expected skill gets loaded, how many tokens the first request costs,
// and how many tool calls it took. Only project settings load (no user skills, no MCP).
// This spends real quota: ~2 short sessions per prompt. Usage:
//   node eval/live.mjs [--model haiku] [--limit 10] [--concurrency 4] [--modes flat,taproot]
import { spawn } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { writeRouter } from "../src/build.js";
import { assignGroups } from "../src/groups.js";
import { hideSkills } from "../src/hide.js";
import { hintBlock, writeHint } from "../src/hint.js";
import { scanRoots } from "../src/scan.js";
import { fetchCorpus } from "./fetch.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const opt = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
const model = opt("--model", "haiku");
const limit = Number(opt("--limit", 0));
const concurrency = Number(opt("--concurrency", 4));
const modes = opt("--modes", "flat,taproot,taproot+hint").split(",");
const liveDir = join(here, ".live");
const slug = (m) => m.replace(/[^a-z0-9]+/g, "-");

function setup(mode) {
  const proj = join(liveDir, slug(mode));
  const skillsDir = join(proj, ".claude", "skills");
  if (existsSync(proj)) rmSync(proj, { recursive: true });
  mkdirSync(skillsDir, { recursive: true });
  const { skills } = scanRoots([fetchCorpus({ quiet: true })], { deep: true });
  for (const s of skills) cpSync(s.dir, join(skillsDir, s.id.replace("~", "-")), { recursive: true });
  if (mode.startsWith("taproot")) {
    const { skills: installed } = scanRoots([skillsDir]);
    const groups = assignGroups(installed);
    const routerDir = writeRouter(skillsDir, installed, groups);
    hideSkills(installed);
    if (mode === "taproot+hint") writeHint(join(proj, "CLAUDE.md"), hintBlock(installed.length, groups, routerDir));
  }
  return proj;
}

function run(proj, prompt) {
  return new Promise((resolve) => {
    const cmd = ["-p", prompt, "--model", model, "--output-format", "stream-json", "--verbose",
      "--max-turns", "6", "--setting-sources", "project", "--strict-mcp-config", "--no-session-persistence",
      "--allowedTools", "Skill", "Read", "Glob", "Grep", "Bash(node:*)"];
    const p = spawn("claude", cmd, { cwd: proj, stdio: ["ignore", "pipe", "pipe"] });
    let buf = "";
    const r = { tools: [], loaded: [], routerUsed: false, searched: false, toolCalls: 0, firstInput: null, cost: 0, listed: null };
    p.stdout.on("data", (d) => {
      buf += d;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        let e;
        try { e = JSON.parse(line); } catch { continue; }
        if (e.type === "system" && e.subtype === "init") r.listed = (e.skills ?? []).length;
        if (e.type === "assistant") {
          const u = e.message?.usage;
          if (u && r.firstInput === null) r.firstInput = (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0);
          for (const b of e.message?.content ?? []) {
            if (b.type !== "tool_use") continue;
            r.toolCalls++;
            r.tools.push(b.name);
            const inp = b.input ?? {};
            if (b.name === "Skill") {
              const n = String(inp.skill ?? inp.command ?? "").replace(/^\//, "");
              if (n === "taproot") r.routerUsed = true; else r.loaded.push(n);
            }
            if (b.name === "Read") {
              const m = String(inp.file_path ?? "").match(/\.claude\/skills\/([^/]+)\/(SKILL\.md|branches\/)/);
              if (m && m[1] === "taproot") r.routerUsed = true;
              else if (m) r.loaded.push(m[1]);
            }
            if (b.name === "Bash" && /find\.mjs/.test(String(inp.command))) { r.searched = true; r.routerUsed = true; }
          }
        }
        if (e.type === "result") r.cost = e.total_cost_usd ?? 0;
      }
    });
    const timer = setTimeout(() => p.kill("SIGTERM"), 240_000);
    p.on("close", () => { clearTimeout(timer); resolve(r); });
  });
}

async function pool(items, n, fn) {
  const out = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (next < items.length) { const i = next++; out[i] = await fn(items[i], i); }
  }));
  return out;
}

let prompts = readFileSync(join(here, "prompts.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));
if (limit) prompts = prompts.slice(0, limit);
const projects = Object.fromEntries(modes.map((m) => [m, setup(m)]));
const jobs = prompts.flatMap((p) => modes.map((m) => ({ p, m })));
let done = 0;
const results = await pool(jobs, concurrency, async ({ p, m }) => {
  const r = await run(projects[m], p.prompt);
  done++;
  const ok = p.expect.length ? r.loaded.some((n) => p.expect.includes(n)) : r.loaded.length === 0;
  process.stderr.write(`[${done}/${jobs.length}] ${m.padEnd(12)} ${ok ? "ok  " : "MISS"} ${p.prompt.slice(0, 60)} -> ${r.loaded.join(",") || "-"}\n`);
  return { mode: m, prompt: p.prompt, expect: p.expect, ok, ...r };
});

const summary = {};
for (const m of modes) {
  const rs = results.filter((r) => r.mode === m);
  const pos = rs.filter((r) => r.expect.length), neg = rs.filter((r) => !r.expect.length);
  const avg = (xs) => xs.reduce((a, b) => a + b, 0) / Math.max(xs.length, 1);
  summary[m] = {
    found: pos.filter((r) => r.ok).length, of: pos.length,
    falseLoads: neg.filter((r) => !r.ok).length, negatives: neg.length,
    firstRequestTokens: Math.round(avg(rs.map((r) => r.firstInput ?? 0))),
    skillsListed: rs[0]?.listed,
    routerUsed: m === "flat" ? null : pos.filter((r) => r.routerUsed).length,
    toolCalls: +avg(pos.map((r) => r.toolCalls)).toFixed(1),
    costUsd: +rs.reduce((a, r) => a + r.cost, 0).toFixed(2),
  };
}
writeFileSync(join(here, `results-live-${model}${limit ? "-sample" : ""}.json`), JSON.stringify({ model, date: new Date().toISOString().slice(0, 10), summary, results }, null, 2) + "\n");
console.log(`\nModel: ${model}, ${prompts.length} prompts\n`);
console.log("| Setup | Right skill loaded | Router opened | Loaded a skill when none fit | First request (tokens) | Tool calls per task |\n|---|---:|---:|---:|---:|---:|");
for (const m of modes) {
  const s = summary[m];
  console.log(`| ${m} | ${s.found}/${s.of} (${Math.round((100 * s.found) / s.of)}%) | ${s.routerUsed ?? "-"} | ${s.falseLoads}/${s.negatives} | ${s.firstRequestTokens.toLocaleString("en-US")} | ${s.toolCalls} |`);
}
