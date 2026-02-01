import dotenv from "dotenv";
import cors from "cors";
import express from "express";
import path from "node:path";
import { fileURLToPath } from "node:url";
import {
  createMarkdownFile,
  deleteMarkdownFile,
  ensureNotesRoot,
  getDefaultNotesRoot,
  listMarkdownFiles,
  readMarkdownFile,
  renameMarkdownFile,
  searchMarkdownFiles,
  writeMarkdownFile,
} from "./fs_sandbox.js";
import {
  GEMINI_MODELS,
  getGeminiApiVersion,
  getGeminiBaseUrl,
  getGeminiModelName,
  isAllowedGeminiModel,
} from "./llm.js";
import { appendUsage } from "./usage.js";
import { runGeminiWithTools } from "./gemini.js";
import { emitLagoUsage } from "./lago.js";

// Load repo-root .env regardless of where the server is started from.
const moduleDir = path.dirname(fileURLToPath(import.meta.url));
const apiDir = path.resolve(moduleDir, "..");
const repoRoot = path.resolve(apiDir, "..", "..");
const repoEnvPath = path.resolve(repoRoot, ".env");
dotenv.config({ path: repoEnvPath });
// Allow apps/api/.env to override repo-root if present.
dotenv.config({ path: path.resolve(apiDir, ".env"), override: true });

const app = express();
app.use(cors());
app.use(express.json({ limit: "2mb" }));

const port = Number(process.env.PORT || 8787);
const notesRoot = process.env.NOTES_ROOT ? path.resolve(process.env.NOTES_ROOT) : getDefaultNotesRoot();

