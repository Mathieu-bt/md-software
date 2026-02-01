import crypto from "node:crypto";

type LagoEvent = {
  transaction_id: string;
  external_subscription_id: string;
  code: string;
  timestamp: number;
  properties?: Record<string, unknown>;
};

function getRequiredEnv(name: string) {
  const v = process.env[name];
  if (!v) throw new Error(`Missing ${name}`);
  return v;
}

function baseUrl() {
  return (process.env.LAGO_URL || "http://localhost:3000").replace(/\/+$/, "");
}

function bearerKey() {
  return getRequiredEnv("LAGO_API_KEY");
}

function subscriptionId() {
  return getRequiredEnv("LAGO_EXTERNAL_SUBSCRIPTION_ID");
}

function codeTokens() {
  return process.env.LAGO_EVENT_CODE_TOKENS || "llm_tokens";
}

function codeRequests() {
  return process.env.LAGO_EVENT_CODE_REQUESTS || "llm_requests";
}

function codeWrites() {
  return process.env.LAGO_EVENT_CODE_WRITES || "note_writes";
}

async function postEvent(event: LagoEvent) {
  const url = `${baseUrl()}/api/v1/events`;
  const resp = await fetch(url, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${bearerKey()}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ event }),
  });

  if (!resp.ok) {
    const text = await resp.text().catch(() => "");
    throw new Error(`Lago events API error: HTTP ${resp.status} ${resp.statusText} ${text}`.trim());
  }
}

export async function emitLagoUsage(opts: {
  ts: string;
  model: string;
  promptTokens?: number;
  completionTokens?: number;
  totalTokens?: number;
  writes?: number;
}) {
  if (!process.env.LAGO_API_KEY || !process.env.LAGO_EXTERNAL_SUBSCRIPTION_ID) return;

  const external_subscription_id = subscriptionId();
  const timestamp = Math.floor(new Date(opts.ts).getTime() / 1000);
  const baseTx = crypto.randomUUID();

  const events: LagoEvent[] = [
    {
      transaction_id: `${baseTx}:${codeRequests()}`,
      external_subscription_id,
      code: codeRequests(),
      timestamp,
      properties: { model: opts.model },
    },
  ];

  if (typeof opts.totalTokens === "number" && Number.isFinite(opts.totalTokens) && opts.totalTokens > 0) {
    events.push({
      transaction_id: `${baseTx}:${codeTokens()}`,
      external_subscription_id,
      code: codeTokens(),
      timestamp,
      properties: {
        tokens: opts.totalTokens,
        prompt_tokens: opts.promptTokens ?? null,
        completion_tokens: opts.completionTokens ?? null,
        model: opts.model,
      },
    });
  }

  if (typeof opts.writes === "number" && Number.isFinite(opts.writes) && opts.writes > 0) {
    events.push({
      transaction_id: `${baseTx}:${codeWrites()}`,
      external_subscription_id,
      code: codeWrites(),
      timestamp,
      properties: { count: opts.writes, model: opts.model },
    });
  }

  for (const e of events) {
    await postEvent(e);
  }
}

