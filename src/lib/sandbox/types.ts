export type CommandResult = { stdout: string; stderr: string; exitCode: number | null };
export interface SandboxAdapter {
  id: string;
  writeFile(path: string, content: string): Promise<void>;
  readFile(path: string): Promise<string>;
  deleteFile(path: string): Promise<void>;
  listFiles(path: string): Promise<string[]>;
  run(command: string, timeoutMs?: number): Promise<CommandResult>;
  startBackground(command: string): Promise<void>;
  getPreviewUrl(port: number): string;
  kill(): Promise<void>;
  trafficToken?: string;
}
