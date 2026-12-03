import { readFile } from "node:fs/promises";

import { securityHeaderProblems } from "../src/lib/security-headers.ts";

const config = JSON.parse(
  await readFile(new URL("../dist/staticwebapp.config.json", import.meta.url), "utf8"),
);

process.stdout.write(`${config.globalHeaders?.["Content-Security-Policy"] ?? "(sin CSP)"}\n`);

const problems = securityHeaderProblems(config, {
  apiUrl: process.env.VITE_API_URL,
  supabaseUrl: process.env.VITE_SUPABASE_URL,
});

for (const problem of problems) process.stderr.write(`::error::${problem}\n`);
process.exit(problems.length > 0 ? 1 : 0);
