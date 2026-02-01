import {
  FunctionCallingMode,
  GoogleGenerativeAI,
  type Content,
  type FunctionDeclaration,
  type Tool,
  type UsageMetadata,
} from "@google/generative-ai";

export type GeminiTool = {
  name: string;
  description: string;
  parameters: any;
};

export type GeminiRunResult = {
  text: string;
  usage?: UsageMetadata;
};

function toContents(messages: Array<{ role: "user" | "assistant"; content: string }>): Content[] {
  return messages.map((m) => ({
    role: m.role === "assistant" ? "model" : "user",
    parts: [{ text: m.content ?? "" }],
  }));
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => JSON.stringify(k) + ":" + stableStringify(obj[k])).join(",")}}`;
}

export async function runGeminiWithTools(opts: {
  apiKey: string;
  model: string;
  apiVersion?: string;
  baseUrl?: string;
  systemInstruction: string;
  messages: Array<{ role: "user" | "assistant"; content: string }>;
  tools: GeminiTool[];
  runTool: (name: string, args: any) => Promise<any>;
  maxTurns?: number;
}): Promise<GeminiRunResult> {
  const genAI = new GoogleGenerativeAI(opts.apiKey);
  const model = genAI.getGenerativeModel(
    { model: opts.model },
    { apiVersion: opts.apiVersion, baseUrl: opts.baseUrl },
  );

  const functionDeclarations: FunctionDeclaration[] = opts.tools.map((t) => ({
    name: t.name,
    description: t.description,
    parameters: t.parameters,
  }));

  const tools: Tool[] = [{ functionDeclarations }];
  const contents: Content[] = toContents(opts.messages);

  let lastUsage: UsageMetadata | undefined;
  const maxTurns = opts.maxTurns ?? 8;
  const allowedFunctionNames = opts.tools.map((t) => t.name);

  let forceNoTools = false;
  let totalToolCalls = 0;
  const callCounts = new Map<string, number>();
  const recentCalls: string[] = [];

  for (let turn = 0; turn < maxTurns; turn++) {
    const resp = await model.generateContent({
      systemInstruction: opts.systemInstruction,
      contents,
      tools,
      toolConfig: {
        functionCallingConfig: {
          mode: forceNoTools ? FunctionCallingMode.NONE : FunctionCallingMode.AUTO,
          allowedFunctionNames,
        },
      },
    });

    const enhanced = resp.response;
    lastUsage = enhanced.usageMetadata;
    const candidateContent = enhanced.candidates?.[0]?.content;
    if (candidateContent) contents.push(candidateContent);

    const calls = enhanced.functionCalls() ?? [];
    if (!calls.length) {
      return { text: enhanced.text(), usage: lastUsage };
    }

    // If the model is stuck calling tools, we force it to produce a final answer next turn.
    let shouldForceNoToolsNext: boolean = forceNoTools;

    for (const call of calls) {
      totalToolCalls++;
      const sig = `${call.name}:${stableStringify(call.args)}`;
      recentCalls.push(sig);
      if (recentCalls.length > 10) recentCalls.shift();
      callCounts.set(sig, (callCounts.get(sig) ?? 0) + 1);
      if ((callCounts.get(sig) ?? 0) >= 2) shouldForceNoToolsNext = true;
      if (totalToolCalls >= 20) shouldForceNoToolsNext = true;

      const result = await opts.runTool(call.name, call.args);
      contents.push({
        role: "function",
        parts: [
          {
            functionResponse: {
              name: call.name,
              response: result ?? {},
            },
          },
        ],
      });
    }

    contents.push({
      role: "user",
      parts: [
        {
          text: [
            "Tool results are provided above.",
            "Now respond to the user with a final answer.",
            "Do not call any more functions unless the user asks for another action.",
          ].join(" "),
        },
      ],
    });

    forceNoTools = shouldForceNoToolsNext;
  }

  // Final attempt: disable function calling and ask for a direct response.
  const finalResp = await model.generateContent({
    systemInstruction: opts.systemInstruction,
    contents: [
      ...contents,
      { role: "user", parts: [{ text: "Reply now with the best possible final answer. Do not call any functions." }] },
    ],
    tools,
    toolConfig: { functionCallingConfig: { mode: FunctionCallingMode.NONE, allowedFunctionNames } },
  });

  const finalEnhanced = finalResp.response;
  lastUsage = finalEnhanced.usageMetadata ?? lastUsage;
  return { text: finalEnhanced.text(), usage: lastUsage };
}
