import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, existsSync, renameSync, statSync, unlinkSync } from "node:fs";
import { pipeline } from "node:stream/promises";

const MAX_STDERR_BYTES = 4096;

function safeStderrCategory(stderr) {
  // Never emit subprocess stderr verbatim: libpq/GPG diagnostics can include
  // connection details, object names, or other private information.
  if (/certificate verify failed|certificate validation failed/iu.test(stderr)) return "TLS_CERTIFICATE";
  if (/connection refused|could not connect|timeout expired|timed out/iu.test(stderr)) return "CONNECTION";
  if (/password authentication failed|no password supplied/iu.test(stderr)) return "AUTHENTICATION";
  if (/permission denied/iu.test(stderr)) return "PERMISSION";
  if (/pinentry|canceled|cancelled|no passphrase/iu.test(stderr)) return "GPG_PINENTRY";
  if (/invalid option|unrecognized option/iu.test(stderr)) return "INVALID_OPTION";
  return stderr.length ? "OTHER_REDACTED" : "NONE";
}

export function startBackupStage(label, command, args, env, stdio) {
  const child = spawn(command, args, { env, stdio, windowsHide: true });
  let captured = "";
  let stderrBytes = 0;
  let spawnError = null;
  let inputError = null;
  child.stdin?.on("error", (error) => {
    // A child can exit before a credential or archive input pipe drains.
    // Record only an error code; never propagate input bytes or raw messages.
    inputError = error.code ?? "INPUT_STREAM_ERROR";
  });
  child.stderr?.on("data", (chunk) => {
    stderrBytes += chunk.length;
    if (Buffer.byteLength(captured) < MAX_STDERR_BYTES) {
      captured += chunk.toString("utf8", 0, Math.max(0, MAX_STDERR_BYTES - Buffer.byteLength(captured)));
    }
  });
  const done = new Promise((resolve) => {
    child.once("error", (error) => { spawnError = error.code ?? "SPAWN_ERROR"; });
    child.once("close", (exitCode, signal) => resolve({
      label, exitCode, signal, spawnError, inputError,
      stderrCategory: safeStderrCategory(captured),
      stderrBytes, stderrTruncated: stderrBytes > MAX_STDERR_BYTES,
    }));
  });
  return { child, done };
}

export class BackupPipelineError extends Error {
  constructor(diagnostics) {
    super("Encrypted backup pipeline failed; no completed archive was retained.");
    this.name = "BackupPipelineError";
    this.diagnostics = diagnostics;
  }
}

export async function encryptBackupStream({ source, encryption, archivePath, transforms = [], timeoutMs = 600_000 }) {
  const partialPath = `${archivePath}.partial`;
  if (existsSync(archivePath) || existsSync(partialPath)) {
    source.child.kill();
    encryption.child.kill();
    throw new Error("Completed backup output path already exists; refusing to overwrite it.");
  }
  if (!source.child.stdout || !encryption.child.stdin) {
    source.child.kill();
    encryption.child.kill();
    throw new Error("Backup pipeline requires source stdout and encryption stdin pipes.");
  }

  let timedOut = false;
  let pipeError = null;
  let pipeSettled = false;
  const pipe = pipeline(source.child.stdout, ...transforms, encryption.child.stdin)
    .then(() => { pipeSettled = true; }, (error) => {
      pipeSettled = true;
      pipeError = error.code ?? error.name ?? "STREAM_ERROR";
      source.child.kill();
      encryption.child.kill();
    });
  const processes = Promise.all([source.done, encryption.done, pipe]);
  let timeout;
  const deadline = new Promise((resolve) => {
    timeout = setTimeout(() => {
      timedOut = true;
      source.child.kill();
      encryption.child.kill();
      resolve(null);
    }, timeoutMs);
  });
  let stages = await Promise.race([processes, deadline]);
  clearTimeout(timeout);
  if (!stages) {
    let graceTimer;
    stages = await Promise.race([
      processes,
      new Promise((resolve) => { graceTimer = setTimeout(() => resolve(null), 5_000); }),
    ]);
    clearTimeout(graceTimer);
  }

  const diagnostics = {
    source: stages?.[0] ?? null,
    encryption: stages?.[1] ?? null,
    streamError: pipeError,
    streamSettled: pipeSettled,
    timedOut,
  };
  const succeeded = stages && !timedOut && !pipeError &&
    stages[0].exitCode === 0 && !stages[0].signal && !stages[0].spawnError && !stages[0].inputError &&
    stages[1].exitCode === 0 && !stages[1].signal && !stages[1].spawnError && !stages[1].inputError &&
    existsSync(partialPath) && statSync(partialPath).size > 0;
  if (!succeeded) {
    try {
      if (existsSync(partialPath)) unlinkSync(partialPath);
    } catch {
      diagnostics.partialRetained = true;
    }
    throw new BackupPipelineError(diagnostics);
  }
  // Verify the partial file before publishing the final .gpg name. A crash
  // cannot leave an unverified archive that appears completed.
  const bytes = statSync(partialPath).size;
  const hash = createHash("sha256");
  try {
    for await (const chunk of createReadStream(partialPath)) hash.update(chunk);
  } catch (error) {
    if (existsSync(partialPath)) unlinkSync(partialPath);
    throw error;
  }
  const sha256 = hash.digest("hex");
  renameSync(partialPath, archivePath);
  return { bytes, sha256, diagnostics };
}
