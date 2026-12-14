// Self-hosts the Monaco editor assets (no CDN dependency, works under a strict CSP).
import { cpSync, rmSync, existsSync, mkdirSync } from "node:fs";
const from = "node_modules/monaco-editor/min/vs";
if (!existsSync(from)) { console.error("monaco-editor is not installed"); process.exit(1); }
rmSync("public/monaco", { recursive: true, force: true });
mkdirSync("public/monaco", { recursive: true });
cpSync(from, "public/monaco/vs", { recursive: true });
console.log("monaco assets copied to public/monaco/vs");
