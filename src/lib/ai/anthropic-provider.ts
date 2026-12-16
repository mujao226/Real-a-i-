import Anthropic from "@anthropic-ai/sdk";
import type { AIProvider, ChatOptions, ChatReply, Msg } from "./types";
import { anthropicTools } from "./tools";

let client: Anthropic | null = null;
function getClient() {
  client ??= new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, baseURL: process.env.ANTHROPIC_BASE_URL || undefined, maxRetries: 0, timeout: 120_000 });
  return client;
}

export function toAnthropicMessages(messages: Msg[]): Array<{ role: "user" | "assistant"; content: unknown }> {
  return messages.map((m) => {
    if (m.role === "user") return { role: "user" as const, content: m.content };
    if (m.role === "assistant") {
      const blocks: unknown[] = [];
      if (m.content) blocks.push({ type: "text", text: m.content });
      for (const c of m.toolCalls) blocks.push({ type: "tool_use", id: c.id, name: c.name, input: c.arguments });
      return { role: "assistant" as const, content: blocks };
    }
    return { role: "user" as const, content: m.results.map((r) => ({ type: "tool_result", tool_use_id: r.id, content: r.output })) };
  });
}

export class AnthropicProvider implements AIProvider {
  readonly name = "anthropic";
  async chat({ system, messages, signal, onTextDelta, requireTool }: ChatOptions): Promise<ChatReply> {
    const model = process.env.ANTHROPIC_MODEL || "claude-opus-5-5";
    const params = { model, max_tokens: 8192, system, messages: toAnthropicMessages(messages) as never, tools: anthropicTools() as never, ...(requireTool ? { tool_choice: { type: "any" as const } } : {}) };
    let response: Anthropic.Message;
    if (onTextDelta && process.env.AGENT_STREAM !== "false") {
      const stream = getClient().messages.stream(params, { signal });
      stream.on("text", (delta) => onTextDelta(delta));
      response = await stream.finalMessage();
    } else {
      response = await getClient().messages.create(params, { signal });
    }
    const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("\n");
    const toolCalls = response.content.filter((b) => b.type === "tool_use").map((b) => ({ id: b.id, name: b.name, arguments: (b.input ?? {}) as Record<string, unknown> }));
    return { text, toolCalls, model, usage: { inputTokens: response.usage?.input_tokens ?? 0, outputTokens: response.usage?.output_tokens ?? 0 } };
  }
}
