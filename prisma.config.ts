import "dotenv/config";
import { defineConfig, env } from "prisma/config";

// Prisma migrations need a direct connection for session-level advisory locks.
// Runtime traffic continues to use DATABASE_URL in src/config/prisma.ts.
const databaseUrl = env("DATABASE_URL");
const configuredDirectUrl = process.env.DIRECT_DATABASE_URL?.trim();
const url = new URL(configuredDirectUrl || databaseUrl);
if (!configuredDirectUrl && url.hostname.endsWith(".neon.tech")) {
  url.hostname = url.hostname.replace("-pooler.", ".");
  url.searchParams.delete("pgbouncer");
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  datasource: {
    url: url.toString(),
  },
});
