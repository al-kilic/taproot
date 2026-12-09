#!/usr/bin/env node
// Offline eval: no model calls.
// 1. Listing cost: tokens the always-on skill list costs, flat vs. with the Taproot router,
//    at 25 / 50 / 100 / 200 / all skills of the public corpus.
// 2. Search accuracy: for each prompt in prompts.jsonl, is an expected skill in the top 1 / 3 / 5
//    of `find`, and is it in the group the router table suggests?
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { buildIndex, search } from "../src/bm25.js";
import { routerDescription } from "../src/build.js";
import { assignGroups } from "../src/groups.js";
import { listingTokens, ROUTER_NAME, scanRoots } from "../src/scan.js";
import { fetchCorpus } from "./fetch.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const { skills } = scanRoots([fetchCorpus()], { deep: true });
const groups = assignGroups(skills);
const prompts = readFileSync(join(here, "prompts.jsonl"), "utf8").trim().split("\n").map((l) => JSON.parse(l));

// Seeded shuffle so subsets are the same on every run.
let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
const shuffled = skills.slice().sort(() => rand() - 0.5);

const sizes = [25, 50, 100, 200, skills.length].filter((n, i, a) => n <= skills.length && a.indexOf(n) === i);
const cost = sizes.map((n) => {
  const sub = shuffled.slice(0, n).map((s) => ({ ...s }));
  const g = assignGroups(sub);
  const flat = sub.reduce((a, s) => a + listingTokens(s), 0);
  const router = Math.ceil(`- ${ROUTER_NAME}: ${routerDescription(sub, g)}`.length / 4);
  return { skills: n, flat, router, saved: 1 - router / flat };
});

const index = buildIndex(skills);
const byName = new Map(skills.map((s) => [s.name, s]));
const pos = prompts.filter((p) => p.expect.length);
const missing = pos.flatMap((p) => p.expect).filter((n) => !byName.has(n));
if (missing.length) console.error(`warning: expected skills not in corpus: ${[...new Set(missing)].join(", ")}`);
let at1 = 0, at3 = 0, at5 = 0;
const misses = [];
for (const p of pos) {
  const hits = search(index, p.prompt, { limit: 5 }).map((h) => skills[h.i].name);
  const rank = hits.findIndex((n) => p.expect.includes(n));
  if (rank === 0) at1++;
  if (rank >= 0 && rank < 3) at3++;
  if (rank >= 0) at5++;
  if (rank < 0 || rank >= 3) misses.push({ prompt: p.prompt, expect: p.expect, got: hits.slice(0, 3) });
}
const groupOf = (n) => byName.get(n)?.group;
const result = {
  corpus: { skills: skills.length, groups: groups.map((g) => [g.id, g.skills.length]) },
  cost,
  search: { prompts: pos.length, top1: at1 / pos.length, top3: at3 / pos.length, top5: at5 / pos.length },
  expectedGroups: Object.fromEntries(pos.map((p) => [p.expect[0], groupOf(p.expect[0])])),
  misses,
};
writeFileSync(join(here, "results-offline.json"), JSON.stringify(result, null, 2) + "\n");

const pct = (x) => `${Math.round(x * 100)}%`;
const fmt = (n) => n.toLocaleString("en-US");
console.log(`Corpus: ${skills.length} unique skills from ${JSON.parse(readFileSync(join(here, "corpus.json"))).repos.length} public repos\n`);
console.log("| Skills installed | Always-on list, flat | With Taproot | Saved |\n|---:|---:|---:|---:|");
for (const c of cost) console.log(`| ${c.skills} | ${fmt(c.flat)} tokens | ${fmt(c.router)} tokens | ${pct(c.saved)} |`);
console.log(`\nSearch (\`taproot find\` with the raw prompt, ${pos.length} prompts): top-1 ${pct(result.search.top1)}, top-3 ${pct(result.search.top3)}, top-5 ${pct(result.search.top5)}`);
if (misses.length) {
  console.log(`\nNot in the top 3 (${misses.length}):`);
  for (const m of misses) console.log(`- "${m.prompt}" expected ${m.expect.join("|")}, got ${m.got.join(", ")}`);
}
