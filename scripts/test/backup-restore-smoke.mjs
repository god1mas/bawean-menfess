// Isolated synthetic PostgreSQL 17 backup/restore exercise. Never reads .env.local.
// No plaintext database dump is written to the host; this test leaves its own disposable artifacts for inspection.
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, realpathSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join, relative } from "node:path";
import { createInterface } from "node:readline";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createSharedSnapshotArchives } from "../backup/shared-snapshot-runner.mjs";
import { BackupPipelineError, encryptBackupStream, startBackupStage } from "./backup-stream-pipeline.mjs";

const interactiveGpg = process.argv.includes("--interactive-gpg");

const container = `bawean-phase11b-${randomUUID().slice(0, 8)}`;
const postgresImage = "postgres@sha256:b0f9560a2de083e2cc7382e75f808c7381a32852a7ec49117deedb300e552b24";
const stagingParent = realpathSync(process.env.BAWEAN_BACKUP_TEST_PARENT || tmpdir());
const relativeToRepo = relative(realpathSync(process.cwd()), stagingParent);
if (!relativeToRepo || (!relativeToRepo.startsWith("..") && !isAbsolute(relativeToRepo))) {
  throw new Error("Synthetic backup staging must be outside the repository.");
}
const temp = mkdtempSync(join(stagingParent, "bawean-phase11b-"));
const gpg = process.platform === "win32" && existsSync("C:\\Program Files\\Git\\usr\\bin\\gpg.exe")
  ? "C:\\Program Files\\Git\\usr\\bin\\gpg.exe" : "gpg";
// Git for Windows GPG's agent needs a short, user-owned MSYS-compatible path.
// This home contains only synthetic GPG state, never plaintext archives.
const gpgHome = mkdtempSync(join(tmpdir(), "bawean-gpg-"));
const gpgHomeEnv = process.platform === "win32"
  ? `/c/${gpgHome.slice(3).replaceAll("\\", "/")}` : gpgHome;
const syntheticPassphrase = randomBytes(32).toString("hex");
const source = "bawean_backup_source";
const restored = "bawean_backup_restored";
const migrations = [
  "20261021130000_initial_schema",
  "20261022130000_add_postgres_rate_limiting",
  "20261027130000_add_admin_login_rate_limiting",
  "20261028130000_add_policy_retention",
  "20261112130000_add_menfess_photo",
  "20261113130000_add_generated_graphics",
];

// Pass only operating-system essentials to subprocesses. Never inherit a
// connection string, hosted-provider token, or application secret by default.
const childEnv = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|HOMEDRIVE|HOMEPATH|APPDATA|LOCALAPPDATA|PROGRAMFILES|HOME|LANG)$/iu.test(key)));

function run(args, input) {
  const result = spawnSync("docker", args, {
    cwd: process.cwd(),
    env: childEnv,
    input,
    encoding: null,
    maxBuffer: 32 * 1024 * 1024,
  });
  if (result.error || result.status !== 0) {
    const detail = result.stderr?.toString("utf8").trim() || result.error?.message || "unknown error";
    throw new Error(`Docker operation failed: ${detail}`);
  }
  return result.stdout;
}

function start(command, args, env, stdio) {
  const child = spawn(command, args, { cwd: process.cwd(), env, stdio });
  let diagnostic = "";
  child.stderr?.on("data", (chunk) => {
    if (diagnostic.length < 500) diagnostic += chunk.toString("utf8").slice(0, 500 - diagnostic.length);
  });
  const finished = new Promise((resolve, reject) => {
    child.once("error", () => reject(new Error(`${command} could not start.`)));
    child.once("close", (code) => code === 0 ? resolve() : reject(new Error(`${command} exited with code ${code}: ${diagnostic.trim()}`)));
  });
  return { child, finished };
}

function startGpg(args, stdout = "ignore") {
  const result = start(gpg, ["--quiet", "--batch", "--pinentry-mode", interactiveGpg ? "ask" : "loopback",
    ...(!interactiveGpg ? ["--passphrase-fd", "0"] : []), "--no-symkey-cache", ...args],
  { ...childEnv, GNUPGHOME: gpgHomeEnv }, ["pipe", stdout, "pipe"]);
  if (!interactiveGpg) result.child.stdin.write(`${syntheticPassphrase}\n`);
  return result;
}

