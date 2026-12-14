import next from "eslint-config-next";

const config = [
  ...next,
  { ignores: [".next/**", "node_modules/**", "next-env.d.ts", "AGENTS.md", "public/**", "scripts/**"] }
];
export default config;
