"use client";

import { useRef, useState } from "react";

type SavedGraphic = {
  id: string;
  menfessId: string;
  slideIndex: number;
  state: string;
  createdAt: string;
  expiresAt: string;
  held: boolean;
  lastErrorAt: string | null;
};
type BulkStatus = {
  jobId: string;
  total: number;
  deleted: number;
  held: number;
  failed: number;
  pending: number;
  completed: boolean;
};

async function readJson(response: Response) {
  const body = response.headers.get("content-type")?.includes("application/json")
    ? await response.json() as Record<string, unknown>
    : null;
  if (!response.ok) throw new Error(typeof body?.error === "string" ? body.error : `HTTP ${response.status}`);
  return body;
}

export function SavedGraphicManager({ persistenceEnabled }: { persistenceEnabled: boolean }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<SavedGraphic[]>([]);
  const [confirmation, setConfirmation] = useState("");
  const [bulk, setBulk] = useState<BulkStatus>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();

  async function refresh() {
    try {
      const body = await readJson(await fetch("/api/admin/graphics", { cache: "no-store" }));
      setItems((body?.items ?? []) as SavedGraphic[]);
      setError(undefined);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Daftar PNG belum tersedia."); }
  }

  async function advance(jobId: string) {
    setBusy(true);
    try {
      let previous = -1;
      for (let attempt = 0; attempt < 100; attempt += 1) {
        const body = await readJson(await fetch("/api/admin/graphics/bulk", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "advance", jobId }), cache: "no-store",
        }));
        const current = body as BulkStatus;
        setBulk(current);
        if (current.completed || current.pending <= 0 || current.deleted === previous) break;
        previous = current.deleted;
      }
      await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Bulk Delete belum selesai."); }
    finally { setBusy(false); }
  }

  async function startBulk() {
    if (!persistenceEnabled || busy || confirmation !== "HAPUS SEMUA PNG") return;
    setBusy(true);
    setError(undefined);
    try {
      const body = await readJson(await fetch("/api/admin/graphics/bulk", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "start", confirmation }), cache: "no-store",
      }));
      const jobId = body?.jobId;
      if (typeof jobId !== "string") throw new Error("Job penghapusan tidak valid.");
      setBulk({ jobId, total: Number(body?.candidates ?? 0) + Number(body?.held ?? 0),
        deleted: 0, failed: 0, held: Number(body?.held ?? 0),
        pending: Number(body?.candidates ?? 0), completed: Number(body?.candidates ?? 0) === 0 });
      setConfirmation("");
      await advance(jobId);
    } catch (reason) { setError(reason instanceof Error ? reason.message : "Bulk Delete belum dapat dimulai."); }
    finally { setBusy(false); }
  }

  async function removeOne(id: string) {
    if (!window.confirm("Hapus PNG tersimpan ini? Foto asli dan menfess tidak akan dihapus.")) return;
    setBusy(true);
    try {
      await readJson(await fetch(`/api/admin/graphics/${id}`, { method: "DELETE", cache: "no-store" }));
      await refresh();
    } catch (reason) { setError(reason instanceof Error ? reason.message : "PNG belum dapat dihapus."); }
    finally { setBusy(false); }
  }

  return <>
    <button type="button" onClick={() => { dialog.current?.showModal(); void refresh(); }} className="rounded-lg border border-bm-border bg-white px-3 py-2 text-xs font-bold text-bm-brand focus-visible:outline-2 focus-visible:outline-bm-brand">Kelola PNG tersimpan</button>
    <dialog ref={dialog} aria-labelledby="saved-graphic-title" className="fixed inset-0 z-50 m-auto max-h-[90svh] w-[min(96vw,800px)] overflow-y-auto rounded-2xl border border-bm-border bg-bm-cream p-5 text-bm-text shadow-2xl backdrop:bg-black/65">
      <div className="flex items-start justify-between gap-4">
        <div><h2 id="saved-graphic-title" className="text-xl font-extrabold text-bm-brand">PNG tersimpan</h2><p className="mt-1 text-sm text-bm-muted">Cleanup dimulai hari ke-27; unduhan berakhir hari ke-30. Legal hold menunda penghapusan dan kegagalan Storage dicoba ulang.</p></div>
        <button type="button" onClick={() => dialog.current?.close()} className="rounded-lg border border-bm-border bg-white px-3 py-2 text-sm font-bold">Tutup</button>
      </div>
      <button type="button" onClick={() => void refresh()} disabled={busy} className="mt-4 rounded-lg border border-bm-border bg-white px-3 py-2 text-xs font-bold disabled:opacity-50">Muat ulang</button>
      {error ? <p role="alert" className="mt-3 rounded-lg bg-red-50 p-3 text-sm text-red-800">{error}</p> : null}
      <ul className="mt-4 max-h-72 space-y-2 overflow-y-auto" aria-label="Daftar PNG tersimpan terbaru">
        {items.map((item) => <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-bm-border bg-white p-3 text-xs">
          <span>Slide {item.slideIndex + 1} · {item.menfessId.slice(0, 8)} · {item.held ? "LEGAL HOLD" : item.state} · Kedaluwarsa {new Date(item.expiresAt).toLocaleDateString("id-ID")}</span>
          <span className="flex gap-2"><a href={`/api/admin/graphics/${item.id}`} className="font-bold text-bm-brand underline">Unduh</a><button type="button" disabled={busy || item.held} onClick={() => void removeOne(item.id)} className="font-bold text-red-700 underline disabled:opacity-40">Hapus</button></span>
        </li>)}
      </ul>
      <section className="mt-6 rounded-xl border border-red-200 bg-white p-4" aria-labelledby="bulk-delete-title">
        <h3 id="bulk-delete-title" className="font-bold text-red-800">Hapus Semua Hasil Generate</h3>
        <p className="mt-1 text-xs">Hanya PNG yang memenuhi syarat dalam snapshot saat tombol ditekan. Legal hold dikecualikan. Menfess, foto pengirim, log moderasi, dan referensi publikasi tidak disentuh.</p>
        <label htmlFor="bulk-confirmation" className="mt-3 block text-xs font-semibold">Ketik HAPUS SEMUA PNG untuk konfirmasi</label>
        <input id="bulk-confirmation" value={confirmation} onChange={(event) => setConfirmation(event.target.value)} autoComplete="off" className="mt-1 w-full rounded-lg border border-bm-border px-3 py-2 text-sm focus-visible:outline-2 focus-visible:outline-bm-brand" />
        <button type="button" onClick={() => void startBulk()} disabled={!persistenceEnabled || busy || confirmation !== "HAPUS SEMUA PNG"} className="mt-3 rounded-lg bg-red-700 px-4 py-2 text-xs font-bold text-white disabled:opacity-40">Hapus PNG yang memenuhi syarat</button>
        {!persistenceEnabled ? <p role="status" className="mt-2 text-xs text-bm-muted">Bulk Delete belum diaktifkan. Penghapusan satu PNG dan cleanup terjadwal tetap tersedia untuk pemulihan.</p> : null}
        {bulk ? <div role="status" className="mt-3 text-xs">Snapshot {bulk.total} · Berhasil {bulk.deleted} · Legal hold {bulk.held} · Gagal {bulk.failed} · Tertunda {bulk.pending}{bulk.completed ? " · Selesai" : " · Berjalan"}
          {bulk.failed || (!bulk.completed && bulk.pending) ? <button type="button" disabled={busy} onClick={() => void advance(bulk.jobId)} className="ml-2 font-bold text-bm-brand underline disabled:opacity-40">Coba lanjutkan</button> : null}
        </div> : null}
      </section>
    </dialog>
  </>;
}
