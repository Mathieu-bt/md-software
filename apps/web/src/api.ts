export type SearchHit = { path: string; line: number; text: string };
export type ChatMsg = { role: "user" | "assistant"; content: string };
export type LlmInfo = { provider: "gemini"; defaultModel: string; models: string[]; apiVersion?: string };

async function json<T>(resp: Response): Promise<T> {
  const data = (await resp.json()) as any;
  if (!resp.ok) throw new Error(data?.error || `HTTP ${resp.status}`);
  return data as T;
}

export async function listFiles() {
  return await json<{ files: string[] }>(await fetch("/api/files"));
}

export async function readFile(path: string) {
  const qs = new URLSearchParams({ path });
  return await json<{ path: string; content: string }>(await fetch(`/api/file?${qs.toString()}`));
}

export async function writeFile(path: string, content: string) {
  return await json<{ ok: true }>(
    await fetch("/api/file", {
      method: "PUT",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path, content }),
    }),
  );
}

export async function createFile(path: string, content = "") {
  return await json<{ ok: true }>(
    await fetch("/api/file", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ path, content }),
    }),
  );
}

export async function renameFile(from: string, to: string) {
  return await json<{ ok: true }>(
    await fetch("/api/rename", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ from, to }),
    }),
  );
}

export async function deleteFile(path: string) {
  const qs = new URLSearchParams({ path });
  return await json<{ ok: true }>(await fetch(`/api/file?${qs.toString()}`, { method: "DELETE" }));
}

export async function search(q: string) {
  const qs = new URLSearchParams({ q });
  return await json<{ hits: SearchHit[] }>(await fetch(`/api/search?${qs.toString()}`));
}

export async function llmInfo() {
  return await json<LlmInfo>(await fetch("/api/llm"));
}

export async function chat(messages: ChatMsg[], allowWrites: boolean, model?: string) {
  return await json<{ message: string; usage: any }>(
    await fetch("/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ messages, allowWrites, model }),
    }),
  );
}
