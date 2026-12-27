import { spawnSync } from "node:child_process";
import { readFileSync, readdirSync } from "node:fs";
import { createServer } from "node:net";
import pg from "pg";
import { randomBytes, randomUUID } from "node:crypto";
import { bootstrapFirstAdmin } from "../admin/bootstrap-core.mjs";

const { Client } = pg;
const containerName = `bawean-menfess-postgres-test-${process.pid}`;
const databaseName = "bawean_d1_test";
const bulkDatabaseName = "bawean_bulk_test";
const bootstrapDatabaseName = "bawean_admin_bootstrap_test";
const playwrightDatabaseName = "bawean_playwright_test";
const runPlaywright = process.argv.includes("--playwright");

function run(command, args, options = {}) {
  const result = spawnSync(command, args, {
    cwd: process.cwd(),
    encoding: "utf8",
    stdio: options.inherit ? "inherit" : "pipe",
    env: options.env ?? process.env,
  });

  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(
      `${command} failed${result.stderr ? `: ${result.stderr.trim()}` : ""}`,
    );
  }

  return result.stdout?.trim() ?? "";
}

function wait(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

async function availableLocalPort() {
  const server = createServer();
  await new Promise((resolve, reject) => server.once("error", reject).listen(0, "127.0.0.1", resolve));
  const address = server.address();
  if (!address || typeof address === "string") throw new Error("No local test port available.");
  await new Promise((resolve) => server.close(resolve));
  return address.port;
}

async function waitForPublishedPostgres(port) {
  for (let attempt = 0; attempt < 30; attempt += 1) {
    const probe = new Client({
      host: "127.0.0.1", port, user: "postgres", database: "postgres",
      connectionTimeoutMillis: 1000,
    });
    try {
      await probe.connect();
      await probe.query("SELECT 1");
      return;
    } catch (error) {
      if (error?.code !== "57P03" && error?.code !== "ECONNREFUSED" &&
          error?.code !== "ECONNRESET" && error?.code !== "ETIMEDOUT") throw error;
      if (attempt === 29) throw new Error("Disposable PostgreSQL port did not become ready.");
      wait(500);
    } finally {
      await probe.end().catch(() => undefined);
    }
  }
}

async function provision(port) {
  const admin = new Client({
    host: "127.0.0.1",
    port,
    user: "postgres",
    database: "postgres",
  });
  await admin.connect();
  await admin.query(`
    CREATE ROLE anon NOLOGIN;
    CREATE ROLE authenticated NOLOGIN;
    CREATE ROLE service_role NOLOGIN;
    CREATE ROLE bawean_app LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOINHERIT;
  `);
  await admin.query(`CREATE DATABASE ${databaseName}`);
  await admin.query(`CREATE DATABASE ${bulkDatabaseName}`);
  await admin.query(`CREATE DATABASE ${bootstrapDatabaseName}`);
  if (runPlaywright) await admin.query(`CREATE DATABASE ${playwrightDatabaseName}`);
  await admin.end();

  for (const name of [databaseName, bulkDatabaseName, bootstrapDatabaseName, ...(runPlaywright ? [playwrightDatabaseName] : [])]) {
    const owner = new Client({
      host: "127.0.0.1",
      port,
      user: "postgres",
      database: name,
    });
    await owner.connect();
    await owner.query(
      readFileSync(
        "prisma/migrations/20261021130000_initial_schema/migration.sql",
        "utf8",
      ),
    );
    await owner.query(`
      CREATE TABLE public._prisma_migrations (
        id varchar(36) PRIMARY KEY,
        checksum varchar(64) NOT NULL,
        finished_at timestamptz,
        migration_name varchar(255) NOT NULL,
        logs text,
        rolled_back_at timestamptz,
        started_at timestamptz NOT NULL DEFAULT now(),
        applied_steps_count integer NOT NULL DEFAULT 0
      );
      GRANT ALL ON TABLE public._prisma_migrations
        TO anon, authenticated, service_role, bawean_app;
    `);
    if (name === databaseName || name === bulkDatabaseName || name === playwrightDatabaseName) {
      const migrations = readdirSync("prisma/migrations", {
        withFileTypes: true,
      })
        .filter((entry) => entry.isDirectory())
        .map((entry) => entry.name)
        .sort();

      const initial = "20261021130000_initial_schema";

      if (migrations[0] !== initial) {
        throw new Error("Unexpected initial migration.");
      }

      for (const migration of migrations.slice(1)) {
        await owner.query(
          readFileSync(
            `prisma/migrations/${migration}/migration.sql`,
            "utf8",
          ),
        );
        console.log(`PASS: ${name} applied ${migration}`);
      }

      await owner.query(`
        INSERT INTO app_private.category (slug, label, sort_order, updated_at)
        VALUES
          ('confess', 'Confess', 1, clock_timestamp()),
          ('curhat', 'Curhat', 2, clock_timestamp()),
          ('ask-bm', 'Ask BM', 3, clock_timestamp()),
          ('connect', 'Connect', 4, clock_timestamp()),
          ('discuss', 'Discuss', 5, clock_timestamp());
      `);
    }
    await owner.end();
  }
}

async function main() {
  let started = false;

  try {
    run("docker", [
      "run",
      "--detach",
      "--rm",
      "--name",
      containerName,
      "--env",
      "POSTGRES_HOST_AUTH_METHOD=trust",
      "--publish",
      "127.0.0.1::5432",
      "postgres:17-alpine",
    ]);
    started = true;

    for (let attempt = 0; attempt < 60; attempt += 1) {
      const ready = spawnSync(
        "docker",
        ["exec", containerName, "pg_isready", "-U", "postgres"],
        { stdio: "ignore" },
      );
      if (ready.status === 0) break;
      if (attempt === 59) throw new Error("PostgreSQL 17 did not become ready.");
      wait(500);
    }

    const mapping = run("docker", ["port", containerName, "5432/tcp"]);
    const port = Number.parseInt(mapping.split(":").at(-1), 10);
    if (!Number.isInteger(port)) throw new Error("Docker did not return a port.");

    await waitForPublishedPostgres(port);
    await provision(port);

    const ownerUrl = `postgresql://postgres@127.0.0.1:${port}/${databaseName}`;
    const runtimeUrl = `postgresql://bawean_app@127.0.0.1:${port}/${databaseName}`;
    const childEnvironment = { ...process.env };
    for (const key of Object.keys(childEnvironment)) {
      if (
        /^(DATABASE_URL|DIRECT_URL|POSTGRES|PGHOST|PGPORT|PGUSER|PGPASSWORD|PGDATABASE|SUPABASE|VERCEL|BETTER_AUTH_SECRET|TRACKING_.*_KEY_V1|RATE_LIMIT_IDENTIFIER_HMAC_KEY_V1|SAWERIA_|DONOR_|BOOTSTRAP_TEST_)/iu.test(
          key,
        )
      ) {
        delete childEnvironment[key];
      }
    }
    Object.assign(childEnvironment, {
      BETTER_AUTH_SECRET: randomBytes(32).toString("base64url"),
      BETTER_AUTH_URL: "http://localhost:3000",
      DIRECT_URL: ownerUrl,
      DATABASE_URL: runtimeUrl,
      POSTGRES_TEST_OWNER_URL: ownerUrl,
      BULK_TEST_OWNER_URL: `postgresql://postgres@127.0.0.1:${port}/${bulkDatabaseName}`,
      BULK_TEST_RUNTIME_URL: `postgresql://bawean_app@127.0.0.1:${port}/${bulkDatabaseName}`,
      BOOTSTRAP_TEST_OWNER_URL: `postgresql://postgres@127.0.0.1:${port}/${bootstrapDatabaseName}`,
      BOOTSTRAP_TEST_RUNTIME_URL: `postgresql://bawean_app@127.0.0.1:${port}/${bootstrapDatabaseName}`,
      TRACKING_CODE_HMAC_KEY_V1: randomBytes(32).toString("base64url"),
      TRACKING_URL_HMAC_KEY_V1: randomBytes(32).toString("base64url"),
      RATE_LIMIT_IDENTIFIER_HMAC_KEY_V1: randomBytes(32).toString("base64url"),
      DONOR_IDENTITY_SECRET: randomBytes(32).toString("base64url"),
      DONOR_CONSENT_SECRET: randomBytes(32).toString("base64url"),
      SAWERIA_STREAMING_KEY: randomBytes(32).toString("base64url"),
      SAWERIA_WEBHOOK_ENABLED: "false",
      NODE_ENV: "test",
    });

    run(
      process.execPath,
      [
        "node_modules/vitest/vitest.mjs",
        "run",
        "--config",
        "vitest.postgres.config.mts",
      ],
      { inherit: true, env: childEnvironment },
    );

    if (runPlaywright) {
      const e2ePort = await availableLocalPort();
      const testEmail = `playwright-${randomUUID()}@example.invalid`;
      const testPassword = `Isolated-${randomBytes(32).toString("base64url")}`;
      const playwrightOwnerUrl = `postgresql://postgres@127.0.0.1:${port}/${playwrightDatabaseName}`;
      const playwrightRuntimeUrl = `postgresql://bawean_app@127.0.0.1:${port}/${playwrightDatabaseName}`;
      const setup = new Client({ connectionString: playwrightOwnerUrl });
      await setup.connect();
      try {
        await bootstrapFirstAdmin(setup, {
          name: "Isolated Playwright Administrator", email: testEmail, password: testPassword,
        });
        await setup.query(`
          INSERT INTO app_private.menfess (
            category_id, message, tracking_code_digest, tracking_code_key_version,
            tracking_url_digest, tracking_url_key_version, updated_at
          ) VALUES (
            (SELECT id FROM app_private.category WHERE slug = 'confess'),
            $1, $2, 1, $3, 1, clock_timestamp()
          )
        `, ["Isolated administrator graphic preview", randomBytes(32), randomBytes(32)]);
      } finally { await setup.end(); }
      run(
        process.execPath,
        ["node_modules/@playwright/test/cli.js", "test", "--workers=2", ...(process.argv.includes("--donation-only") ? ["tests/e2e/donation-leaderboard.spec.ts"] : [])],
        {
          inherit: true,
          env: {
            ...childEnvironment, NODE_ENV: "development",
            BETTER_AUTH_URL: `http://127.0.0.1:${e2ePort}`,
            BAWEAN_E2E_PORT: String(e2ePort),
            DATABASE_URL: playwrightRuntimeUrl,
            DIRECT_URL: playwrightOwnerUrl,
            BAWEAN_DISPOSABLE_DB: "1",
            BAWEAN_TEST_ADMIN_EMAIL: testEmail,
            BAWEAN_TEST_ADMIN_PASSWORD: testPassword,
          },
        },
      );
    }
  } finally {
    if (started) {
      spawnSync("docker", ["stop", containerName], { stdio: "ignore" });
    }
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : "Integration test failed.");
  process.exitCode = 1;
});
