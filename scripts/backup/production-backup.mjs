// Phase 12B.3 runner. NEVER invoke without a fresh, explicit owner approval.
// This file is prepared and reviewed locally; Phase 12B.2 must not execute it.
import { spawnSync } from "node:child_process";
import { createHash, X509Certificate } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, realpathSync, statfsSync, statSync } from "node:fs";
import { join, relative, isAbsolute } from "node:path";
import pg from "pg";
import { createSharedSnapshotArchives } from "./shared-snapshot-runner.mjs";
import { BackupPipelineError, startBackupStage } from "../test/backup-stream-pipeline.mjs";

const { Client } = pg;
const project = "hqupjaaagwpafeuwyixe";
const host = `db.${project}.supabase.co`;
const image = "postgres@sha256:b0f9560a2de083e2cc7382e75f808c7381a32852a7ec49117deedb300e552b24";
const expectedCaSha256 = "807025ad50d4ed219d2c9c7d299c004f824eb00cf7f65afef607d07b72e6cafa";
const stage = join(process.env.LOCALAPPDATA ?? "", "BaweanMenfess", "Phase12A-Staging");
const shortStage = "C:\\Users\\MYBOOK~1\\AppData\\Local\\BaweanMenfess\\Phase12A-Staging";
const gpg = "C:\\Program Files\\Git\\usr\\bin\\gpg.exe";
const gpgconf = "C:\\Program Files\\Git\\usr\\bin\\gpgconf.exe";
const caPath = join(process.cwd(), "certificates", "supabase-prod-ca-2021.crt");
const expectedHistory = [
  "20261021130000_initial_schema",
  "20261022130000_add_postgres_rate_limiting",
  "20261027130000_add_admin_login_rate_limiting",
  "20261028130000_add_policy_retention",
  "20261112130000_add_menfess_photo",
  "20261113130000_add_generated_graphics",
  "20261123130000_add_song_request",
];

function requirePreparation() {
  if (process.platform !== "win32" || process.argv.length !== 4 ||
      process.argv[2] !== "--fresh-owner-approval-for-production-backup" || process.argv[3] !== project) {
    throw new Error("EXPLICIT_PRODUCTION_BACKUP_INVOCATION_REQUIRED");
  }
  if (!existsSync(stage) || !existsSync(shortStage)) {
    throw new Error("APPROVED_STAGING_LOCATION_UNAVAILABLE");
  }
  // Node on Windows preserves 8.3 spelling in realpathSync; compare actual
  // filesystem identity instead of the differently spelled path strings.
  const longStat = statSync(stage, { bigint: true });
  const shortStat = statSync(shortStage, { bigint: true });
  if (!longStat.isDirectory() || longStat.ino === 0n ||
      longStat.dev !== shortStat.dev || longStat.ino !== shortStat.ino) {
    throw new Error("APPROVED_STAGING_ALIAS_MISMATCH");
  }
  const stageReal = realpathSync(stage);
  const relation = relative(realpathSync(process.cwd()), stageReal);
  if (!relation || (!relation.startsWith("..") && !isAbsolute(relation))) {
    throw new Error("STAGING_MUST_BE_OUTSIDE_REPOSITORY");
  }
  if (statfsSync(stage).bavail * statfsSync(stage).bsize < 1024 ** 3) {
    throw new Error("INSUFFICIENT_STAGING_FREE_SPACE");
  }
  // Verify Windows ACL inheritance and allowed principals before creating data.
  const escapedStage = stage.replaceAll("'", "''");
  const aclCommand = `$a=Get-Acl -LiteralPath '${escapedStage}';$u=[Security.Principal.WindowsIdentity]::GetCurrent().Name;` +
    `$ok=@($u,'NT AUTHORITY\\SYSTEM','BUILTIN\\Administrators');` +
    `if($a.AreAccessRulesProtected -and @($a.Access | Where-Object { $ok -notcontains $_.IdentityReference.Value }).Count -eq 0){'PASS'}else{'FAIL'}`;
  const acl = spawnSync("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", aclCommand],
    { encoding: "utf8", windowsHide: true });
  if (acl.status !== 0 || acl.stdout.trim() !== "PASS") throw new Error("STAGING_ACL_NOT_RESTRICTED");
  if (!existsSync(gpg) || !existsSync(gpgconf)) throw new Error("GPG_NOT_AVAILABLE");
  const docker = spawnSync("docker", ["image", "inspect", image], { stdio: "ignore", windowsHide: true });
  if (docker.status !== 0) throw new Error("PINNED_POSTGRESQL_17_CLIENT_NOT_CACHED");
  const ca = readFileSync(caPath, "utf8");
  const actualCa = createHash("sha256").update(new X509Certificate(ca).raw).digest("hex");
  if (actualCa !== expectedCaSha256) throw new Error("CA_FINGERPRINT_MISMATCH");
  return ca;
}

