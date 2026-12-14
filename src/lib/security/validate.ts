/** Pure validators used on every trust boundary. */

export class ValidationError extends Error {}

const MAX_PATH = 300;

/** Normalizes a user/agent supplied path into a safe relative path inside the project root. */
export function safeRelativePath(input: string): string {
  if (typeof input !== "string") throw new ValidationError("Недопустимый путь.");
  if (input.length > MAX_PATH || /[\u0000-\u001f\u007f\\]/.test(input)) throw new ValidationError("Недопустимый путь.");
  const parts: string[] = [];
  for (const part of input.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") throw new ValidationError("Недопустимый путь.");
    parts.push(part);
  }
  if (!parts.length) throw new ValidationError("Недопустимый путь.");
  const clean = parts.join("/");
  // .git internals could be used to plant hooks/config that execute on later git operations
  if (parts[0] === ".git") throw new ValidationError("Доступ к .git запрещён.");
  return clean;
}

export function safeDirectory(input: string): string {
  if (input === "." || input === "" || input === "/") return ".";
  return safeRelativePath(input);
}

const BRANCH_RE = /^(?!\/)(?!.*\/\/)(?!.*\.\.)(?!.*@\{)[A-Za-z0-9._/-]{1,200}(?<![/.])$/;
export function validBranch(name: string): boolean {
  return BRANCH_RE.test(name) && !name.endsWith(".lock") && !name.startsWith("-");
}

export function parseGitHubRepoUrl(input: string): { owner: string; repo: string } {
  let url: URL;
  try { url = new URL(input); } catch { throw new ValidationError("Некорректный URL репозитория."); }
  if (url.protocol !== "https:" || url.hostname !== "github.com" || url.username || url.password || url.port) {
    throw new ValidationError("Разрешены только URL https://github.com/owner/repo.");
  }
  const parts = url.pathname.split("/").filter(Boolean);
  if (parts.length < 2) throw new ValidationError("Укажите URL вида https://github.com/owner/repo.");
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/, "");
  if (!/^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/.test(owner) || !/^[A-Za-z0-9._-]{1,100}$/.test(repo) || repo === "." || repo === "..") {
    throw new ValidationError("Некорректное имя владельца или репозитория.");
  }
  return { owner, repo };
}

const ENV_NAME_RE = /^[A-Z_][A-Z0-9_]{0,63}$/;
const RESERVED_ENV = new Set(["PATH", "LD_PRELOAD", "LD_LIBRARY_PATH", "HOME", "SHELL", "IFS", "BASH_ENV", "ENV", "NODE_OPTIONS", "PS4", "PROMPT_COMMAND"]);
export function validEnvName(name: string): boolean {
  return ENV_NAME_RE.test(name) && !RESERVED_ENV.has(name);
}

/** Single-quote a string for POSIX shells. */
export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}

export function validateCommand(command: string): string {
  if (typeof command !== "string" || !command.trim()) throw new ValidationError("Команда пуста.");
  if (command.length > 2000) throw new ValidationError("Команда превышает лимит 2000 символов.");
  if (command.includes("\u0000")) throw new ValidationError("Недопустимые символы в команде.");
  return command;
}

/** Hostname check for the sandbox preview upstream: must be a subdomain of the configured E2B domain. */
export function isAllowedPreviewHost(hostname: string, allowedSuffixes = previewSuffixes()): boolean {
  const host = hostname.toLowerCase();
  return allowedSuffixes.some((suffix) => host.endsWith(`.${suffix}`) && host.length > suffix.length + 1);
}

export function previewSuffixes(): string[] {
  const extra = (process.env.PREVIEW_ALLOWED_SUFFIXES || "").split(",").map((s) => s.trim().toLowerCase()).filter(Boolean);
  return ["e2b.app", "e2b.dev", ...extra];
}

/** Strips things that look like credentials from text before it is logged or returned. */
export function redactSecrets(text: string): string {
  return text
    .replace(/\b(?:sk|cd|e2b|ghp|gho|ghu|ghs|github_pat|xox[abp]|AKIA)[-_][A-Za-z0-9_\-]{12,}/g, "[REDACTED]")
    .replace(/\b[a-f0-9]{40,}\b/gi, "[REDACTED]")
    .replace(/(authorization|api[_-]?key|token|secret|password)(["'\s:=]+)([^\s"',;]{6,})/gi, "$1$2[REDACTED]");
}
