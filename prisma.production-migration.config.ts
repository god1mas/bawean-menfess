import { X509Certificate } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { defineConfig } from "prisma/config";

const environmentPath = join(process.cwd(), ".env.local");
if (existsSync(environmentPath)) {
  process.loadEnvFile(environmentPath);
}

const connectionString = process.env.MIGRATION_DIRECT_URL;
if (!connectionString) {
  throw new Error("MIGRATION_DIRECT_URL is required for the dedicated migration configuration.");
}

let url: URL;
try {
  url = new URL(connectionString);
} catch {
  throw new Error("MIGRATION_DIRECT_URL must be a valid PostgreSQL URL.");
}

const caPath = join(process.cwd(), "certificates", "supabase-prod-ca-2021.crt");
if (!existsSync(caPath)) {
  throw new Error("The approved Supabase CA certificate is missing.");
}

const expectedFingerprint =
  "80:70:25:AD:50:D4:ED:21:9D:2C:9C:7D:29:9C:00:4F:82:4E:B0:0C:F7:F6:5A:FE:F6:07:D0:7B:72:E6:CA:FA";
if (new X509Certificate(readFileSync(caPath)).fingerprint256 !== expectedFingerprint) {
  throw new Error("The Supabase CA certificate fingerprint does not match.");
}

if (
  !["postgres:", "postgresql:"].includes(url.protocol) ||
  url.hostname !== "db.hqupjaaagwpafeuwyixe.supabase.co" ||
  url.port !== "5432" ||
  decodeURIComponent(url.username) !== "postgres" ||
  !url.password ||
  url.pathname !== "/postgres" ||
  url.searchParams.get("sslmode") !== "verify-full" ||
  url.searchParams.get("sslrootcert") !== "certificates/supabase-prod-ca-2021.crt" ||
  url.searchParams.has("sslaccept") ||
  url.searchParams.has("sslcert") ||
  url.searchParams.has("pgbouncer")
) {
  throw new Error("Migration URL target, identity, or TLS options do not match the approved direct connection.");
}

export default defineConfig({
  schema: "prisma/schema.prisma",
  migrations: { path: "prisma/migrations" },
  datasource: { url: url.toString() },
});
