import type { Usage } from "./types";

/**
 * Cost is only computed when prices are configured (USD per 1M tokens); the real price of a
 * third-party gateway is not knowable from code, so unconfigured means "unknown", not zero.
 */
export function estimateCostUsd(usage: Usage, env: Record<string, string | undefined> = process.env): number | null {
  const inP = Number(env.AGENT_PRICE_INPUT_PER_MTOK);
  const outP = Number(env.AGENT_PRICE_OUTPUT_PER_MTOK);
  if (!Number.isFinite(inP) || !Number.isFinite(outP) || (!env.AGENT_PRICE_INPUT_PER_MTOK && !env.AGENT_PRICE_OUTPUT_PER_MTOK)) return null;
  return (usage.inputTokens * inP + usage.outputTokens * outP) / 1_000_000;
}
