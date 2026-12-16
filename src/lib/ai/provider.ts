import { OpenAIProvider } from "./openai-provider";
import { AnthropicProvider } from "./anthropic-provider";
import type { AIProvider } from "./types";

export function getAIProvider(provider?: string): AIProvider {
  const selected = provider || process.env.DEFAULT_AI_PROVIDER || "openai";
  if (selected === "openai" && process.env.OPENAI_API_KEY) return new OpenAIProvider();
  if (selected === "anthropic" && process.env.ANTHROPIC_API_KEY) return new AnthropicProvider();
  throw new Error(`AI provider "${selected}" не настроен. Проверь API-ключ и переменные окружения.`);
}
