import { existsSync, readFileSync, statSync } from "node:fs";
import { readdirSync } from "node:fs";
import { join, resolve } from "node:path";

// Claude Code plugin skills, the way Claude Code itself loads them: only plugins that are
// installed (plugins/installed_plugins.json) AND enabled (enabledPlugins in settings.json),
// only the installed version, and only the skill folders each plugin declares
// (plugin.json "skills", default "skills/"). Read-only: Taproot never edits plugin files,
// the plugin manager owns them and overwrites them on update.

function readJson(file) {
  try { return JSON.parse(readFileSync(file, "utf8")); } catch { return null; }
}

function isDir(p) {
  try { return statSync(p).isDirectory(); } catch { return false; }
}

// "name@marketplace" -> true/false from user settings, then project settings (later wins,
// like Claude Code's settings precedence). Missing everywhere means not enabled.
export function enabledPluginIds(home, projectDir = null) {
  const files = [join(home, ".claude", "settings.json")];
  if (projectDir) files.push(join(projectDir, ".claude", "settings.json"), join(projectDir, ".claude", "settings.local.json"));
  const state = new Map();
  for (const f of files) {
    const s = readJson(f);
    if (!s || typeof s.enabledPlugins !== "object" || !s.enabledPlugins) continue;
    for (const [id, on] of Object.entries(s.enabledPlugins)) state.set(id, on === true);
  }
  return new Set([...state].filter(([, on]) => on).map(([id]) => id));
}

function declaredSkillPaths(installPath) {
  const manifest = readJson(join(installPath, ".claude-plugin", "plugin.json")) ?? {};
  const raw = manifest.skills;
  const list = raw == null ? ["skills"] : (Array.isArray(raw) ? raw : [raw]);
  return { name: manifest.name ? String(manifest.name) : null, paths: list.map((p) => resolve(installPath, String(p))) };
}

// Returns [{ dir, plugin }] for every skill folder an enabled plugin contributes.
export function enabledPluginSkillDirs(home, { projectDir = null } = {}) {
  const installed = readJson(join(home, ".claude", "plugins", "installed_plugins.json"));
  if (!installed || typeof installed.plugins !== "object") return [];
  const enabled = enabledPluginIds(home, projectDir);
  const out = [];
  const seen = new Set();
  for (const [id, installs] of Object.entries(installed.plugins)) {
    if (!enabled.has(id)) continue;
    const entries = Array.isArray(installs) ? installs : [installs];
    // Prefer a user-scope install; otherwise the first one listed.
    const pick = entries.find((e) => e && e.scope === "user") ?? entries[0];
    if (!pick || !pick.installPath || !isDir(pick.installPath)) continue;
    const { name, paths } = declaredSkillPaths(pick.installPath);
    const plugin = name ?? id.split("@")[0];
    for (const p of paths) {
      if (!isDir(p)) continue;
      const candidates = existsSync(join(p, "SKILL.md"))
        ? [p]
        : readdirSync(p, { withFileTypes: true })
          .filter((e) => (e.isDirectory() || e.isSymbolicLink()) && !e.name.startsWith("."))
          .map((e) => join(p, e.name))
          .filter((d) => existsSync(join(d, "SKILL.md")));
      for (const dir of candidates) {
        if (seen.has(dir)) continue;
        seen.add(dir);
        out.push({ dir, plugin });
      }
    }
  }
  return out;
}