function checksumStream() {
  const hash = createHash("sha256");
  let bytes = 0;
  const stream = new Transform({
    transform(chunk, _encoding, callback) {
      hash.update(chunk);
      bytes += chunk.length;
      callback(null, chunk);
    },
  });
  return { stream, result: () => ({ bytes, sha256: hash.digest("hex") }) };
}

async function encryptDump(label, select, extraGpgArgs = []) {
  const encryptedFile = join(temp, `${label}.dump.gpg`);
  if (existsSync(encryptedFile) || existsSync(`${encryptedFile}.partial`)) {
    throw new Error("Synthetic archive path already exists; refusing to overwrite it.");
  }
  const dump = startBackupStage("pg_dump", "docker", ["exec", container, "pg_dump", "-U", "postgres", "-d", source,
    "--format=custom", "--strict-names", "--lock-wait-timeout=5000", ...select],
  childEnv, ["ignore", "pipe", "pipe"]);
  const encryption = startBackupStage("gpg", gpg, ["--quiet", "--batch", "--pinentry-mode", interactiveGpg ? "ask" : "loopback",
    ...(!interactiveGpg ? ["--passphrase-fd", "0"] : []), "--no-symkey-cache",
    "--symmetric", "--cipher-algo", "AES256", ...extraGpgArgs, "--output", `${encryptedFile}.partial`],
  { ...childEnv, GNUPGHOME: gpgHomeEnv }, ["pipe", "ignore", "pipe"]);
  if (!interactiveGpg) encryption.child.stdin.write(`${syntheticPassphrase}\n`);
  const meter = checksumStream();
  await encryptBackupStream({ source: dump, encryption, archivePath: encryptedFile, transforms: [meter.stream] });
  return { ...meter.result(), encryptedBytes: statSync(encryptedFile).size,
    encryptedSha256: digest(readFileSync(encryptedFile)), encryptedFile };
}

async function decryptAndRestore(archive) {
  const decryption = startGpg(["--decrypt", "--output", "-", archive.encryptedFile], "pipe");
  decryption.child.stdin.end();
  const restore = start("docker", ["exec", "-i", container, "pg_restore", "-U", "postgres",
    "-d", restored, "--exit-on-error", "--single-transaction"],
  childEnv, ["pipe", "ignore", "pipe"]);
  const meter = checksumStream();
  await Promise.all([pipeline(decryption.child.stdout, meter.stream, restore.child.stdin),
    decryption.finished, restore.finished]);
  const restoredArchive = meter.result();
  if (restoredArchive.sha256 !== archive.sha256 || restoredArchive.bytes !== archive.bytes) {
    throw new Error("Decrypted archive integrity mismatch.");
  }
}

function sql(database, statement) {
  return run(["exec", "-i", container, "psql", "-X", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", database], statement).toString("utf8").trim();
}

function query(database, statement) {
  return run(["exec", container, "psql", "-X", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", database, "-c", statement]).toString("utf8").trim();
}

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function syntheticSnapshotSession() {
  let session;
  let lines;
  let snapshot;
  async function nextLine() {
    let timer;
    const next = await Promise.race([lines.next(), new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("Synthetic snapshot session timed out.")), 10_000);
    })]).finally(() => clearTimeout(timer));
    if (next.done) throw new Error("Synthetic snapshot session closed unexpectedly.");
    return next.value.trim();
  }
  return {
    get id() { return snapshot; },
    async open() {
      session = startBackupStage("snapshot-exporter", "docker", ["exec", "-i", container,
        "psql", "-X", "-q", "-A", "-t", "-v", "ON_ERROR_STOP=1", "-U", "postgres", "-d", source],
      childEnv, ["pipe", "pipe", "pipe"]);
      lines = createInterface({ input: session.child.stdout })[Symbol.asyncIterator]();
      session.child.stdin.write("BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY;\nSELECT pg_export_snapshot();\n");
      snapshot = await nextLine();
      return snapshot;
    },
    async assertAlive() {
      session.child.stdin.write("SELECT current_setting('transaction_read_only');\n");
      if (await nextLine() !== "on") throw new Error("Synthetic snapshot transaction is not read-only.");
    },
    async close() {
      if (!session) return;
      session.child.stdin.end("ROLLBACK;\n");
      const status = await session.done;
      session = null;
      if (status.exitCode !== 0 || status.signal || status.spawnError) {
        throw new Error("Synthetic snapshot exporter failed to close cleanly.");
      }
    },
  };
}

