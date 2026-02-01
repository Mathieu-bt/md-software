import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const MAX_FILE_BYTES = 1_000_000; // 1MB

export type SearchHit = { path: string; line: number; text: string };

export function getDefaultNotesRoot() {
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(moduleDir, "..", "..", "..");
  return path.resolve(repoRoot, "notes");
}

export async function ensureNotesRoot(notesRoot: string) {
  await fs.mkdir(notesRoot, { recursive: true });
}

function assertMdPath(relPath: string) {
  if (!relPath || typeof relPath !== "string") throw new Error("Invalid path");
  if (!relPath.endsWith(".md")) throw new Error("Only .md files are allowed");
  if (relPath.includes("\0")) throw new Error("Invalid path");
}

export function resolveSandboxPath(notesRoot: string, relPath: string) {
  assertMdPath(relPath);

  const absRoot = path.resolve(notesRoot);
  const absPath = path.resolve(absRoot, relPath);
  const prefix = absRoot.endsWith(path.sep) ? absRoot : absRoot + path.sep;
  if (!(absPath + path.sep).startsWith(prefix)) throw new Error("Path escapes notes root");
  return absPath;
}

export async function listMarkdownFiles(notesRoot: string) {
  const absRoot = path.resolve(notesRoot);
  const files: string[] = [];

  async function walk(dir: string) {
    const entries = await fs.readdir(dir, { withFileTypes: true });
    for (const ent of entries) {
      if (ent.name.startsWith(".")) continue;
      const full = path.join(dir, ent.name);
      if (ent.isDirectory()) await walk(full);
      else if (ent.isFile() && ent.name.endsWith(".md")) files.push(path.relative(absRoot, full));
    }
  }

  await walk(absRoot);
  return files.sort((a, b) => a.localeCompare(b));
}

export async function readMarkdownFile(notesRoot: string, relPath: string) {
  const abs = resolveSandboxPath(notesRoot, relPath);
  const stat = await fs.stat(abs);
  if (stat.size > MAX_FILE_BYTES) throw new Error("File too large");
  return await fs.readFile(abs, "utf8");
}

export async function writeMarkdownFile(notesRoot: string, relPath: string, content: string) {
  const abs = resolveSandboxPath(notesRoot, relPath);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  await fs.writeFile(abs, content ?? "", "utf8");
}

export async function createMarkdownFile(notesRoot: string, relPath: string, content = "") {
  const abs = resolveSandboxPath(notesRoot, relPath);
  await fs.mkdir(path.dirname(abs), { recursive: true });
  const handle = await fs.open(abs, "wx");
  await handle.writeFile(content, "utf8");
  await handle.close();
}

export async function renameMarkdownFile(notesRoot: string, from: string, to: string) {
  const absFrom = resolveSandboxPath(notesRoot, from);
  const absTo = resolveSandboxPath(notesRoot, to);
  await fs.mkdir(path.dirname(absTo), { recursive: true });
  await fs.rename(absFrom, absTo);
}

export async function deleteMarkdownFile(notesRoot: string, relPath: string) {
  const abs = resolveSandboxPath(notesRoot, relPath);
  await fs.rm(abs);
}

async function searchWithRipgrep(notesRoot: string, query: string): Promise<SearchHit[]> {
  const { spawn } = await import("node:child_process");

  return await new Promise((resolve, reject) => {
    const hits: SearchHit[] = [];
    let buf = "";
    const rg = spawn(
      "rg",
      ["--with-filename", "--line-number", "--no-heading", "--smart-case", query, notesRoot],
      { stdio: ["ignore", "pipe", "pipe"] },
    );

    let stderr = "";
    rg.stderr.on("data", (b) => (stderr += b.toString("utf8")));
    rg.stdout.on("data", (b) => {
      buf += b.toString("utf8");
      const lines = buf.split("\n");
      buf = lines.pop() ?? "";
      for (const line of lines) {
        // format: path:line:text
        const first = line.indexOf(":");
        const second = first >= 0 ? line.indexOf(":", first + 1) : -1;
        if (first <= 0 || second <= first) continue;
        const filePath = line.slice(0, first);
        const lineNo = Number(line.slice(first + 1, second));
        const text = line.slice(second + 1);
        if (!Number.isFinite(lineNo)) continue;
        if (!filePath.endsWith(".md")) continue;
        hits.push({ path: path.relative(path.resolve(notesRoot), filePath), line: lineNo, text });
      }
    });

    rg.on("error", (err) => reject(err));
    rg.on("close", (code) => {
      if (buf) {
        // best-effort parse final line
        const line = buf;
        const first = line.indexOf(":");
        const second = first >= 0 ? line.indexOf(":", first + 1) : -1;
        if (first > 0 && second > first) {
          const filePath = line.slice(0, first);
          const lineNo = Number(line.slice(first + 1, second));
          const text = line.slice(second + 1);
          if (Number.isFinite(lineNo) && filePath.endsWith(".md")) {
            hits.push({ path: path.relative(path.resolve(notesRoot), filePath), line: lineNo, text });
          }
        }
      }
      if (code === 0 || code === 1) return resolve(hits.slice(0, 200));
      reject(new Error(stderr || `rg exited with code ${code}`));
    });
  });
}

async function searchNaive(notesRoot: string, query: string): Promise<SearchHit[]> {
  const q = query.toLowerCase();
  const files = await listMarkdownFiles(notesRoot);
  const hits: SearchHit[] = [];
  for (const file of files) {
    const content = await readMarkdownFile(notesRoot, file);
    const lines = content.split("\n");
    for (let i = 0; i < lines.length; i++) {
      if (lines[i]?.toLowerCase().includes(q)) {
        hits.push({ path: file, line: i + 1, text: lines[i] ?? "" });
        if (hits.length >= 200) return hits;
      }
    }
  }
  return hits;
}

export async function searchMarkdownFiles(notesRoot: string, query: string) {
  if (!query || typeof query !== "string") return [];
  try {
    return await searchWithRipgrep(notesRoot, query);
  } catch {
    return await searchNaive(notesRoot, query);
  }
}
