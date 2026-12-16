export type AgentLimits = {
  maxRounds: number; maxToolCalls: number; maxDurationMs: number; maxTotalTokens: number;
  maxCostUsd: number | null; maxFixAttempts: number; maxVerifyLoops: number; maxToolOutputChars: number; maxContextChars: number;
};

const hard = (env: Record<string, string | undefined>): AgentLimits => ({
  maxRounds: num(env.AGENT_MAX_ROUNDS, 40),
  maxToolCalls: num(env.AGENT_MAX_TOOL_CALLS, 200),
  maxDurationMs: num(env.AGENT_MAX_DURATION_MS, 15 * 60_000),
  maxTotalTokens: num(env.AGENT_MAX_TOTAL_TOKENS, 1_500_000),
  maxCostUsd: env.AGENT_MAX_COST_USD ? Number(env.AGENT_MAX_COST_USD) : null,
  maxFixAttempts: num(env.AGENT_MAX_FIX_ATTEMPTS, 5),
  maxVerifyLoops: num(env.AGENT_MAX_VERIFY_LOOPS, 3),
  maxToolOutputChars: 12_000,
  maxContextChars: num(env.AGENT_MAX_CONTEXT_CHARS, 400_000)
});

function num(v: string | undefined, d: number) { const n = Number(v); return Number.isFinite(n) && n > 0 ? n : d; }

/** User-requested limits can only be tightened, never raised above the server maximum. */
export function resolveLimits(requested: Partial<AgentLimits> = {}, env: Record<string, string | undefined> = process.env): AgentLimits {
  const max = hard(env);
  const out = { ...max };
  for (const key of ["maxRounds", "maxToolCalls", "maxDurationMs", "maxTotalTokens", "maxFixAttempts", "maxVerifyLoops"] as const) {
    const v = requested[key];
    if (typeof v === "number" && v > 0) out[key] = Math.min(v, max[key]);
  }
  if (typeof requested.maxCostUsd === "number" && requested.maxCostUsd > 0) out.maxCostUsd = max.maxCostUsd === null ? requested.maxCostUsd : Math.min(requested.maxCostUsd, max.maxCostUsd);
  return out;
}
