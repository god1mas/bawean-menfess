import { createHash } from "node:crypto";
import { existsSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Transform } from "node:stream";
import { encryptBackupStream } from "../test/backup-stream-pipeline.mjs";

const ARCHIVES = Object.freeze([
  { label: "application", selector: "--schema=app_private" },
  { label: "migration-history", selector: "--table=public._prisma_migrations" },
]);

function byteMeter() {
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

export async function createSharedSnapshotArchives({
  outputDir, snapshotSession, makeDumpStage, makeGpgStage,
  beforeArchive = async () => {}, timeoutMs = 600_000,
}) {
  const results = [];
  let closed = false;
  try {
    const snapshot = await snapshotSession.open();
    if (!/^[0-9A-Fa-f]{8}-[0-9A-Fa-f]{8}-[0-9]+$/u.test(snapshot)) {
      throw new Error("Exporter returned an invalid PostgreSQL snapshot identifier.");
    }
    for (const archive of ARCHIVES) {
      await snapshotSession.assertAlive();
      await beforeArchive(archive.label);
      await snapshotSession.assertAlive();
      const path = join(outputDir, `${archive.label}.dump.gpg`);
      if (existsSync(path) || existsSync(`${path}.partial`)) {
        throw new Error("Archive path exists; refusing overwrite.");
      }
      const source = makeDumpStage(snapshot, archive.selector);
      let encryption;
      try {
        encryption = makeGpgStage(`${path}.partial`);
      } catch (error) {
        source.child.kill();
        await source.done;
        throw error;
      }
      const meter = byteMeter();
      const encrypted = await encryptBackupStream({
        source, encryption, archivePath: path, transforms: [meter.stream], timeoutMs,
      });
      const plaintext = meter.result();
      results.push({ label: archive.label, path, encryptedBytes: encrypted.bytes,
        encryptedSha256: encrypted.sha256, plaintextBytes: plaintext.bytes,
        plaintextSha256: plaintext.sha256 });
      if (plaintext.bytes === 0) throw new Error("PostgreSQL dump produced zero bytes.");
    }
    await snapshotSession.assertAlive();
    await snapshotSession.close();
    closed = true;
    const manifest = {
      state: "PENDING_ISOLATED_RESTORE",
      createdAt: new Date().toISOString(),
      archives: results.map(({ label, encryptedBytes, encryptedSha256, plaintextBytes, plaintextSha256 }) =>
        ({ label, encryptedBytes, encryptedSha256, plaintextBytes, plaintextSha256 })),
    };
    writeFileSync(join(outputDir, "ARCHIVE_SET_PENDING_RESTORE.json"),
      `${JSON.stringify(manifest, null, 2)}\n`, { flag: "wx", mode: 0o600 });
    return { results, manifest };
  } catch (error) {
    if (!closed) {
      try { await snapshotSession.close(); } catch { /* Preserve the original error. */ }
    }
    // A lone successful archive from a failed two-archive run is not a set.
    for (const { path } of results) {
      if (existsSync(path)) renameSync(path, `${path}.incomplete`);
    }
    throw error;
  }
}