function loadOwnerPassword() {
  const envPath = join(process.cwd(), ".env.local");
  if (!existsSync(envPath)) throw new Error("DIRECT_URL_UNAVAILABLE");
  process.loadEnvFile(envPath);
  const value = process.env.DIRECT_URL;
  if (!value) throw new Error("DIRECT_URL_UNAVAILABLE");
  const url = new URL(value);
  const role = decodeURIComponent(url.username);
  const approvedSource =
    (url.hostname === "aws-0-ap-southeast-1.pooler.supabase.com" &&
     url.port === "5432" && role === `postgres.${project}`) ||
    (url.hostname === host && (!url.port || url.port === "5432") && role === "postgres");
  if (!approvedSource || url.pathname !== "/postgres" ||
      !["postgres:", "postgresql:"].includes(url.protocol)) {
    throw new Error("UNAPPROVED_OWNER_CREDENTIAL_SOURCE");
  }
  const password = decodeURIComponent(url.password);
  if (!password || /[\r\n]/u.test(password)) throw new Error("INVALID_OWNER_PASSWORD_FORMAT");
  return password;
}

function allowlistedEnvironment() {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMFILES|HOME|LANG)$/iu.test(name)));
}

function makeSnapshotSession(password, ca) {
  let client;
  let backendPid;
  return {
    async open() {
      client = new Client({ host, port: 5432, database: "postgres", user: "postgres", password,
        connectionTimeoutMillis: 10_000, ssl: { ca, rejectUnauthorized: true, servername: host } });
      await client.connect();
      const tls = client.connection.stream;
      if (!tls?.encrypted || !tls.authorized || tls.authorizationError) throw new Error("TLS_NOT_AUTHORIZED");
      const identity = await client.query(`SELECT current_database() AS db, current_user AS role,
        current_setting('server_version') AS version, pg_backend_pid() AS pid`);
      const row = identity.rows[0];
      if (row.db !== "postgres" || row.role !== "postgres" || !row.version.startsWith("17.")) {
        throw new Error("PRODUCTION_IDENTITY_MISMATCH");
      }
      backendPid = row.pid;
      await client.query("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
      const history = await client.query(`SELECT migration_name FROM public._prisma_migrations
        WHERE finished_at IS NOT NULL AND rolled_back_at IS NULL ORDER BY migration_name`);
      const unresolved = await client.query(`SELECT count(*)::integer AS count FROM public._prisma_migrations
        WHERE finished_at IS NULL AND rolled_back_at IS NULL`);
      if (unresolved.rows[0].count !== 0 ||
          JSON.stringify(history.rows.map(({ migration_name }) => migration_name)) !==
          JSON.stringify(expectedHistory.toSorted())) {
        throw new Error("PRODUCTION_MIGRATION_HISTORY_MISMATCH");
      }
      const schema = await client.query("SELECT to_regnamespace('app_private') IS NOT NULL AS exists");
      if (!schema.rows[0].exists) throw new Error("APPLICATION_SCHEMA_MISSING");
      const result = await client.query("SELECT pg_export_snapshot() AS snapshot");
      return result.rows[0].snapshot;
    },
    async assertAlive() {
      const result = await client.query("SELECT pg_backend_pid() AS pid, current_setting('transaction_read_only') AS readonly");
      if (result.rows[0].pid !== backendPid || result.rows[0].readonly !== "on") {
        throw new Error("SHARED_SNAPSHOT_SESSION_LOST");
      }
    },
    async close() {
      if (!client) return;
      try { await client.query("ROLLBACK"); } finally { await client.end(); client = null; }
    },
  };
}

function makeDumpStage(password, snapshot, selector, environment) {
  const dockerArgs = ["run", "--rm", "-i", "--network", "host",
    "--mount", `type=bind,source=${caPath},target=/run/ca/supabase.crt,readonly`,
    "-e", `PGHOST=${host}`, "-e", "PGPORT=5432", "-e", "PGDATABASE=postgres",
    "-e", "PGUSER=postgres", "-e", "PGSSLMODE=verify-full",
    "-e", "PGGSSENCMODE=disable", "-e", "PGSSLROOTCERT=/run/ca/supabase.crt",
    "-e", "PGCONNECT_TIMEOUT=10", image,
    "sh", "-ceu", "IFS= read -r PGPASSWORD; export PGPASSWORD; exec pg_dump -w -Fc --strict-names --lock-wait-timeout=5000 --snapshot=\"$1\" \"$2\"",
    "_", snapshot, selector];
  const stageProcess = startBackupStage("pg_dump", "docker", dockerArgs, environment, ["pipe", "pipe", "pipe"]);
  stageProcess.child.stdin.end(`${password}\n`);
  return stageProcess;
}

function makeGpgStage(outputPath, environment) {
  return startBackupStage("gpg", gpg,
    ["--quiet", "--batch", "--pinentry-mode", "ask", "--no-symkey-cache",
      "--symmetric", "--cipher-algo", "AES256", "--output", outputPath],
    environment, ["pipe", "ignore", "pipe"]);
}

async function main() {
  const ca = requirePreparation();
  const password = loadOwnerPassword();
  const runDir = mkdtempSync(join(stage, "production-INCOMPLETE-"));
  const gpgHome = mkdtempSync(join(shortStage, "gnupg-"));
  const shortGpgHome = `/c/${gpgHome.slice(3).replaceAll("\\", "/")}`;
  const environment = { ...allowlistedEnvironment(), GNUPGHOME: shortGpgHome,
    TEMP: shortStage, TMP: shortStage };
  try {
    const result = await createSharedSnapshotArchives({ outputDir: runDir,
      snapshotSession: makeSnapshotSession(password, ca),
      makeDumpStage: (snapshot, selector) => makeDumpStage(password, snapshot, selector, environment),
      makeGpgStage: (outputPath) => makeGpgStage(outputPath, environment) });
    console.log(JSON.stringify({ state: result.manifest.state, runDirectory: runDir,
      archives: result.manifest.archives.map(({ label, encryptedBytes, encryptedSha256 }) =>
        ({ label, encryptedBytes, encryptedSha256 })) }));
  } catch (error) {
    if (error instanceof BackupPipelineError) {
      console.error(JSON.stringify({ state: "FAILED", diagnostics: error.diagnostics, runDirectory: runDir }));
    } else {
      console.error(JSON.stringify({ state: "FAILED", category: error?.code ?? error?.name ?? "UNKNOWN", runDirectory: runDir }));
    }
    process.exitCode = 1;
  } finally {
    spawnSync(gpgconf, ["--homedir", shortGpgHome, "--kill", "gpg-agent"],
      { stdio: "ignore", windowsHide: true, env: environment });
  }
}

main().catch(() => { console.error("BACKUP_PREFLIGHT_FAILED"); process.exitCode = 1; });
