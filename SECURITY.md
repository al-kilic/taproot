# Security Policy

## Supported Versions

Only the latest minor release of `taproot-skills` receives security updates.

| Version | Supported |
|---|---|
| 0.1.x | Yes |

## Scope

Taproot reads and modifies local `SKILL.md` files, optional instruction files passed via `--hint`, and local directories under `--root` and `--out`. It makes zero network calls during normal CLI operation (`eval/fetch.mjs` clones public repositories only when running `npm run eval`).

Security issues we take seriously include:
- Path traversal or unintended writes outside `--root`, `--out`, and `--hint` targets
- Lossy `hide` / `--park` / `restore` mutations that could corrupt or drop user files
- Command or prompt injection vectors in generated router files or the optional stdio MCP server

## Reporting a Vulnerability

Please **do not** open a public GitHub issue for security vulnerabilities.

Report privately through GitHub Security Advisories:
1. Visit [https://github.com/al-kilic/taproot/security/advisories/new](https://github.com/al-kilic/taproot/security/advisories/new).
2. Include the `taproot-skills` version, Node.js version, OS, and minimal reproduction steps.

You can expect an initial response within 72 hours.
