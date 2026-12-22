#!/usr/bin/env node
/** Bundle TS unit tests with esbuild (existing devDep) and run node --test. */
import { build } from "esbuild";
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, ".test-dist");
fs.rmSync(outDir, { recursive: true, force: true });

const entries = fs.readdirSync(path.join(root, "test"))
  .filter((f) => f.endsWith(".test.ts"))
  .map((f) => path.join(root, "test", f));

await build({
  entryPoints: entries,
  bundle: true,
  platform: "node",
  format: "esm",
  outdir: outDir,
  outExtension: { ".js": ".mjs" },
  logLevel: "warning",
  external: ["pg", "nodemailer", "express", "express-session", "connect-pg-simple", "multer", "cors", "pino", "pino-http"],
});

const files = fs.readdirSync(outDir).filter((f) => f.endsWith(".mjs")).map((f) => path.join(outDir, f));
const result = spawnSync(process.execPath, ["--test", ...files], {
  stdio: "inherit",
  env: { ...process.env, NODE_ENV: "test", SESSION_SECRET: "test-secret-for-unit-tests-only-0123456789", RATE_LIMIT_ENABLED: "true" },
});
process.exit(result.status ?? 1);