await ensureNotesRoot(notesRoot);

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/files", async (_req, res) => {
  try {
    const files = await listMarkdownFiles(notesRoot);
    res.json({ files });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get("/api/file", async (req, res) => {
  try {
    const relPath = String(req.query.path || "");
    const content = await readMarkdownFile(notesRoot, relPath);
    res.json({ path: relPath, content });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.put("/api/file", async (req, res) => {
  try {
    const { path: relPath, content } = req.body as { path: string; content: string };
    await writeMarkdownFile(notesRoot, relPath, content);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post("/api/file", async (req, res) => {
  try {
    const { path: relPath, content } = req.body as { path: string; content?: string };
    await createMarkdownFile(notesRoot, relPath, content ?? "");
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.post("/api/rename", async (req, res) => {
  try {
    const { from, to } = req.body as { from: string; to: string };
    await renameMarkdownFile(notesRoot, from, to);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.delete("/api/file", async (req, res) => {
  try {
    const relPath = String(req.query.path || "");
    await deleteMarkdownFile(notesRoot, relPath);
    res.json({ ok: true });
  } catch (err) {
    res.status(400).json({ error: (err as Error).message });
  }
});

app.get("/api/search", async (req, res) => {
  try {
    const q = String(req.query.q || "");
    const hits = await searchMarkdownFiles(notesRoot, q);
    res.json({ hits });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

app.get("/api/llm", (_req, res) => {
  return res.json({
    provider: "gemini",
    defaultModel: getGeminiModelName(),
    models: GEMINI_MODELS,
    apiVersion: getGeminiApiVersion(),
  });
});

app.post("/api/chat", async (req, res) => {
  const startedAt = new Date().toISOString();
  let model = getGeminiModelName();
  let toolCalls = 0;
  let writes = 0;

  try {
    const { messages, allowWrites } = req.body as {
      messages: Array<{ role: "user" | "assistant"; content: string }>;
      allowWrites?: boolean;
    };
    const requestedModel = (req.body as any)?.model ? String((req.body as any).model) : "";
    if (requestedModel) model = requestedModel;

    const systemInstruction = [
      "You are an assistant for a local Markdown notes app.",
      "Be brief and practical.",
      "You can read/search notes using tools.",
      "Only write/change files if the user explicitly asks AND allow_writes is true.",
      "Never write outside the notes root; only .md files.",
      `allow_writes: ${allowWrites ? "true" : "false"}`,
    ].join("\n");

    const toolDefs = [
      { name: "list_files", description: "List all markdown files.", parameters: { type: "object", properties: {} } },
      {
        name: "search_files",
        description: "Search across all markdown files for a query string.",
        parameters: { type: "object", properties: { query: { type: "string" } }, required: ["query"] },
      },
      {
        name: "read_file",
        description: "Read a markdown file by relative path.",
        parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] },
      },
      {
        name: "write_file",
        description: "Overwrite a markdown file (requires allow_writes).",
        parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] },
      },
      {
        name: "append_file",
        description: "Append content to a markdown file (requires allow_writes).",
        parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] },
      },
      {
        name: "create_file",
        description: "Create a markdown file, overwriting if it already exists (requires allow_writes).",
        parameters: { type: "object", properties: { path: { type: "string" }, content: { type: "string" } }, required: ["path", "content"] },
      },
      {
        name: "rename_file",
        description: "Rename a markdown file (requires allow_writes).",
        parameters: { type: "object", properties: { from: { type: "string" }, to: { type: "string" } }, required: ["from", "to"] },
      },
      { name: "delete_file", description: "Delete a markdown file (requires allow_writes).", parameters: { type: "object", properties: { path: { type: "string" } }, required: ["path"] } },
    ];

    function denyWritesIfNeeded() {
      if (allowWrites) return;
      throw new Error("Writes are disabled. Enable 'Allow AI writes' in the UI to permit file changes.");
    }

    async function runTool(name: string, args: any) {
      toolCalls++;
      switch (name) {
        case "list_files":
          return { files: await listMarkdownFiles(notesRoot) };
        case "search_files":
          return { hits: await searchMarkdownFiles(notesRoot, String(args?.query || "")) };
        case "read_file":
          return { content: await readMarkdownFile(notesRoot, String(args?.path || "")) };
        case "write_file":
          denyWritesIfNeeded();
          writes++;
          await writeMarkdownFile(notesRoot, String(args?.path || ""), String(args?.content || ""));
          return { ok: true };
        case "append_file": {
          denyWritesIfNeeded();
          writes++;
          const p = String(args?.path || "");
          const prev = await readMarkdownFile(notesRoot, p);
          await writeMarkdownFile(notesRoot, p, prev + String(args?.content || ""));
          return { ok: true };
        }
        case "create_file":
          denyWritesIfNeeded();
          writes++;
          try {
            await createMarkdownFile(notesRoot, String(args?.path || ""), String(args?.content || ""));
            return { ok: true, created: true };
          } catch (err) {
            const e = err as any;
            if (e?.code === "EEXIST") {
              await writeMarkdownFile(notesRoot, String(args?.path || ""), String(args?.content || ""));
              return { ok: true, created: false, overwritten: true };
            }
            throw err;
          }
        case "rename_file":
          denyWritesIfNeeded();
          writes++;
          await renameMarkdownFile(notesRoot, String(args?.from || ""), String(args?.to || ""));
          return { ok: true };
        case "delete_file":
          denyWritesIfNeeded();
          writes++;
          await deleteMarkdownFile(notesRoot, String(args?.path || ""));
          return { ok: true };
        default:
          throw new Error(`Unknown tool: ${name}`);
      }
    }

    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
      throw new Error(
        `Missing GEMINI_API_KEY. Add it to ${repoEnvPath} (or export it in your shell) and restart \`npm run dev\`.`,
      );
    }
    if (!isAllowedGeminiModel(model)) {
      throw new Error(`Unsupported Gemini model: ${model}. Choose one of: ${GEMINI_MODELS.join(", ")}`);
    }

    const r = await runGeminiWithTools({
      apiKey,
      model,
      apiVersion: getGeminiApiVersion(),
      baseUrl: getGeminiBaseUrl(),
      systemInstruction,
      messages,
      tools: toolDefs,
      runTool,
    });

    const usageEntry = {
      ts: startedAt,
      model,
      prompt_tokens: r.usage?.promptTokenCount,
      completion_tokens: r.usage?.candidatesTokenCount,
      total_tokens: r.usage?.totalTokenCount,
      tool_calls: toolCalls,
      writes,
    };
    await appendUsage(usageEntry);
    try {
      await emitLagoUsage({
        ts: startedAt,
        model,
        promptTokens: usageEntry.prompt_tokens,
        completionTokens: usageEntry.completion_tokens,
        totalTokens: usageEntry.total_tokens,
        writes,
      });
    } catch (e) {
      // Never break the app on metering errors; usage.jsonl remains the source of truth.
      // eslint-disable-next-line no-console
      console.warn("[lago] failed to emit usage:", (e as Error).message);
    }

    return res.json({ message: r.text, usage: r.usage ?? null });
  } catch (err) {
    await appendUsage({ ts: startedAt, model, tool_calls: toolCalls, writes, error: (err as Error).message });
    res.status(400).json({ error: (err as Error).message });
  }
});

app.listen(port, () => {
  // eslint-disable-next-line no-console
  console.log(
    `[api] http://localhost:${port} notesRoot=${notesRoot} provider=gemini gemini_key=${Boolean(process.env.GEMINI_API_KEY)}`,
  );
});
