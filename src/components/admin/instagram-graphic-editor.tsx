"use client";

import { useEffect, useRef, useState } from "react";
import { createPngZip } from "@/lib/png-zip";

type PhotoOptions = { show: boolean; scale: number; horizontal: number; vertical: number };
type Slide = { blob: Blob; url: string };

const defaultPhoto: PhotoOptions = { show: true, scale: 1, horizontal: 0, vertical: 0 };

function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}

export function InstagramGraphicEditor({
  id, version, message, category, status, hasPhoto, persistenceEnabled, onClose,
}: {
  id: string;
  version: number;
  message: string;
  category: string;
  status: "PENDING" | "APPROVED" | "REJECTED" | "PUBLISHED";
  hasPhoto: boolean;
  persistenceEnabled: boolean;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const controller = useRef<AbortController | null>(null);
  const busy = useRef(false);
  const revision = useRef(0);
  const slidesRef = useRef<Slide[]>([]);
  const [draft, setDraft] = useState(message);
  const [photo, setPhoto] = useState<PhotoOptions>(defaultPhoto);
  const [slides, setSlides] = useState<Slide[]>([]);
  const [index, setIndex] = useState(0);
  const [dirty, setDirty] = useState(true);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string>();
  const [saveNotice, setSaveNotice] = useState<string>();

  useEffect(() => {
    const current = dialog.current;
    current?.showModal();
    return () => {
      controller.current?.abort();
      for (const slide of slidesRef.current) URL.revokeObjectURL(slide.url);
      current?.close();
    };
  }, []);

  function replaceSlides(next: Slide[]) {
    for (const slide of slidesRef.current) URL.revokeObjectURL(slide.url);
    slidesRef.current = next;
    setSlides(next);
    setIndex(0);
  }

  async function requestSlide(slideIndex: number, mode: "preview" | "download", signal: AbortSignal) {
    const response = await fetch(`/api/admin/moderation/${id}/graphic`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ draft, expectedVersion: version, slideIndex, mode, photo }),
      cache: "no-store",
      signal,
    });
    if (!response.ok) {
      const content = response.headers.get("content-type") ?? "";
      const body = content.includes("application/json")
        ? (await response.json()) as { error?: string }
        : null;
      throw new Error(body?.error ?? `Gagal membuat grafis (HTTP ${response.status}).`);
    }
    const count = Number(response.headers.get("X-Graphic-Slide-Count"));
    if (!Number.isInteger(count) || count < 1 || count > 12) throw new Error("Jumlah slide tidak valid.");
    return { blob: await response.blob(), count };
  }

  async function generate() {
    if (busy.current) return;
    const submittedRevision = revision.current;
    busy.current = true;
    setLoading(true);
    setError(undefined);
    controller.current?.abort();
    const active = new AbortController();
    controller.current = active;
    const next: Slide[] = [];
    try {
      const first = await requestSlide(0, "preview", active.signal);
      next.push({ blob: first.blob, url: URL.createObjectURL(first.blob) });
      for (let slideIndex = 1; slideIndex < first.count; slideIndex += 1) {
        const result = await requestSlide(slideIndex, "preview", active.signal);
        if (result.count !== first.count) throw new Error("Jumlah slide berubah selama proses.");
        next.push({ blob: result.blob, url: URL.createObjectURL(result.blob) });
      }
      replaceSlides(next);
      setDirty(revision.current !== submittedRevision);
    } catch (reason) {
      for (const slide of next) URL.revokeObjectURL(slide.url);
      if (!active.signal.aborted) setError(reason instanceof Error ? reason.message : "Grafis belum dapat dibuat.");
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }

  async function download(all: boolean) {
    if (busy.current || dirty || !slides.length) return;
    busy.current = true;
    setLoading(true);
    setError(undefined);
    const active = new AbortController();
    controller.current = active;
    try {
      const indexes = all ? slides.map((_, position) => position) : [index];
      const output: Array<{ name: string; bytes: Uint8Array }> = [];
      for (const slideIndex of indexes) {
        const result = await requestSlide(slideIndex, "download", active.signal);
        if (result.count !== slides.length) throw new Error("Grafis berubah; buat ulang sebelum mengunduh.");
        output.push({
          name: `menfess-slide-${String(slideIndex + 1).padStart(2, "0")}.png`,
          bytes: new Uint8Array(await result.blob.arrayBuffer()),
        });
      }
      if (all) saveBlob(createPngZip(output), `menfess-${id}.zip`);
      else saveBlob(new Blob([Uint8Array.from(output[0]!.bytes)], { type: "image/png" }), `menfess-${id}-slide-${index + 1}.png`);
    } catch (reason) {
      if (!active.signal.aborted) setError(reason instanceof Error ? reason.message : "Unduhan belum dapat dibuat.");
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }

  async function save() {
    if (!persistenceEnabled || busy.current || dirty || !slides.length || status !== "APPROVED") return;
    busy.current = true;
    setLoading(true);
    setError(undefined);
    setSaveNotice(undefined);
    const active = new AbortController();
    controller.current = active;
    try {
      const response = await fetch(`/api/admin/moderation/${id}/graphic/save`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ draft, expectedVersion: version, photo }),
        cache: "no-store",
        signal: active.signal,
      });
      const body = response.headers.get("content-type")?.includes("application/json")
        ? await response.json() as { error?: string; count?: number }
        : null;
      if (!response.ok) throw new Error(body?.error ?? `Gagal menyimpan PNG (HTTP ${response.status}).`);
      setSaveNotice(`${body?.count ?? slides.length} PNG tersimpan privat. Unduhan berakhir hari ke-30; cleanup dimulai hari ke-27.`);
    } catch (reason) {
      if (!active.signal.aborted) setError(reason instanceof Error ? reason.message : "Grafis belum dapat disimpan.");
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }

  function changePhoto<K extends keyof PhotoOptions>(key: K, value: PhotoOptions[K]) {
    setPhoto((current) => ({ ...current, [key]: value }));
    revision.current += 1;
    setDirty(true);
  }

  return (
    <dialog
      ref={dialog}
      aria-labelledby="graphic-editor-title"
      onCancel={onClose}
      className="fixed inset-0 z-50 m-auto max-h-[94svh] w-[min(96vw,1020px)] overflow-y-auto rounded-2xl border border-bm-border bg-[#f7f2e9] p-4 text-bm-text shadow-2xl backdrop:bg-black/65 md:p-6"
    >
      <div className="flex items-start justify-between gap-4">
        <div>
          <p className="text-xs font-bold uppercase tracking-[0.15em] text-bm-gold">{category}</p>
          <h2 id="graphic-editor-title" className="mt-1 text-xl font-extrabold text-bm-brand">Edit / Generate Post</h2>
          <p className="mt-1 text-xs text-bm-muted">Draf grafis tidak mengubah pesan asli. Publikasi Instagram tetap manual.</p>
        </div>
        <button type="button" onClick={onClose} className="rounded-lg border border-bm-border bg-white px-3 py-2 text-sm font-bold text-bm-brand focus-visible:outline-2 focus-visible:outline-bm-brand">Tutup</button>
      </div>
      <div className="mt-5 grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
        <div className="space-y-4">
          <label className="block text-sm font-bold text-bm-brand" htmlFor="graphic-draft">
            Teks grafis
            <textarea
              id="graphic-draft" value={draft} rows={12} maxLength={1000}
              onChange={(event) => { setDraft(event.target.value); revision.current += 1; setDirty(true); }}
              className="mt-2 w-full resize-y rounded-xl border border-bm-border bg-white p-3 text-sm font-normal leading-6 text-bm-text focus-visible:outline-2 focus-visible:outline-bm-brand"
            />
          </label>
          <button type="button" onClick={() => { setDraft(message); revision.current += 1; setDirty(true); }} className="rounded-lg border border-bm-border bg-white px-3 py-2 text-xs font-bold text-bm-brand focus-visible:outline-2 focus-visible:outline-bm-brand">Kembalikan teks asli</button>
          {hasPhoto ? (
            <fieldset className="space-y-3 rounded-xl border border-bm-border bg-white p-4">
              <legend className="px-1 text-sm font-bold text-bm-brand">Pengaturan foto</legend>
              <label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={photo.show} onChange={(event) => changePhoto("show", event.target.checked)} /> Sertakan foto pada slide pertama</label>
              <label className="block text-xs">Ukuran foto
                <input type="range" min="0.5" max="1" step="0.05" value={photo.scale} onChange={(event) => changePhoto("scale", Number(event.target.value))} className="mt-1 w-full" disabled={!photo.show} />
              </label>
              <label className="block text-xs">Posisi horizontal
                <input type="range" min="-1" max="1" step="0.1" value={photo.horizontal} onChange={(event) => changePhoto("horizontal", Number(event.target.value))} className="mt-1 w-full" disabled={!photo.show} />
              </label>
              <label className="block text-xs">Posisi vertikal
                <input type="range" min="-1" max="1" step="0.1" value={photo.vertical} onChange={(event) => changePhoto("vertical", Number(event.target.value))} className="mt-1 w-full" disabled={!photo.show} />
              </label>
            </fieldset>
          ) : null}
          <button type="button" onClick={() => void generate()} disabled={loading || !draft.trim()} className="w-full rounded-xl bg-bm-brand px-4 py-3 text-sm font-bold text-white hover:bg-bm-deep disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bm-brand">{slides.length ? "Buat ulang grafis" : "Generate Post"}</button>
          {dirty && slides.length ? <p role="status" className="text-xs font-semibold text-amber-800">Pratinjau lama; buat ulang untuk melihat perubahan.</p> : null}
          {status !== "APPROVED" ? <p className="rounded-lg bg-amber-50 p-3 text-xs text-amber-900">Pratinjau tersedia, tetapi unduhan hanya untuk kiriman berstatus Disetujui.</p> : null}
          {error ? <p role="alert" className="rounded-lg bg-red-50 p-3 text-xs text-red-800">{error}</p> : null}
          {saveNotice ? <p role="status" className="rounded-lg bg-green-50 p-3 text-xs text-green-900">{saveNotice}</p> : null}
          {loading ? <p role="status" className="text-xs text-bm-muted">Memproses grafis…</p> : null}
        </div>
        <div className="space-y-3">
          {slides.length ? (
            <>
              {/* Final PNG bytes are used for preview; the private image URL never reaches public Storage. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={slides[index]!.url} alt={`Pratinjau grafis slide ${index + 1} dari ${slides.length}`} className="mx-auto w-full max-w-[420px] rounded-lg shadow-lg" />
              <div className="flex items-center justify-between gap-3 text-sm font-semibold text-bm-brand">
                <button type="button" onClick={() => setIndex((value) => Math.max(0, value - 1))} disabled={index === 0} className="rounded-lg border border-bm-border bg-white px-3 py-2 disabled:opacity-40">Sebelumnya</button>
                <span aria-live="polite">{index + 1}/{slides.length}</span>
                <button type="button" onClick={() => setIndex((value) => Math.min(slides.length - 1, value + 1))} disabled={index === slides.length - 1} className="rounded-lg border border-bm-border bg-white px-3 py-2 disabled:opacity-40">Berikutnya</button>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <button type="button" disabled={loading || dirty || status !== "APPROVED"} onClick={() => void download(false)} className="rounded-lg border border-bm-border bg-white px-3 py-2 text-xs font-bold text-bm-brand disabled:opacity-40">Unduh PNG ini</button>
                <button type="button" disabled={loading || dirty || status !== "APPROVED"} onClick={() => void download(true)} className="rounded-lg border border-bm-border bg-white px-3 py-2 text-xs font-bold text-bm-brand disabled:opacity-40">Unduh semua ZIP</button>
              </div>
              <button type="button" disabled={!persistenceEnabled || loading || dirty || status !== "APPROVED"} onClick={() => void save()} className="w-full rounded-lg bg-bm-brand px-3 py-2 text-xs font-bold text-white disabled:opacity-40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bm-brand">Generate &amp; Save privat</button>
              {!persistenceEnabled ? <p role="status" className="text-xs text-bm-muted">Penyimpanan privat belum diaktifkan; unduhan PNG dan ZIP tetap tersedia.</p> : null}
            </>
          ) : <p className="grid min-h-72 place-items-center rounded-xl border border-dashed border-bm-border bg-white p-6 text-center text-sm text-bm-muted">Buat grafis untuk melihat pratinjau setiap slide.</p>}
        </div>
      </div>
    </dialog>
  );
}
