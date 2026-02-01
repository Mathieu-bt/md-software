import { GoogleGenerativeAI, type Content, type FunctionDeclaration, type Tool, type UsageMetadata } from "@google/generative-ai";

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

  for (let turn = 0; turn < maxTurns; turn++) {
    const resp = await model.generateContent({
      systemInstruction: opts.systemInstruction,
      contents,
      tools,
    });

    const enhanced = resp.response;
    lastUsage = enhanced.usageMetadata;
    const candidateContent = enhanced.candidates?.[0]?.content;
    if (candidateContent) contents.push(candidateContent);

    const calls = enhanced.functionCalls() ?? [];
    if (!calls.length) {
      return { text: enhanced.text(), usage: lastUsage };
    }

    for (const call of calls) {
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
  }

  throw new Error("Tool loop exceeded limit");
}
