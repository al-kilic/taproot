import { existsSync, readFileSync } from "node:fs";
import { dirname } from "node:path";
import { search } from "./bm25.js";

// Zero-dependency stdio MCP server exposing `find_skill` and `read_skill`
// over a built Taproot `index.json`. Supports both newline-delimited JSON-RPC 2.0
// (modern MCP stdio transport) and `Content-Length` framed JSON-RPC.

const PROTOCOL_VERSION = "2024-11-05";

export const MCP_TOOLS = [
  {
    name: "find_skill",
    description: "Search installed Agent Skills indexed by Taproot using BM25 keyword ranking. Returns matching skill IDs, groups, descriptions, and SKILL.md file paths.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Keywords describing the task or domain (e.g. 'stripe webhook signature', 'merge pdf', 'nextjs hydration')." },
        limit: { type: "integer", description: "Maximum results to return (default 5, max 20).", default: 5 },
      },
      required: ["query"],
    },
  },
  {
    name: "read_skill",
    description: "Read the full SKILL.md instructions and base directory for a skill returned by find_skill.",
    inputSchema: {
      type: "object",
      properties: {
        id: { type: "string", description: "Skill id or name from find_skill (e.g. 'pdf', 'stripe-best-practices')." },
      },
      required: ["id"],
    },
  },
];

export function handleMcpRequest(msg, loadIndex, version = "0.1.0") {
  if (!msg || typeof msg !== "object") return null;
  const { id, method, params } = msg;
  const isNotification = id === undefined;

  const ok = (result) => (isNotification ? null : { jsonrpc: "2.0", id, result });
  const err = (code, message) => (isNotification ? null : { jsonrpc: "2.0", id, error: { code, message } });

  if (method === "notifications/initialized" || method === "notifications/cancelled") return null;
  if (method === "ping") return ok({});

  if (method === "initialize") {
    return ok({
      protocolVersion: params?.protocolVersion || PROTOCOL_VERSION,
      capabilities: { tools: {} },
      serverInfo: { name: "taproot-skills", version },
    });
  }

  if (method === "tools/list") {
    return ok({ tools: MCP_TOOLS });
  }

  if (method === "tools/call") {
    let index;
    try {
      index = loadIndex();
    } catch (e) {
      return ok({
        isError: true,
        content: [{ type: "text", text: `Taproot index unavailable: ${e.message}. Run \`taproot index\` or \`taproot hide\` first.` }],
      });
    }

    const toolName = params?.name;
    const args = params?.arguments ?? {};

    if (toolName === "find_skill") {
      const query = String(args.query ?? "").trim();
      if (!query) {
        return ok({ isError: true, content: [{ type: "text", text: "Parameter `query` must be a non-empty string." }] });
      }
      const limit = Math.min(Math.max(Number(args.limit) || 5, 1), 20);
      const hits = search(index.bm25, query, { limit });
      if (!hits.length) {
        return ok({ content: [{ type: "text", text: "No matching skill found. Try broader domain keywords." }] });
      }
      const lines = hits.map((h) => {
        const s = index.skills[h.i];
        return `${s.id} [${s.group}] (score ${h.score.toFixed(2)})\n  path: ${s.path}\n  ${s.description}`;
      });
      return ok({ content: [{ type: "text", text: lines.join("\n\n") }] });
    }

    if (toolName === "read_skill") {
      const target = String(args.id ?? "").trim();
      const skill = index.skills.find((s) => s.id === target || s.name === target);
      if (!skill) {
        return ok({ isError: true, content: [{ type: "text", text: `Skill "${target}" not found in Taproot index.` }] });
      }
      if (!existsSync(skill.path)) {
        return ok({ isError: true, content: [{ type: "text", text: `Skill file missing at ${skill.path}. Re-run \`taproot index\`.` }] });
      }
      const body = readFileSync(skill.path, "utf8");
      return ok({
        content: [{
          type: "text",
          text: `Skill: ${skill.id}\nBase directory: ${dirname(skill.path)}\nPath: ${skill.path}\n\n${body}`,
        }],
      });
    }

    return err(-32602, `Unknown tool: ${toolName}`);
  }

  return err(-32601, `Method not found: ${method}`);
}

export function runMcpServer({ indexFile, version = "0.1.0", input = process.stdin, output = process.stdout } = {}) {
  const loadIndex = () => {
    if (!existsSync(indexFile)) throw new Error(`No index at ${indexFile}`);
    return JSON.parse(readFileSync(indexFile, "utf8"));
  };

  let buf = Buffer.alloc(0);
  let useContentLength = null;

  const send = (payload) => {
    if (!payload) return;
    const json = JSON.stringify(payload);
    if (useContentLength) {
      output.write(`Content-Length: ${Buffer.byteLength(json, "utf8")}\r\n\r\n${json}`);
    } else {
      output.write(json + "\n");
    }
  };

  const dispatch = (raw) => {
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      send({ jsonrpc: "2.0", id: null, error: { code: -32700, message: "Parse error" } });
      return;
    }
    if (Array.isArray(parsed)) {
      const replies = parsed.map((m) => handleMcpRequest(m, loadIndex, version)).filter(Boolean);
      if (replies.length) send(replies);
    } else {
      send(handleMcpRequest(parsed, loadIndex, version));
    }
  };

  input.on("data", (chunk) => {
    buf = Buffer.concat([buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    while (buf.length > 0) {
      if (useContentLength === null) {
        const preview = buf.subarray(0, Math.min(buf.length, 32)).toString("utf8").trimStart();
        if (!preview) return;
        useContentLength = /^content-length:/i.test(preview);
      }

      if (useContentLength) {
        const sepIdx = buf.indexOf("\r\n\r\n");
        const altIdx = sepIdx < 0 ? buf.indexOf("\n\n") : -1;
        const headerEnd = sepIdx >= 0 ? sepIdx : altIdx;
        const sepLen = sepIdx >= 0 ? 4 : 2;
        if (headerEnd < 0) return;
        const header = buf.subarray(0, headerEnd).toString("utf8");
        const m = header.match(/Content-Length:\s*(\d+)/i);
        if (!m) {
          buf = buf.subarray(headerEnd + sepLen);
          continue;
        }
        const bodyLen = Number(m[1]);
        if (buf.length < headerEnd + sepLen + bodyLen) return;
        const raw = buf.subarray(headerEnd + sepLen, headerEnd + sepLen + bodyLen).toString("utf8");
        buf = buf.subarray(headerEnd + sepLen + bodyLen);
        dispatch(raw);
      } else {
        const nl = buf.indexOf("\n");
        if (nl < 0) return;
        const line = buf.subarray(0, nl).toString("utf8").trim();
        buf = buf.subarray(nl + 1);
        if (line) dispatch(line);
      }
    }
  });
}
