export type Diagnostic = { file?: string; line?: number; column?: number; code?: string; message: string };

const PATTERNS: Array<{ re: RegExp; map: (m: RegExpMatchArray) => Diagnostic }> = [
  // TypeScript: src/a.ts(12,5): error TS2322: msg   |   src/a.ts:12:5 - error TS2322: msg
  { re: /^(.+?)\((\d+),(\d+)\):\s*error\s+(TS\d+):\s*(.+)$/, map: (m) => ({ file: m[1], line: +m[2], column: +m[3], code: m[4], message: m[5] }) },
  { re: /^(.+?):(\d+):(\d+)\s+-\s+error\s+(TS\d+):\s*(.+)$/, map: (m) => ({ file: m[1], line: +m[2], column: +m[3], code: m[4], message: m[5] }) },
  // ESLint / generic compilers: file:line:col: error: msg  |  file:line:col  error  msg
  { re: /^(.+?\.[A-Za-z]{1,5}):(\d+):(\d+):?\s+(?:error|Error)\b:?\s*(.+)$/, map: (m) => ({ file: m[1], line: +m[2], column: +m[3], message: m[4] }) },
  // Python: File "x.py", line 3
  { re: /^\s*File "(.+?)", line (\d+)/, map: (m) => ({ file: m[1], line: +m[2], message: "Python traceback" }) },
  // Node resolution / bundlers
  { re: /^(?:Error: )?(Cannot find module '.+?')/, map: (m) => ({ message: m[1] }) },
  { re: /^.*(Module not found: .+)$/, map: (m) => ({ message: m[1] }) },
  { re: /^(npm ERR! .+|npm error .+)$/, map: (m) => ({ message: m[1] }) },
  { re: /^(SyntaxError: .+|ReferenceError: .+|TypeError: .+)$/, map: (m) => ({ message: m[1] }) },
  { re: /^\s*(?:FAIL|✗|×)\s+(.+)$/, map: (m) => ({ message: `Тест не прошёл: ${m[1]}` }) }
];

const ANSI = /\u001b\[[0-9;]*m/g;

/** Extracts structured build/test/runtime errors from raw command output. */
export function extractDiagnostics(output: string, max = 20): Diagnostic[] {
  const found: Diagnostic[] = [];
  const seen = new Set<string>();
  let pending: { file: string; line: number } | null = null; // Node prints "path:line" before the code frame and the error
  for (const raw of output.replace(ANSI, "").split("\n")) {
    const line = raw.trim();
    if (!line || line.length > 600) continue;
    const loc = line.match(/^(\/?[\w./@-]+\.[A-Za-z]{1,5}):(\d+)$/);
    if (loc) { pending = { file: loc[1], line: +loc[2] }; continue; }
    for (const { re, map } of PATTERNS) {
      const m = line.match(re);
      if (!m) continue;
      const d = map(m);
      if (!d.file && pending && /^\w*Error:/.test(d.message)) { d.file = pending.file; d.line = pending.line; pending = null; }
      if (d.file) d.file = d.file.replace(/^\/home\/user\/project\//, "").replace(/^\.\//, "");
      const key = `${d.file}|${d.line}|${d.message}`;
      if (!seen.has(key)) { seen.add(key); found.push(d); }
      break;
    }
    if (found.length >= max) break;
  }
  return found;
}

/** Keeps the head and tail of long output; errors are usually at the end. */
export function truncateOutput(text: string, max: number): string {
  if (text.length <= max) return text;
  const head = Math.floor(max * 0.35);
  const tail = max - head;
  return `${text.slice(0, head)}\n…[пропущено ${text.length - max} символов]…\n${text.slice(-tail)}`;
}
