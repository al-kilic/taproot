# Contributing

Thanks for taking the time to improve Taproot.

## Design Rules

1. **Zero runtime dependencies.** Use Node.js 18+ built-in modules (`node:fs`, `node:path`, `node:crypto`, `node:child_process`, `node:test`) only. Remember that `src/bm25.js` and `src/find-template.mjs` are copied directly into the generated router folder and must stay self-contained.
2. **Reversible disk edits.** Any change Taproot makes to a user's skill folder or instruction file (`hide`, `--codex`, `--park`, `--hint`) must round-trip back to the exact original state on `taproot restore`.
3. **Honest benchmarks.** If you change `src/bm25.js`, `src/groups.js`, or `src/build.js`, run `npm run eval` and report both gains and misses plainly.

## Local Setup

```bash
git clone https://github.com/al-kilic/taproot.git
cd taproot
npm test
npm run eval
```

`npm run eval` clones the 9 pinned public skill repositories in `eval/corpus.json` into `eval/.corpus/` on first run (no API keys or model calls required).

`npm run eval:live` runs real `claude -p` sessions in throwaway project folders (`--setting-sources project`) and spends Claude quota. Run small samples (`npm run eval:live -- --limit 10`) when testing changes.

## Pull Requests

- Open an issue first for larger CLI or routing changes so we agree on scope.
- Add tests in `test/taproot.test.js` for every new flag, edge case, or bug fix.
- Update `README.md` and `CHANGELOG.md` when behavior changes.
