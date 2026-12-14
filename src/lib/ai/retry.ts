import { RetryableAIError } from "./types";

export function isRetryable(error: unknown): boolean {
  if (error instanceof RetryableAIError) return true;
  const e = error as { status?: number; code?: string; name?: string };
  if (e?.name === "AbortError") return false;
  if (typeof e?.status === "number") return e.status === 408 || e.status === 409 || e.status === 429 || e.status >= 500;
  return ["ECONNRESET", "ETIMEDOUT", "ECONNREFUSED", "EAI_AGAIN", "UND_ERR_SOCKET"].includes(e?.code || "") || /fetch failed|network|timeout|socket/i.test(String((error as Error)?.message || ""));
}

export async function withRetry<T>(fn: (attempt: number) => Promise<T>, opts: { retries?: number; baseMs?: number; signal?: AbortSignal; onRetry?: (attempt: number, error: unknown, delayMs: number) => void; sleep?: (ms: number) => Promise<void> } = {}): Promise<T> {
  const retries = opts.retries ?? 3;
  const base = opts.baseMs ?? 800;
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  for (let attempt = 0; ; attempt++) {
    try { return await fn(attempt); }
    catch (error) {
      if (opts.signal?.aborted || attempt >= retries || !isRetryable(error)) throw error;
      const delay = base * 2 ** attempt + Math.floor(Math.random() * 250);
      opts.onRetry?.(attempt + 1, error, delay);
      await sleep(delay);
    }
  }
}