function syntheticDumpStage(snapshot, selector) {
  return startBackupStage("pg_dump", "docker",
    ["exec", container, "pg_dump", "-U", "postgres", "-d", source,
      "--format=custom", "--strict-names", "--lock-wait-timeout=5000", `--snapshot=${snapshot}`, selector],
    childEnv, ["ignore", "pipe", "pipe"]);
}

function syntheticGpgStage(partialPath, extraArgs = []) {
  const encryption = startBackupStage("gpg", gpg, ["--quiet", "--batch", "--pinentry-mode", interactiveGpg ? "ask" : "loopback",
    ...(!interactiveGpg ? ["--passphrase-fd", "0"] : []), "--no-symkey-cache",
    "--symmetric", "--cipher-algo", "AES256", ...extraArgs, "--output", partialPath],
  { ...childEnv, GNUPGHOME: gpgHomeEnv }, ["pipe", "ignore", "pipe"]);
  if (!interactiveGpg) encryption.child.stdin.write(`${syntheticPassphrase}\n`);
  return encryption;
}

function inventory(database) {
  const tables = query(database, `
    SELECT tablename FROM pg_catalog.pg_tables WHERE schemaname = 'app_private'
    UNION ALL SELECT '_prisma_migrations' ORDER BY 1
  `).split(/\r?\n/u);
  const rows = Object.fromEntries(tables.map((table) => {
    if (!/^[a-z_]+$/u.test(table)) throw new Error("Unexpected table name in synthetic inventory.");
    const relation = table === "_prisma_migrations" ? "public._prisma_migrations" : `app_private.${table}`;
    const contents = query(database, `SELECT to_jsonb(t)::text FROM ${relation} AS t ORDER BY 1`);
    const count = Number(query(database, `SELECT count(*) FROM ${relation}`));
    return [table, { count, sha256: digest(contents) }];
  }));
  const definitions = query(database, `
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'kind', kind, 'name', name, 'definition', definition,
      'owner', owner, 'acl', acl, 'protected', protected
    ) ORDER BY kind, name)::text, '[]') FROM (
      SELECT 'function' AS kind,
        p.proname || '(' || pg_catalog.pg_get_function_identity_arguments(p.oid) || ')' AS name,
        pg_catalog.md5(pg_catalog.pg_get_functiondef(p.oid)) AS definition,
        pg_catalog.pg_get_userbyid(p.proowner) AS owner,
        COALESCE(p.proacl::text, '') AS acl, p.prosecdef::text || ':' || COALESCE(p.proconfig::text, '') AS protected
      FROM pg_catalog.pg_proc p JOIN pg_catalog.pg_namespace n ON n.oid = p.pronamespace
      WHERE n.nspname = 'app_private'
      UNION ALL
      SELECT 'table', c.relname,
        c.relkind::text, pg_catalog.pg_get_userbyid(c.relowner),
        '', c.relrowsecurity::text
      FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'app_private' AND c.relkind IN ('r', 'p')
      UNION ALL
      SELECT 'trigger', c.relname || '.' || t.tgname,
        pg_catalog.md5(pg_catalog.pg_get_triggerdef(t.oid)), '', '', t.tgenabled::text
      FROM pg_catalog.pg_trigger t JOIN pg_catalog.pg_class c ON c.oid = t.tgrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'app_private' AND NOT t.tgisinternal
      UNION ALL
      SELECT 'constraint', c.relname || '.' || x.conname,
        x.contype::text, '', '', x.convalidated::text
      FROM pg_catalog.pg_constraint x JOIN pg_catalog.pg_class c ON c.oid = x.conrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'app_private'
      UNION ALL
      SELECT 'index', c.relname,
        pg_catalog.pg_get_indexdef(c.oid), '', '', ''
      FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'app_private' AND c.relkind = 'i'
      UNION ALL
      SELECT 'enum', t.typname,
        (SELECT pg_catalog.string_agg(e.enumlabel::text, ',' ORDER BY e.enumsortorder)
         FROM pg_catalog.pg_enum e WHERE e.enumtypid = t.oid), '', '', ''
      FROM pg_catalog.pg_type t JOIN pg_catalog.pg_namespace n ON n.oid = t.typnamespace
      WHERE n.nspname = 'app_private' AND t.typtype = 'e'
      UNION ALL
      SELECT 'policy', c.relname || '.' || p.polname,
        p.polcmd::text, '', p.polroles::text,
        p.polpermissive::text || ':' || (p.polqual IS NOT NULL)::text || ':' ||
        (p.polwithcheck IS NOT NULL)::text
      FROM pg_catalog.pg_policy p JOIN pg_catalog.pg_class c ON c.oid = p.polrelid
      JOIN pg_catalog.pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'app_private'
    ) AS objects
  `);
  const effectiveRights = query(database, `
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'role', role_name, 'table', table_name, 'privilege', privilege,
      'allowed', pg_catalog.has_table_privilege(role_name, 'app_private.' || table_name, privilege)
    ) ORDER BY role_name, table_name, privilege)::text, '[]')
    FROM (SELECT tablename AS table_name FROM pg_catalog.pg_tables
          WHERE schemaname = 'app_private') AS tables
    CROSS JOIN (VALUES ('bawean_app'), ('anon'), ('authenticated'), ('service_role')) AS roles(role_name)
    CROSS JOIN (VALUES ('SELECT'), ('INSERT'), ('UPDATE'), ('DELETE'), ('TRUNCATE')) AS rights(privilege)
  `);
  const columnRights = query(database, `
    SELECT COALESCE(jsonb_agg(jsonb_build_object(
      'table', table_name, 'column', column_name,
      'insert', pg_catalog.has_column_privilege('bawean_app', pg_catalog.format('app_private.%I', table_name), column_name, 'INSERT'),
      'update', pg_catalog.has_column_privilege('bawean_app', pg_catalog.format('app_private.%I', table_name), column_name, 'UPDATE')
    ) ORDER BY table_name, ordinal_position)::text, '[]')
    FROM information_schema.columns WHERE table_schema = 'app_private'
  `);
  return {
    rows, definitionsSha256: digest(definitions), objectCount: JSON.parse(definitions).length,
    effectiveRightsSha256: digest(effectiveRights), columnRightsSha256: digest(columnRights),
  };
}

