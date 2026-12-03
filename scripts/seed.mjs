// Idempotent admin seed. The magic-link flow has no registration path, so a
// user row appears only when the operator seeds one. Re-running is safe: the
// insert is skipped when the email already exists.
//
// Usage: node scripts/seed.mjs [--local|--remote]
//   ADMIN_SEED_EMAIL   admin address (default phatpham9@gmail.com)
//   ADMIN_SEED_NAME    display name (default derived from the address)

import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";

const target = process.argv.includes("--remote") ? "--remote" : "--local";
const email = (process.env.ADMIN_SEED_EMAIL ?? "phatpham9@gmail.com").trim();
const name =
  (process.env.ADMIN_SEED_NAME ?? email.split("@")[0] ?? "Admin").trim() ||
  "Admin";

if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
  console.error(`ADMIN_SEED_EMAIL is not a valid address: ${email}`);
  process.exit(1);
}

const quote = (value) => `'${value.replaceAll("'", "''")}'`;
const now = new Date().toISOString();

const sql = `
INSERT INTO "user" (id, name, email, "emailVerified", role, "createdAt", "updatedAt")
VALUES (
  ${quote(randomUUID())},
  ${quote(name)},
  ${quote(email)},
  1,
  'admin',
  ${quote(now)},
  ${quote(now)}
)
ON CONFLICT(email) DO NOTHING;
`;

const result = spawnSync(
  "npx",
  [
    "wrangler",
    "d1",
    "execute",
    "boring-signal-admin",
    target,
    `--command=${sql}`,
  ],
  { stdio: "inherit", shell: false },
);

process.exit(result.status ?? 1);
