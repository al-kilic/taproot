#!/usr/bin/env node
// Clones the pinned public skill repos from corpus.json into eval/.corpus (skips ones already there).
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
export const corpusDir = join(here, ".corpus");

export function fetchCorpus({ quiet = false } = {}) {
  const { repos } = JSON.parse(readFileSync(join(here, "corpus.json"), "utf8"));
  mkdirSync(corpusDir, { recursive: true });
  for (const { repo, commit } of repos) {
    const dir = join(corpusDir, repo.replace("/", "__"));
    if (existsSync(dir)) continue;
    if (!quiet) console.error(`fetching ${repo}@${commit.slice(0, 7)}`);
    const git = (...a) => execFileSync("git", a, { stdio: "ignore" });
    git("init", "-q", dir);
    git("-C", dir, "remote", "add", "origin", `https://github.com/${repo}.git`);
    git("-C", dir, "fetch", "-q", "--depth", "1", "origin", commit);
    git("-C", dir, "checkout", "-q", "FETCH_HEAD");
  }
  return corpusDir;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) console.log(fetchCorpus());
