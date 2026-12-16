export type ToolCall = { id: string; name: string; arguments: Record<string, unknown> };
export type ToolResult = { id: string; name: string; output: string };

/** Provider-neutral conversation. The agent engine owns it; providers translate it on every call (stateless). */
export type Msg =
  | { role: "user"; content: string }
  | { role: "assistant"; content: string; toolCalls: ToolCall[] }
  | { role: "tool"; results: ToolResult[] };

export type Usage = { inputTokens: number; outputTokens: number };
export type ChatReply = { text: string; toolCalls: ToolCall[]; usage: Usage; model: string };
export type ChatOptions = { system: string; messages: Msg[]; signal?: AbortSignal; onTextDelta?: (delta: string) => void; /** Force the model to call a tool every turn (tasks end via finish_task). */ requireTool?: boolean };

export interface AIProvider {
  readonly name: string;
  chat(options: ChatOptions): Promise<ChatReply>;
}

/** Errors the engine may retry (rate limit, overload, network). */
export class RetryableAIError extends Error {}

// Legacy shape kept for chat history loading.
export type ChatTurn = { role: "user" | "assistant"; content: string };
