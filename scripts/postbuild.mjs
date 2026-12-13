// Post-build: lock the CSP to the exact inline scripts the SPA shell emits and
// enforce the initial-JS budget.
//
// React Router's SPA mode inlines a small bootstrap script whose bytes change
// with every build, so a static 'unsafe-inline' policy would be the only
// alternative. Hashing keeps script-src strict.

import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { gzipSync } from "node:zlib";

const OUT = "build/client";
const BUDGET_BYTES = 160 * 1024;

const html = await readFile(`${OUT}/index.html`, "utf8");

const inlineScripts = [
  ...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g),
].map((match) => match[1] ?? "");

const hashes = inlineScripts
  .filter((source) => source.trim() !== "")
  .map(
    (source) =>
      `'sha256-${createHash("sha256").update(source, "utf8").digest("base64")}'`,
  );

const csp = [
  "default-src 'self'",
  `script-src 'self' ${hashes.join(" ")} https://challenges.cloudflare.com`,
  "style-src 'self' 'unsafe-inline'",
  // The item sheet renders signal's article preview images directly from
  // the article's host; the reader applies the same policy to its preview
  // panel. Scripts and connections stay self-only.
  "img-src 'self' data: https: http:",
  "font-src 'self'",
  "connect-src 'self' https://challenges.cloudflare.com",
  "frame-src https://challenges.cloudflare.com",
  "worker-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const headers = await readFile(`${OUT}/_headers`, "utf8");
const updated = headers.replace(
  /^\s*Content-Security-Policy:.*$/m,
  `  Content-Security-Policy: ${csp}`,
);
if (updated === headers) {
  throw new Error("CSP line not found in build/client/_headers");
}
await writeFile(`${OUT}/_headers`, updated);

// Initial-JS budget: sum the gzip size of every module the shell preloads.
const preloaded = [
  ...html.matchAll(/<link rel="modulepreload" href="([^"]+)"/g),
].map((match) => match[1]);
const stylesheets = [
  ...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g),
].map((match) => match[1]);

let initial = 0;
for (const asset of [...preloaded, ...stylesheets]) {
  const path = `${OUT}${asset}`;
  initial += gzipSync(await readFile(path)).length;
}

console.log(
  `Initial payload: ${(initial / 1024).toFixed(1)} KB gzip (budget ${(
    BUDGET_BYTES / 1024
  ).toFixed(0)} KB)`,
);

if (initial > BUDGET_BYTES) {
  console.error("Initial payload exceeds the bundle budget.");
  process.exit(1);
}
