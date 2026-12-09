// Minimal YAML frontmatter reader for SKILL.md files.
// Handles `key: value`, quoted strings, block scalars (| and >) and one level of nesting
// (e.g. `metadata:` with indented keys). Enough for the Agent Skills format; not a YAML parser.

const FENCE = /^---\s*$/;

export function splitFrontmatter(text) {
  const lines = text.split(/\r?\n/);
  if (!FENCE.test(lines[0] ?? "")) return { head: null, headLines: [], bodyStart: 0, lines };
  for (let i = 1; i < lines.length; i++) {
    if (FENCE.test(lines[i])) {
      return { head: lines.slice(1, i).join("\n"), headLines: lines.slice(1, i), bodyStart: i + 1, lines };
    }
  }
  return { head: null, headLines: [], bodyStart: 0, lines };
}

function unquote(v) {
  const s = v.trim();
  if (s.length >= 2 && ((s[0] === '"' && s.at(-1) === '"') || (s[0] === "'" && s.at(-1) === "'"))) {
    const inner = s.slice(1, -1);
    return s[0] === '"' ? inner.replace(/\\"/g, '"').replace(/\\n/g, " ") : inner.replace(/''/g, "'");
  }
  // strip trailing comment
  return s.replace(/\s+#.*$/, "");
}

export function parseFrontmatter(text) {
  const { headLines, bodyStart, lines } = splitFrontmatter(text);
  const data = {};
  let i = 0;
  const indentOf = (l) => l.match(/^\s*/)[0].length;
  const readBlock = (start, baseIndent, folded) => {
    const out = [];
    let j = start;
    while (j < headLines.length && (headLines[j].trim() === "" || indentOf(headLines[j]) > baseIndent)) {
      out.push(headLines[j].trim());
      j++;
    }
    return { value: folded ? out.join(" ").replace(/\s+/g, " ").trim() : out.join("\n").trim(), next: j };
  };
  const parseLevel = (target, baseIndent) => {
    while (i < headLines.length) {
      const line = headLines[i];
      if (line.trim() === "" || line.trim().startsWith("#")) { i++; continue; }
      const ind = indentOf(line);
      if (ind < baseIndent) return;
      const m = line.match(/^\s*([A-Za-z0-9_.-]+)\s*:\s*(.*)$/);
      if (!m) { i++; continue; }
      const [, key, rawVal] = m;
      const val = rawVal.trim();
      i++;
      if (/^[|>][+-]?$/.test(val)) {
        const { value, next } = readBlock(i, ind, val.startsWith(">"));
        target[key] = value;
        i = next;
      } else if (val === "") {
        const nextLine = headLines[i];
        if (nextLine && indentOf(nextLine) > ind && /^\s*-\s/.test(nextLine)) {
          const arr = [];
          while (i < headLines.length && /^\s*-\s/.test(headLines[i])) { arr.push(unquote(headLines[i].replace(/^\s*-\s/, ""))); i++; }
          target[key] = arr;
        } else if (nextLine && indentOf(nextLine) > ind && !/^\s*[A-Za-z0-9_.-]+\s*:(\s|$)/.test(nextLine)) {
          // plain scalar that starts on the next line
          const { value, next } = readBlock(i, ind, true);
          target[key] = unquote(value);
          i = next;
        } else if (nextLine && indentOf(nextLine) > ind) {
          target[key] = {};
          parseLevel(target[key], indentOf(nextLine));
        } else {
          target[key] = "";
        }
      } else if (val.startsWith("[") && val.endsWith("]")) {
        target[key] = val.slice(1, -1).split(",").map((x) => unquote(x)).filter(Boolean);
      } else {
        // plain scalar that may continue on more-indented lines
        let v = unquote(val);
        while (i < headLines.length && headLines[i].trim() !== "" && indentOf(headLines[i]) > ind && !/^\s*[A-Za-z0-9_.-]+\s*:/.test(headLines[i])) {
          v += " " + headLines[i].trim();
          i++;
        }
        target[key] = v;
      }
    }
  };
  parseLevel(data, 0);
  const body = lines.slice(bodyStart).join("\n");
  return { data, body, hasFrontmatter: headLines.length > 0 || bodyStart > 0 };
}
