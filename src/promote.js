import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { tokenize } from "./bm25.js";

// Inspects a project directory's manifest files (package.json, pyproject.toml,
// Cargo.toml, go.mod, wrangler.toml, supabase/, Dockerfile, etc.) and recommends
// matching installed skills to keep in the always-on list for that repository.

const PKG_RULES = [
  { tag: "nextjs", deps: ["next"], words: "next nextjs vercel rsc app router" },
  { tag: "react", deps: ["react", "react-dom"], words: "react jsx component frontend" },
  { tag: "vue", deps: ["vue", "nuxt"], words: "vue nuxt frontend" },
  { tag: "svelte", deps: ["svelte", "@sveltejs/kit"], words: "svelte sveltekit frontend" },
  { tag: "tailwind", deps: ["tailwindcss"], words: "tailwind css design styling" },
  { tag: "expo", deps: ["expo", "expo-router", "react-native"], words: "expo react native mobile ios android eas" },
  { tag: "threejs", deps: ["three", "@react-three/fiber", "@react-three/drei"], words: "threejs three webgl webgpu shader gltf r3f" },
  { tag: "stripe", deps: ["stripe", "@stripe/stripe-js"], words: "stripe payment billing checkout connect" },
  { tag: "supabase", deps: ["@supabase/supabase-js", "@supabase/ssr"], words: "supabase postgres sql database rls" },
  { tag: "database-orm", deps: ["prisma", "@prisma/client", "drizzle-orm", "pg", "postgres"], words: "postgres sql database migration orm prisma drizzle" },
  { tag: "cloudflare", deps: ["wrangler", "@cloudflare/workers-types", "hono"], words: "cloudflare workers wrangler durable objects" },
  { tag: "playwright", deps: ["@playwright/test", "playwright", "cypress"], words: "playwright cypress webapp e2e browser testing" },
  { tag: "testing-js", deps: ["vitest", "jest", "fast-check"], words: "vitest jest test tdd property" },
  { tag: "mcp-ai", deps: ["@modelcontextprotocol/sdk", "@anthropic-ai/sdk", "openai", "ai"], words: "mcp claude anthropic llm prompt agent" },
];

export function detectProjectStack(projectDir = ".") {
  const dir = resolve(projectDir);
  const tags = new Map();
  const addTag = (tag, words, source) => {
    if (!tags.has(tag)) tags.set(tag, { tag, tokens: new Set(tokenize(words)), sources: [] });
    tags.get(tag).sources.push(source);
  };

  const pkgFile = join(dir, "package.json");
  if (existsSync(pkgFile)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgFile, "utf8"));
      const allDeps = new Set([
        ...Object.keys(pkg.dependencies ?? {}),
        ...Object.keys(pkg.devDependencies ?? {}),
        ...Object.keys(pkg.peerDependencies ?? {}),
      ]);
      for (const rule of PKG_RULES) {
        const hit = rule.deps.find((d) => allDeps.has(d));
        if (hit) addTag(rule.tag, rule.words, `package.json (${hit})`);
      }
      if (allDeps.has("typescript") || existsSync(join(dir, "tsconfig.json"))) {
        addTag("typescript", "typescript ts types", "tsconfig.json");
      }
    } catch { /* ignore malformed package.json */ }
  } else if (existsSync(join(dir, "tsconfig.json"))) {
    addTag("typescript", "typescript ts types", "tsconfig.json");
  }

  if (existsSync(join(dir, "pyproject.toml")) || existsSync(join(dir, "requirements.txt"))) {
    const src = existsSync(join(dir, "pyproject.toml")) ? "pyproject.toml" : "requirements.txt";
    addTag("python", "python modern-python pytest uv ruff", src);
    try {
      const pyText = readFileSync(join(dir, src), "utf8").toLowerCase();
      if (/torch|transformers|trl|datasets|gradio|huggingface/.test(pyText)) {
        addTag("huggingface-ml", "huggingface transformers trl gradio dataset training ml", src);
      }
      if (/fastapi|django|flask|sqlalchemy|psycopg/.test(pyText)) {
        addTag("python-backend", "api postgres database sql backend", src);
      }
    } catch { /* ignore */ }
  }

  if (existsSync(join(dir, "Cargo.toml"))) addTag("rust", "rust cargo fuzz proptest", "Cargo.toml");
  if (existsSync(join(dir, "go.mod"))) addTag("go", "golang go backend", "go.mod");
  if (existsSync(join(dir, "wrangler.toml")) || existsSync(join(dir, "wrangler.jsonc"))) {
    addTag("cloudflare", "cloudflare workers wrangler durable objects", "wrangler config");
  }
  if (existsSync(join(dir, "supabase", "config.toml"))) {
    addTag("supabase", "supabase postgres sql database migration", "supabase/config.toml");
  }
  if (existsSync(join(dir, "vercel.json"))) {
    addTag("vercel", "vercel deploy nextjs", "vercel.json");
  }
  if (existsSync(join(dir, "Dockerfile")) || existsSync(join(dir, "compose.yaml")) || existsSync(join(dir, "docker-compose.yml"))) {
    addTag("containers", "docker devcontainer container", "Docker config");
  }
  if (existsSync(join(dir, ".github", "workflows"))) {
    try {
      if (readdirSync(join(dir, ".github", "workflows")).some((f) => f.endsWith(".yml") || f.endsWith(".yaml"))) {
        addTag("github-actions", "github actions workflow pr ci", ".github/workflows");
      }
    } catch { /* ignore */ }
  }

  return [...tags.values()];
}

export function recommendPromotions(skills, stack, { maxKeep = 8 } = {}) {
  if (!stack.length) return [];
  const scored = [];

  for (const s of skills) {
    const nameTokens = new Set(tokenize(s.name.replace(/[-_]/g, " ")));
    const descTokens = new Set(tokenize(s.description));
    let score = 0;
    let nameHits = 0;
    let descHits = 0;
    const matchedTags = [];

    for (const item of stack) {
      let tagScore = 0;
      for (const t of item.tokens) {
        if (nameTokens.has(t)) { tagScore += 4; nameHits++; }
        else if (descTokens.has(t)) { tagScore += 1; descHits++; }
      }
      if (tagScore > 0) {
        score += tagScore;
        matchedTags.push(item.tag);
      }
    }

    // Require either a direct skill-name token hit or at least 3 description hits
    // so broad workflow skills do not accidentally promote on weak single-word overlap.
    if (nameHits > 0 || descHits >= 3) {
      scored.push({ skill: s, score, matchedTags });
    }
  }

  return scored
    .sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name))
    .slice(0, maxKeep);
}