let started = false;
try {
  run(["run", "--detach", "--name", container, "--network", "none", "--env", "POSTGRES_HOST_AUTH_METHOD=trust", postgresImage]);
  started = true;
  let ready = false;
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const result = spawnSync("docker", ["exec", container, "psql", "-X", "-A", "-t", "-v", "ON_ERROR_STOP=1",
      "-U", "postgres", "-d", "postgres", "-c", "SELECT 1"],
    { stdio: "pipe", env: childEnv, encoding: "utf8" });
    // initdb briefly starts and stops a temporary server; require the final
    // server to remain queryable across a short interval before continuing.
    if (result.status === 0 && result.stdout.trim() === "1") {
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
      const stable = spawnSync("docker", ["exec", container, "psql", "-X", "-A", "-t", "-v", "ON_ERROR_STOP=1",
        "-U", "postgres", "-d", "postgres", "-c", "SELECT 1"],
      { stdio: "pipe", env: childEnv, encoding: "utf8" });
      if (stable.status === 0 && stable.stdout.trim() === "1") { ready = true; break; }
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 500);
  }
  if (!ready) throw new Error("Isolated PostgreSQL 17 did not become ready.");

  const version = query("postgres", "SHOW server_version");
  const clientVersion = run(["exec", container, "pg_dump", "--version"]).toString("utf8").trim();
  if (!version.startsWith("17.") || !clientVersion.includes("17.")) throw new Error("PostgreSQL 17 server/client required.");

  sql("postgres", `
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;
    CREATE ROLE bawean_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT;
  `);
  run(["exec", container, "createdb", "-U", "postgres", source]);
  sql(source, readFileSync(join("prisma", "migrations", migrations[0], "migration.sql")));
  sql(source, `
    CREATE TABLE public._prisma_migrations (
      id varchar(36) PRIMARY KEY, checksum varchar(64) NOT NULL,
      finished_at timestamptz, migration_name varchar(255) NOT NULL,
      logs text, rolled_back_at timestamptz,
      started_at timestamptz NOT NULL DEFAULT now(),
      applied_steps_count integer NOT NULL DEFAULT 0
    );
    GRANT ALL ON TABLE public._prisma_migrations TO anon, authenticated, service_role, bawean_app;
  `);
  for (const migration of migrations.slice(1)) {
    sql(source, readFileSync(join("prisma", "migrations", migration, "migration.sql")));
  }
  for (const migration of migrations) {
    const file = readFileSync(join("prisma", "migrations", migration, "migration.sql"));
    sql(source, `INSERT INTO public._prisma_migrations
      (id, checksum, migration_name, finished_at, applied_steps_count)
      VALUES ('${randomUUID()}', '${digest(file)}', '${migration}', now(), 1);`);
  }

  const userId = randomUUID();
  const menfessId = randomUUID();
  const photoId = randomUUID();
  const graphicId = randomUUID();
  sql(source, `
    BEGIN;
    INSERT INTO app_private.category (slug, label, sort_order, updated_at)
      VALUES ('confess', 'Confess', 1, now());
    INSERT INTO app_private.auth_user (id, name, email, role, updated_at)
      VALUES ('${userId}', 'Synthetic Admin', 'synthetic@example.invalid', 'admin', now());
    INSERT INTO app_private.menfess
      (id, category_id, message, tracking_code_digest, tracking_code_key_version,
       tracking_url_digest, tracking_url_key_version, updated_at)
      VALUES ('${menfessId}', (SELECT id FROM app_private.category WHERE slug = 'confess'),
        'Synthetic backup verification only', decode(repeat('11', 32), 'hex'), 1,
        decode(repeat('22', 32), 'hex'), 1, now());
    INSERT INTO app_private.menfess_photo
      (id, menfess_id, object_path, content_type, byte_size, content_sha256, state)
      VALUES ('${photoId}', '${menfessId}', 'photos/${photoId}.png', 'image/png', 128,
        decode(repeat('33', 32), 'hex'), 'ATTACHED');
    INSERT INTO app_private.generated_graphic
      (id, menfess_id, creator_user_id, batch_id, slide_index, object_path,
       byte_size, content_sha256, state, created_at, expires_at)
      VALUES ('${graphicId}', '${menfessId}', '${userId}', '${randomUUID()}', 0,
        'graphics/${graphicId}.png', 256, decode(repeat('44', 32), 'hex'),
        'STAGED', now(), now() + INTERVAL '30 days');
    COMMIT;
    CREATE SCHEMA storage;
    CREATE TABLE storage.objects (id uuid PRIMARY KEY, name text NOT NULL);
    INSERT INTO storage.objects VALUES ('${photoId}', 'synthetic-storage-metadata-only');
  `);

  const before = inventory(source);
  // Separate filters are required, but both dumps import one held snapshot.
  // Concurrent synthetic commits between dumps must be absent from both.
  const snapshotSession = syntheticSnapshotSession();
  const shared = await createSharedSnapshotArchives({
    outputDir: temp,
    snapshotSession,
    makeDumpStage: syntheticDumpStage,
    makeGpgStage: syntheticGpgStage,
    beforeArchive: async (label) => {
      if (label === "application") {
        sql(source, `INSERT INTO app_private.menfess
          (id, category_id, message, tracking_code_digest, tracking_code_key_version,
           tracking_url_digest, tracking_url_key_version, updated_at)
          VALUES ('${randomUUID()}', (SELECT id FROM app_private.category WHERE slug = 'confess'),
            'Concurrent synthetic insert', decode(repeat('55', 32), 'hex'), 1,
            decode(repeat('66', 32), 'hex'), 1, now())`);
      } else {
        sql(source, `INSERT INTO public._prisma_migrations
          (id, checksum, migration_name, finished_at, applied_steps_count)
          VALUES ('${randomUUID()}', '${digest("concurrent-synthetic")}',
            'concurrent_synthetic_only', now(), 1)`);
      }
    },
  });
  const archiveEvidence = {};
  const encryptedArchives = shared.results.map((archive) => ({
    bytes: archive.plaintextBytes, sha256: archive.plaintextSha256, encryptedFile: archive.path,
  }));
  for (const archive of shared.results) {
    archiveEvidence[archive.label] = {
      bytes: archive.plaintextBytes, sha256: archive.plaintextSha256,
      encryptedBytes: archive.encryptedBytes, encryptedSha256: archive.encryptedSha256,
      encryption: "GPG AES-256 symmetric",
      decryptionVerified: true,
    };
  }
  if (shared.manifest.state !== "PENDING_ISOLATED_RESTORE" ||
      Number(query(source, "SELECT count(*) FROM app_private.menfess")) !== 2 ||
      Number(query(source, "SELECT count(*) FROM public._prisma_migrations")) !== 7) {
    throw new Error("Concurrent synthetic commits did not land after snapshot export.");
  }
  if (!interactiveGpg) {
    // A second-archive failure must invalidate the *entire* two-archive set.
    const failedSetDir = mkdtempSync(join(temp, "failed-set-"));
    let gpgCalls = 0;
    await (async () => {
      try {
        await createSharedSnapshotArchives({ outputDir: failedSetDir,
          snapshotSession: syntheticSnapshotSession(), makeDumpStage: syntheticDumpStage,
          makeGpgStage: (path) => syntheticGpgStage(path,
            ++gpgCalls === 2 ? ["--invalid-backup-test-option"] : []) });
        throw new Error("Second-archive failure unexpectedly succeeded.");
      } catch (error) {
        if (!(error instanceof BackupPipelineError) || error.diagnostics.encryption?.exitCode === 0) throw error;
      }
    })();
    if (!existsSync(join(failedSetDir, "application.dump.gpg.incomplete")) ||
        existsSync(join(failedSetDir, "application.dump.gpg")) ||
        existsSync(join(failedSetDir, "migration-history.dump.gpg")) ||
        existsSync(join(failedSetDir, "ARCHIVE_SET_PENDING_RESTORE.json"))) {
      throw new Error("Partial two-archive set was not quarantined.");
    }
    let expiredSnapshotFailed = false;
    try {
      await encryptDump("expected-expired-snapshot", ["--schema=app_private", `--snapshot=${snapshotSession.id}`]);
    } catch (error) {
      if (!(error instanceof BackupPipelineError) || error.diagnostics.source?.exitCode === 0) throw error;
      expiredSnapshotFailed = true;
    }
    if (!expiredSnapshotFailed || existsSync(join(temp, "expected-expired-snapshot.dump.gpg"))) {
      throw new Error("Expired exported snapshot was unexpectedly usable.");
    }
    for (const failure of [
      { label: "expected-pg-dump-failure", select: ["--schema=__bawean_missing__"], gpgArgs: [], failedStage: "source" },
      { label: "expected-gpg-failure", select: ["--schema=app_private"], gpgArgs: ["--invalid-backup-test-option"], failedStage: "encryption" },
    ]) {
      let rejected = false;
      try {
        await encryptDump(failure.label, failure.select, failure.gpgArgs);
      } catch (error) {
        if (!(error instanceof BackupPipelineError)) throw error;
        const stage = error.diagnostics[failure.failedStage];
        if (!stage || stage.exitCode === 0) throw new Error("Expected subprocess failure was not identified.");
        if (existsSync(join(temp, `${failure.label}.dump.gpg`)) ||
            existsSync(join(temp, `${failure.label}.dump.gpg.partial`))) {
          throw new Error("Failed subprocess left a backup artifact.");
        }
        rejected = true;
      }
      if (!rejected) throw new Error("Expected subprocess failure was not rejected.");
    }
  }
  run(["exec", container, "createdb", "-U", "postgres", restored]);
  for (const archive of encryptedArchives) {
    await decryptAndRestore(archive);
  }
  const after = inventory(restored);
  if (JSON.stringify(before.rows) !== JSON.stringify(after.rows)) throw new Error("Restored row inventory differs.");
  if (before.definitionsSha256 !== after.definitionsSha256 || before.objectCount !== after.objectCount ||
      before.effectiveRightsSha256 !== after.effectiveRightsSha256 ||
      before.columnRightsSha256 !== after.columnRightsSha256) {
    throw new Error("Restored catalog inventory differs.");
  }
  if (after.rows.menfess?.count !== 1 || after.rows.menfess_photo?.count !== 1 ||
      after.rows.generated_graphic?.count !== 1 || after.rows._prisma_migrations?.count !== 6) {
    throw new Error("Synthetic row counts were not restored as expected.");
  }
  if (query(restored, "SELECT to_regclass('storage.objects') IS NULL") !== "t") {
    throw new Error("Supabase-managed Storage metadata unexpectedly entered the app-only dump.");
  }
  const privileges = JSON.parse(query(restored, `SELECT json_build_object(
    'usage', has_schema_privilege('bawean_app', 'app_private', 'USAGE'),
    'create', has_schema_privilege('bawean_app', 'app_private', 'CREATE'),
    'menfessSelect', has_table_privilege('bawean_app', 'app_private.menfess', 'SELECT'),
    'graphicDelete', has_table_privilege('bawean_app', 'app_private.generated_graphic', 'DELETE'),
    'renderBucketSelect', has_table_privilege('bawean_app', 'app_private.graphic_render_bucket', 'SELECT'),
    'renderExecute', has_function_privilege('bawean_app', 'app_private.consume_graphic_render_limit(uuid)', 'EXECUTE'),
    'retentionExecute', has_function_privilege('bawean_app', 'app_private.run_retention_cleanup(integer)', 'EXECUTE')
  )::text`));
  if (!privileges.usage || privileges.create || !privileges.menfessSelect || privileges.graphicDelete ||
      privileges.renderBucketSelect || !privileges.renderExecute || privileges.retentionExecute) {
    throw new Error("Restored least-privilege matrix is incorrect.");
  }
  const functionResult = run(["exec", container, "psql", "-X", "-A", "-t", "-v", "ON_ERROR_STOP=1",
    "-U", "bawean_app", "-d", restored, "-c",
    `SELECT app_private.consume_graphic_render_limit('${userId}'::uuid)`]).toString("utf8").trim();
  if (functionResult !== "t") throw new Error("Restored runtime function is not callable.");

  console.log(JSON.stringify({
    result: "PASS", serverVersion: version, clientVersion, archives: archiveEvidence,
    appTableCount: Object.keys(after.rows).length - 1,
    appObjectCount: after.objectCount,
    expectedRows: { menfess: 1, menfessPhoto: 1, generatedGraphic: 1, prismaMigrations: 6 },
    dataAndCatalogMatch: true, storageObjectsExcluded: true, leastPrivilegeAndFunction: true,
    realSubprocessFailureTests: interactiveGpg ? "not run (interactive mode)" :
      "pg_dump, GPG, second-archive and expired-snapshot failures closed safely",
    temporaryDirectory: temp, gpgHome, stoppedContainer: container,
  }, null, 2));
} catch (error) {
  if (error instanceof BackupPipelineError) {
    console.error(`${error.message} ${JSON.stringify(error.diagnostics)}`);
  } else {
    console.error(error instanceof Error ? error.message : "Backup/restore smoke test failed.");
  }
  process.exitCode = 1;
} finally {
  if (started) {
    const result = spawnSync("docker", ["stop", container], { stdio: "ignore", env: childEnv });
    if (result.status !== 0) console.error("Could not stop the isolated synthetic test container.");
  }
}
