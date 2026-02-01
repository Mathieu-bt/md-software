import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

export type UsageLogEntry = {
  ts: string;
  model: string;
  prompt_tokens?: number;
  completion_tokens?: number;
  total_tokens?: number;
  tool_calls?: number;
  writes?: number;
  error?: string;
};

export function getUsageLogPath() {
  if (process.env.USAGE_LOG_PATH) return process.env.USAGE_LOG_PATH;
  const moduleDir = path.dirname(fileURLToPath(import.meta.url));
  const apiDir = path.resolve(moduleDir, "..");
  return path.resolve(apiDir, "usage.jsonl");
}

export async function appendUsage(entry: UsageLogEntry) {
  const filePath = getUsageLogPath();
  await fs.appendFile(filePath, JSON.stringify(entry) + "\n", "utf8");
}
