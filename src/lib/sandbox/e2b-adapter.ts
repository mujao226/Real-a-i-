import { Sandbox } from "e2b";
import type { SandboxAdapter, CommandResult } from "./types";
import { safeDirectory, safeRelativePath, validateCommand } from "@/lib/security/validate";

const ROOT = "/home/user/project";
const MAX_OUTPUT = 100_000;
const MAX_FILE_BYTES = 500_000;
const MAX_LIST_ENTRIES = 5000;

/** Private, link-local and metadata ranges are never reachable from user code (SSRF to internal services). */
export const SANDBOX_DENY_OUT = ["10.0.0.0/8", "172.16.0.0/12", "192.168.0.0/16", "169.254.0.0/16", "100.64.0.0/10", "127.0.0.0/8"];

export function sandboxLimits() {
  return {
    ttlSeconds: Math.min(Number(process.env.SANDBOX_TTL_SECONDS || 3600), 6 * 3600),
    // Per-sandbox CPU/RAM needs "resizable templates" on the E2B team plan; otherwise they are fixed by the template.
    cpuCount: process.env.SANDBOX_CPU_COUNT ? Math.min(Math.max(Number(process.env.SANDBOX_CPU_COUNT), 1), 8) : undefined,
    memoryMB: process.env.SANDBOX_MEMORY_MB ? Math.min(Math.max(Number(process.env.SANDBOX_MEMORY_MB), 512), 8192) : undefined,
    commandTimeoutMs: Math.min(Number(process.env.SANDBOX_COMMAND_TIMEOUT_MS || 90_000), 600_000),
    internet: process.env.SANDBOX_ALLOW_INTERNET !== "false"
  };
}

function clip(text: string) {
  return text.length > MAX_OUTPUT ? `${text.slice(0, MAX_OUTPUT)}\n…[вывод обрезан]` : text;
}

export class E2BSandboxAdapter implements SandboxAdapter {
  id: string;
  trafficToken?: string;
  private constructor(private sandbox: Sandbox, private envs: Record<string, string> = {}) {
    this.id = sandbox.sandboxId;
    this.trafficToken = sandbox.trafficAccessToken;
  }

  static async create() {
    const limits = sandboxLimits();
    const opts: Record<string, unknown> = {
      timeoutMs: limits.ttlSeconds * 1000,
      ...(limits.cpuCount ? { cpuCount: limits.cpuCount } : {}),
      ...(limits.memoryMB ? { memoryMB: limits.memoryMB } : {}),
      secure: true,
      allowInternetAccess: limits.internet,
      network: { denyOut: SANDBOX_DENY_OUT }
    };
    if (process.env.E2B_TEMPLATE_ID) opts.template = process.env.E2B_TEMPLATE_ID;
    const sandbox = await Sandbox.create(opts as never);
    const adapter = new E2BSandboxAdapter(sandbox);
    await sandbox.files.makeDir(ROOT);
    return adapter;
  }

  static async connect(id: string, envs: Record<string, string> = {}) {
    const sandbox = await Sandbox.connect(id);
    return new E2BSandboxAdapter(sandbox, envs);
  }

  private fullPath(path: string) {
    return `${ROOT}/${safeRelativePath(path)}`;
  }

  async writeFile(path: string, content: string) {
    if (Buffer.byteLength(content) > MAX_FILE_BYTES) throw new Error("Файл слишком большой (лимит 500 KB).");
    await this.sandbox.files.write(this.fullPath(path), content);
  }

  async readFile(path: string) {
    return await this.sandbox.files.read(this.fullPath(path));
  }

  async deleteFile(path: string) {
    await this.sandbox.files.remove(this.fullPath(path));
  }

  async listFiles(path = ".") {
    const dir = safeDirectory(path);
    const start = dir === "." ? ROOT : `${ROOT}/${dir}`;
    const output: string[] = [];
    const skip = new Set(["node_modules", ".git", ".next"]);

    const walk = async (directory: string, relative: string): Promise<void> => {
      if (output.length >= MAX_LIST_ENTRIES) return;
      const entries = await this.sandbox.files.list(directory);
      for (const entry of entries as Array<{ name?: string; path?: string; type?: string; isDir?: boolean } | string>) {
        const name = typeof entry === "string" ? entry : entry.name || entry.path?.split("/").pop() || "";
        if (!name || name === "." || name === ".." || skip.has(name)) continue;
        const isDirectory = typeof entry !== "string" && (entry.type === "dir" || entry.isDir === true);
        if (isDirectory) await walk(`${directory}/${name}`, `${relative}${name}/`);
        else output.push(`${relative}${name}`);
        if (output.length >= MAX_LIST_ENTRIES) return;
      }
    };

    await walk(start, dir === "." ? "" : `${dir}/`);
    return output;
  }

  async run(command: string, timeoutMs = sandboxLimits().commandTimeoutMs): Promise<CommandResult> {
    validateCommand(command);
    const timeout = Math.min(timeoutMs, sandboxLimits().commandTimeoutMs);
    try {
      const result = await this.sandbox.commands.run(command, { cwd: ROOT, timeoutMs: timeout, envs: this.envs });
      return { stdout: clip(result.stdout || ""), stderr: clip(result.stderr || ""), exitCode: result.exitCode ?? 0 };
    } catch (error) {
      // E2B throws CommandExitError on non-zero exit; surface it as a normal result so the agent can read the output.
      const e = error as { stdout?: string; stderr?: string; exitCode?: number; message?: string };
      if (typeof e.exitCode === "number") return { stdout: clip(e.stdout || ""), stderr: clip(e.stderr || e.message || ""), exitCode: e.exitCode };
      throw error;
    }
  }

  async startBackground(command: string) {
    validateCommand(command);
    await this.sandbox.commands.run(command, { cwd: ROOT, background: true, envs: this.envs });
  }

  getPreviewUrl(port: number) {
    return `https://${this.sandbox.getHost(port)}`;
  }

  async kill() {
    await this.sandbox.kill();
  }
}
