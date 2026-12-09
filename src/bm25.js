// Zero-dependency BM25 keyword search over skill names, descriptions and headings.
// This file is copied next to the generated router as bm25.mjs, so keep it self-contained.

const STOP = new Set(("a an and are as at be by can do for from has have how i if in into is it its " +
  "me my no not of on or our so than that the their them then there these this to use used uses using " +
  "via was we what when where which while who why will with you your skill skills claude agent agents " +
  "should any all also more most other some such only just like need want help make").split(" "));

const SYN = {
  js: "javascript", ts: "typescript", k8s: "kubernetes", db: "database", pg: "postgres",
  postgresql: "postgres", auth: "authentication", "3d": "threejs", webgl: "threejs",
  ppt: "pptx", powerpoint: "pptx", slides: "pptx", deck: "pptx", excel: "xlsx", spreadsheet: "xlsx",
  word: "docx", llm: "ai", tests: "test", testing: "test", e2e: "test", ci: "pipeline",
  repo: "github", pr: "pull", vuln: "vulnerability", vulns: "vulnerability", iphone: "ios",
};

export function stem(w) {
  if (w.length > 5 && w.endsWith("ies")) return w.slice(0, -3) + "y";
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("ed")) return w.slice(0, -2);
  if (w.length > 3 && w.endsWith("s") && !w.endsWith("ss") && !w.endsWith("us")) return w.slice(0, -1);
  return w;
}

export function tokenize(text) {
  const out = [];
  for (const raw of String(text).toLowerCase().split(/[^a-z0-9+#]+/)) {
    if (!raw || raw.length < 2 || STOP.has(raw)) continue;
    const w = SYN[raw] ?? raw;
    out.push(stem(w));
  }
  return out;
}

// docs: [{ name, description, headings }] -> serialisable index
export function buildIndex(docs) {
  const rows = docs.map((d) => {
    const tf = {};
    const add = (text, weight) => { for (const t of tokenize(text)) tf[t] = (tf[t] ?? 0) + weight; };
    add(String(d.name).replace(/[-_]/g, " "), 3);
    add(d.description ?? "", 2);
    add(d.headings ?? "", 1);
    const len = Object.values(tf).reduce((a, b) => a + b, 0);
    return { tf, len };
  });
  const df = {};
  for (const r of rows) for (const t of Object.keys(r.tf)) df[t] = (df[t] ?? 0) + 1;
  const avg = rows.reduce((a, r) => a + r.len, 0) / Math.max(rows.length, 1);
  return { n: rows.length, avg, df, rows };
}

export function search(index, query, { k1 = 1.2, b = 0.75, limit = 5 } = {}) {
  const terms = [...new Set(tokenize(query))];
  const scores = [];
  index.rows.forEach((r, i) => {
    let s = 0;
    for (const t of terms) {
      const f = r.tf[t];
      if (!f) continue;
      const df = index.df[t] ?? 0;
      const idf = Math.log(1 + (index.n - df + 0.5) / (df + 0.5));
      s += idf * ((f * (k1 + 1)) / (f + k1 * (1 - b + b * (r.len / index.avg))));
    }
    if (s > 0) scores.push({ i, score: s });
  });
  return scores.sort((x, y) => y.score - x.score).slice(0, limit);
}
