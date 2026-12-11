import { tokenize } from "./bm25.js";

// Deterministic grouping: a skill goes to the group whose keywords it matches best
// (name hits count 3x). A `category` in frontmatter or a config override wins.
// [id, label shown in the router description, keywords]
export const TAXONOMY = [
  ["docs-office", "office files (Word, PDF, slides, sheets)", "docx pdf pptx xlsx document documents office report reports spreadsheet presentation form forms"],
  ["frontend", "frontend", "react nextjs next vue svelte angular tailwind css html ui ux frontend component components web page layout responsive accessibility view transition shadcn"],
  ["design", "design", "design designer brand branding typography art artwork canvas visual theme poster gif logo color colors palette figma illustration motion"],
  ["mobile", "mobile", "ios android expo native mobile eas app store swift kotlin simulator testflight brownfield"],
  ["3d-graphics", "3D", "threejs three webgpu shader shaders gltf scene mesh game games r3f"],
  ["backend", "backend and databases", "api apis server backend database postgres sql supabase redis graphql rest orm prisma drizzle migration migrations queue websocket durable object objects"],
  ["cloud-deploy", "deploy and cloud", "deploy deployment vercel cloudflare workers wrangler aws sagemaker gcp azure docker kubernetes hosting infra infrastructure terraform devcontainer serverless edge cdn dns"],
  ["testing", "testing and debugging", "test tdd playwright cypress jest vitest coverage fuzz fuzzer fuzzing mutation qa harness regression regressions reproduce bug bugs debug debugging property sanitizer"],
  ["security", "security", "security secure vulnerability vulnerabilities audit audits auditing cve exploit semgrep codeql taint sarif attack threat crypto cryptographic constant-time supply chain scanner smart contract blockchain solana zeroize yara wycheproof"],
  ["ai-ml", "AI and ML", "ai llm model models prompt prompts anthropic openai gemini ml training train dataset datasets huggingface transformers embedding embeddings inference mcp agent rag fine-tune gradio"],
  ["payments", "payments", "stripe payment payments billing checkout subscription subscriptions invoice invoices connect pricing metronome"],
  ["writing", "writing", "writing write writer copy copywriting blog content marketing seo email newsletter communication comms announcement documentation coauthoring internal guidelines prose editing edit rewrite rewriting proofread tone voice style humanize humanizer"],
  ["workflow", "git, planning, code review", "git github pr pull request review reviews branch worktree worktrees commit plan plans planning brainstorm refactor refactoring subagent subagents workflow triage issue issues cli"],
  ["data", "data", "data analytics chart charts csv visualization dashboard dashboards metrics notebook pandas"],
].map(([id, label, words]) => ({ id, label, words: new Set(tokenize(words)) }));

const OTHER = { id: "other", label: "everything else" };

function globToRe(g) {
  return new RegExp("^" + g.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
}

export function assignGroups(skills, config = {}) {
  const overrides = Object.entries(config.groups ?? {}).flatMap(([gid, pats]) => pats.map((p) => [gid, globToRe(p)]));
  const labels = new Map(TAXONOMY.map((g) => [g.id, g.label]));
  labels.set(OTHER.id, OTHER.label);
  for (const [gid, label] of Object.entries(config.labels ?? {})) labels.set(gid, label);
  for (const s of skills) {
    const o = overrides.find(([, re]) => re.test(s.name));
    if (o) { s.group = o[0]; continue; }
    if (s.category) {
      const cat = s.category.toLowerCase().replace(/[^a-z0-9]+/g, "-");
      const hit = TAXONOMY.find((g) => g.id === cat || g.words.has(tokenize(cat)[0]));
      s.group = hit ? hit.id : cat;
      continue;
    }
    const nameT = tokenize(s.name.replace(/[-_]/g, " "));
    const descT = tokenize(s.description);
    let best = OTHER.id, bestScore = 0;
    for (const g of TAXONOMY) {
      let sc = 0;
      for (const t of nameT) if (g.words.has(t)) sc += 3;
      for (const t of descT) if (g.words.has(t)) sc += 1;
      if (sc > bestScore) { best = g.id; bestScore = sc; }
    }
    s.group = best;
  }
  const groups = new Map();
  for (const s of skills) {
    if (!groups.has(s.group)) groups.set(s.group, { id: s.group, label: labels.get(s.group) ?? s.group, skills: [] });
    groups.get(s.group).skills.push(s);
  }
  // Keep the router short: groups of one go to "other".
  for (const [id, g] of groups) {
    if (id !== OTHER.id && g.skills.length < 2 && groups.size > 3) {
      if (!groups.has(OTHER.id)) groups.set(OTHER.id, { id: OTHER.id, label: OTHER.label, skills: [] });
      for (const s of g.skills) { s.group = OTHER.id; groups.get(OTHER.id).skills.push(s); }
      groups.delete(id);
    }
  }
  return [...groups.values()].sort((a, b) => (a.id === OTHER.id) - (b.id === OTHER.id) || b.skills.length - a.skills.length);
}

const KW_STOP = new Set(tokenize("covers includes mentions independent worked state tasks needs build building changes requests code analysis project projects file files work works guide guidance best practices tool tools task new provides user users based across"));

// The words that best describe a group: frequent in it, rare elsewhere.
export function groupKeywords(group, allSkills, n = 6) {
  const docFreq = new Map();
  for (const s of allSkills) for (const t of new Set(tokenize(s.name.replace(/[-_]/g, " ") + " " + s.description))) docFreq.set(t, (docFreq.get(t) ?? 0) + 1);
  const inGroup = new Map();
  for (const s of group.skills) for (const t of new Set(tokenize(s.name.replace(/[-_]/g, " ") + " " + s.description))) inGroup.set(t, (inGroup.get(t) ?? 0) + 1);
  return [...inGroup.entries()]
    .filter(([t, c]) => t.length > 2 && !KW_STOP.has(t) && !/^\d+$/.test(t) && (c >= 2 || group.skills.length < 3))
    .map(([t, c]) => [t, c * Math.log(1 + allSkills.length / docFreq.get(t))])
    .sort((a, b) => b[1] - a[1])
    .slice(0, n)
    .map(([t]) => surfaceWord(t, group.skills));
}

// Show "routing", not the stem "rout".
function surfaceWord(token, skills) {
  const counts = new Map();
  for (const s of skills) {
    for (const raw of (s.name.replace(/[-_]/g, " ") + " " + s.description).toLowerCase().split(/[^a-z0-9+#]+/)) {
      if (raw && tokenize(raw)[0] === token) counts.set(raw, (counts.get(raw) ?? 0) + 1);
    }
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? token;
}
