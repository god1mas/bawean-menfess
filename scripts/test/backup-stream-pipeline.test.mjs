import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { existsSync, mkdtempSync, readdirSync, rmdirSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { createSharedSnapshotArchives } from "../backup/shared-snapshot-runner.mjs";
import { BackupPipelineError, encryptBackupStream, startBackupStage } from "./backup-stream-pipeline.mjs";

const temp = mkdtempSync(join(tmpdir(), "bawean-stream-failure-"));
const env = Object.fromEntries(Object.entries(process.env).filter(([key]) =>
  /^(PATH|PATHEXT|SYSTEMROOT|WINDIR|COMSPEC|TEMP|TMP|USERPROFILE|APPDATA|LOCALAPPDATA|HOME)$/iu.test(key)));
const node = process.execPath;

async function expectFailure(sourceCode, destinationCode, timeoutMs = 10_000) {
  const archive = join(temp, `${randomUUID()}.gpg`);
  const source = startBackupStage("pg_dump", node, ["-e", sourceCode], env, ["ignore", "pipe", "pipe"]);
  const destination = startBackupStage("gpg", node, ["-e", destinationCode, `${archive}.partial`],
    env, ["pipe", "ignore", "pipe"]);
  let diagnostic;
  await assert.rejects(encryptBackupStream({ source, encryption: destination, archivePath: archive, timeoutMs }),
    (error) => {
      assert.ok(error instanceof BackupPipelineError);
      diagnostic = error.diagnostics;
      return true;
    });
  assert.equal(existsSync(archive), false);
  assert.equal(existsSync(`${archive}.partial`), false);
  assert.equal(JSON.stringify(diagnostic).includes("synthetic-private-marker"), false);
  return diagnostic;
}

test("nonzero pg_dump fails closed even when encryption exits successfully", async () => {
  const diagnostic = await expectFailure(
    "process.stdout.write('synthetic');process.stderr.write('synthetic-private-marker');process.exitCode=17",
    "const fs=require('fs');const out=fs.createWriteStream(process.argv[1]);process.stdin.pipe(out)",
  );
  assert.equal(diagnostic.source.exitCode, 17);
  assert.equal(diagnostic.encryption.exitCode, 0);
  assert.equal(diagnostic.source.stderrCategory, "OTHER_REDACTED");
});

test("nonzero encryption fails closed and removes partial output", async () => {
  const diagnostic = await expectFailure(
    "process.stdout.write('synthetic')",
    "const fs=require('fs');fs.writeFileSync(process.argv[1],'partial');process.stderr.write('synthetic-private-marker');process.exit(19)",
  );
  assert.equal(diagnostic.encryption.exitCode, 19);
  assert.equal(diagnostic.encryption.stderrCategory, "OTHER_REDACTED");
});

test("early stream consumer closure fails closed", async () => {
  const diagnostic = await expectFailure(
    "const b=Buffer.alloc(65536);for(let i=0;i<200;i++)process.stdout.write(b)",
    "process.stdin.once('data',()=>process.exit(23))",
  );
  assert.ok(diagnostic.streamError || diagnostic.encryption.exitCode !== 0);
});

test("deadline terminates stalled children and leaves no final archive", async () => {
  const diagnostic = await expectFailure(
    "setTimeout(()=>{},30000)",
    "process.stdin.resume();setTimeout(()=>{},30000)", 250,
  );
  assert.equal(diagnostic.timedOut, true);
});

test("zero-byte source quarantines even a completed encrypted file", async () => {
  const directory = mkdtempSync(join(temp, "empty-dump-"));
  let closed = false;
  await assert.rejects(createSharedSnapshotArchives({
    outputDir: directory,
    snapshotSession: {
      open: async () => "00000001-00000002-1",
      assertAlive: async () => {},
      close: async () => { closed = true; },
    },
    makeDumpStage: () => startBackupStage("pg_dump", node, ["-e", ""], env, ["ignore", "pipe", "pipe"]),
    makeGpgStage: (path) => startBackupStage("gpg", node, ["-e",
      "const fs=require('fs');process.stdin.resume();process.stdin.on('end',()=>fs.writeFileSync(process.argv[1],'synthetic-ciphertext'))", path],
    env, ["pipe", "ignore", "pipe"]),
  }), /zero bytes/u);
  assert.equal(closed, true);
  assert.equal(existsSync(join(directory, "application.dump.gpg")), false);
  assert.equal(existsSync(join(directory, "ARCHIVE_SET_PENDING_RESTORE.json")), false);
  const incomplete = join(directory, "application.dump.gpg.incomplete");
  assert.equal(existsSync(incomplete), true);
  unlinkSync(incomplete);
  rmdirSync(directory);
});

test.after(() => {
  // This directory was created by this test and contains no user artifacts.
  assert.deepEqual(readdirSync(temp), []);
  rmdirSync(temp);
});
