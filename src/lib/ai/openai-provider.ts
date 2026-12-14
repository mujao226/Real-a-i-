import OpenAI from "openai";
import type { AIProvider, ChatOptions, ChatReply, Msg, ToolCall } from "./types";
import { openAITools } from "./tools";

type Item = Record<string, unknown>;
type OutputItem = { type: string; call_id?: string; name?: string; arguments?: string } & Record<string, unknown>;
type ResponseLike = { output?: OutputItem[]; output_text?: string; usage?: { input_tokens?: number; output_tokens?: number } };

let client: OpenAI | null = null;
function getClient() {
  client ??= new OpenAI({ apiKey: process.env.OPENAI_API_KEY, baseURL: process.env.OPENAI_BASE_URL || undefined, maxRetries: 0, timeout: 120_000 });
  return client;
}

export function toResponsesInput(messages: Msg[]): Item[] {
  const input: Item[] = [];
  for (const m of messages) {
    if (m.role === "user") input.push({ role: "user", content: m.content });
    else if (m.role === "assistant") {
      if (m.content) input.push({ role: "assistant", content: m.content });
      for (const c of m.toolCalls) input.push({ type: "function_call", call_id: c.id, name: c.name, arguments: JSON.stringify(c.arguments) });
    } else for (const r of m.results) input.push({ type: "function_call_output", call_id: r.id, output: r.output });
  }
  return input;
}

function parse(response: ResponseLike): { text: string; toolCalls: ToolCall[] } {
  const output = response.output ?? [];
  const toolCalls = output.filter((i) => i.type === "function_call").map((i) => ({ id: String(i.call_id), name: String(i.name), arguments: safeParse(i.arguments) }));
  const text = response.output_text || output.filter((i) => i.type === "message").flatMap((i) => (i.content as Array<{ type: string; text?: string }> | undefined) ?? []).filter((c) => c.type === "output_text").map((c) => c.text || "").join("");
  return { text, toolCalls };
}

function safeParse(text?: string): Record<string, unknown> {
  try { const v = JSON.parse(text || "{}"); return v && typeof v === "object" ? v as Record<string, unknown> : {}; } catch { return {}; }
}

export class OpenAIProvider implements AIProvider {
  readonly name = "openai";
  async chat({ system, messages, signal, onTextDelta, requireTool }: ChatOptions): Promise<ChatReply> {
    const model = process.env.OPENAI_MODEL || "gpt-6.2-astra";
    const params = { model, instructions: system, input: toResponsesInput(messages) as never, tools: openAITools() as never, store: false, ...(requireTool ? { tool_choice: "required" as const } : {}) };
    let response: ResponseLike;
    if (onTextDelta && process.env.AGENT_STREAM !== "false") {
      const stream = await getClient().responses.create({ ...params, stream: true }, { signal });
      let final: ResponseLike | null = null;
      let streamed = "";
      for await (const event of stream as AsyncIterable<{ type: string; delta?: string; response?: ResponseLike }>) {
        if (event.type === "response.output_text.delta" && event.delta) { streamed += event.delta; onTextDelta(event.delta); }
        else if (event.type === "response.completed" && event.response) final = event.response;
      }
      response = final ?? { output: [], output_text: streamed };
      if (!response.output_text && streamed) response.output_text = streamed;
    } else {
      response = (await getClient().responses.create(params, { signal })) as unknown as ResponseLike;
    }
    const { text, toolCalls } = parse(response);
    return { text, toolCalls, model, usage: { inputTokens: response.usage?.input_tokens ?? 0, outputTokens: response.usage?.output_tokens ?? 0 } };
  }
}
