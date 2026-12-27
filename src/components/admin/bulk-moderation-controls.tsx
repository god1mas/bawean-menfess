"use client";

import { useEffect, useRef, useState } from "react";

type Action = "APPROVE" | "PUBLISH";
type Preview = { token: string; count: number; action: Action; expiresAt: string };
function ActionIcon({ action }: { action: Action }) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="shrink-0">
    {action === "PUBLISH" ? <><circle cx="12" cy="12" r="9" /><path d="m8 12 3 3 5-6" /></> : <><path d="m3 12 4 4 9-9" /><path d="m12 16 9-9" /></>}
  </svg>;
}
async function request(body: object) {
  const response = await fetch("/api/admin/moderation/bulk", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), cache: "no-store" });
  const result = await response.json().catch(() => ({ error: "Respons server tidak valid." }));
  if (!response.ok) throw new Error(result.error ?? "Aksi massal belum dapat disimpan.");
  return result;
}

export function BulkModerationControls({ status, pending, approved, disabled, onCommitted, onBusyChange }: {
  status: string; pending: number; approved: number; disabled: boolean;
  onCommitted: () => Promise<void>; onBusyChange: (busy: boolean) => void;
}) {
  const [preview, setPreview] = useState<Preview>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [notice, setNotice] = useState<string>();
  const inFlight = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const trigger = useRef<HTMLElement | null>(null);
  useEffect(() => { if (preview && !dialog.current?.open) dialog.current?.showModal(); }, [preview]);
  function cancel() {
    if (inFlight.current) return;
    dialog.current?.close(); setPreview(undefined); setError(undefined); trigger.current?.focus();
  }
  async function run(action: Action, execute = false) {
    if (inFlight.current) return;
    inFlight.current = true; setBusy(true); onBusyChange(true); setError(undefined); setNotice(undefined);
    if (!execute) trigger.current = document.activeElement as HTMLElement;
    try {
      if (!execute) {
        const result = await request({ phase: "preview", action });
        setPreview(result.preview);
      } else if (preview) {
        const { result } = await request({ phase: "execute", token: preview.token });
        dialog.current?.close(); setPreview(undefined); trigger.current?.focus();
        setNotice(`${result.count} menfess ${result.action === "APPROVE" ? "disetujui" : "ditandai dipublikasikan"}${result.replayed ? " (request yang sama sudah diproses)" : ""}.`);
        try { await onCommitted(); } catch { setError("Aksi berhasil disimpan, tetapi daftar belum dapat dimuat ulang. Muat ulang sebelum tindakan berikutnya."); }
      }
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Aksi massal belum dapat diproses."); }
    finally { inFlight.current = false; setBusy(false); onBusyChange(false); }
  }
  const button = "inline-flex min-h-11 items-center justify-center gap-2 rounded-xl border border-bm-brand px-4 py-3 text-sm font-bold text-bm-brand transition-all duration-200 hover:bg-bm-mint active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bm-brand disabled:cursor-not-allowed disabled:opacity-50";
  return <div className="mt-4 space-y-3">
    <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap">
      {status === "PENDING" ? <button type="button" className={button} disabled={disabled || busy || !pending} onClick={() => void run("APPROVE")}><ActionIcon action="APPROVE" />{busy ? "Memproses…" : `Tandai Semua Disetujui (${pending})`}</button> : null}
      {status === "APPROVED" ? <button type="button" className={button} disabled={disabled || busy || !approved} onClick={() => void run("PUBLISH")}><ActionIcon action="PUBLISH" />{busy ? "Memproses…" : `Tandai Semua Dipublikasikan (${approved})`}</button> : null}
    </div>
    {notice ? <p role="status" className="rounded-xl bg-bm-mint p-3 text-sm text-bm-brand">{notice}</p> : null}
    {error && !preview ? <p role="alert" className="rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
    {preview ? <dialog ref={dialog} aria-labelledby="bulk-confirm-title" aria-describedby="bulk-confirm-description" onCancel={(event) => { event.preventDefault(); cancel(); }} className="m-auto max-h-[90svh] w-[min(92vw,36rem)] overflow-y-auto rounded-[22px] border border-bm-border bg-white p-6 text-bm-text shadow-2xl backdrop:bg-bm-deep/60">
      <h2 id="bulk-confirm-title" className="text-xl font-extrabold text-bm-brand">{preview.action === "APPROVE" ? "Setujui semua menfess?" : "Tandai semua sebagai dipublikasikan?"}</h2>
      <div id="bulk-confirm-description" className="mt-3 space-y-3 text-sm leading-6 text-bm-muted">
        <p>{preview.action === "APPROVE" ? `Sebanyak ${preview.count} menfess yang menunggu moderasi akan ditandai sebagai disetujui. Pastikan seluruh menfess tersebut telah diperiksa.` : `Sebanyak ${preview.count} menfess yang telah disetujui akan ditandai sebagai dipublikasikan. Pastikan seluruh menfess tersebut benar-benar sudah dipublikasikan.`}</p>
        <p>Mencakup seluruh target dalam preview, termasuk di luar halaman pagination aktif dan filter pencarian saat ini. Kiriman baru setelah preview tidak disertakan. Preview berlaku dua menit.</p>
        {preview.action === "PUBLISH" ? <p>Ini hanya menandai status internal, tanpa mengunggah ke Instagram. Foto pengirim akan masuk antrean penghapusan sesuai alur publikasi existing. Unduh foto yang diperlukan sebelum melanjutkan.</p> : null}
      </div>
      {error ? <p role="alert" className="mt-4 rounded-xl bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
      <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:justify-end">
        <button autoFocus type="button" className={button} disabled={busy} onClick={cancel}>Batal</button>
        <button type="button" className={`${button} bg-bm-brand text-white hover:bg-bm-deep`} disabled={busy || !preview.count} onClick={() => void run(preview.action, true)}>{busy ? "Menyimpan…" : preview.action === "APPROVE" ? `Setujui ${preview.count} menfess` : `Tandai ${preview.count} dipublikasikan`}</button>
      </div>
    </dialog> : null}
  </div>;
}
