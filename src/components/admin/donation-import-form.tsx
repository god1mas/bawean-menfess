"use client";

import { useRef, useState } from "react";

type PreviewRow = { row: number; transactionId: string; amountRaw: number; donatedAt: string; hasEmail: boolean; displayName: string };
const maxBytes = 128 * 1024;

export function DonationImportForm() {
  const [csv, setCsv] = useState("");
  const [preview, setPreview] = useState<PreviewRow[] | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const lock = useRef(false);

  async function readFile(file: File | undefined) {
    setPreview(null); setConfirmed(false); setMessage(""); setCsv("");
    if (!file) return;
    if (file.size > maxBytes) { setMessage("CSV maksimal 128 KiB."); return; }
    setCsv(await file.text());
  }

  async function submit(mode: "PREVIEW" | "IMPORT") {
    if (lock.current || !csv || mode === "IMPORT" && (!confirmed || !preview)) return;
    lock.current = true; setBusy(true); setMessage("");
    try {
      const response = await fetch("/api/admin/donations/import", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ csv, mode, confirmed: mode === "IMPORT" && confirmed }),
      });
      const result = await response.json() as { error?: string; row?: number; rows?: PreviewRow[]; summary?: { created: number; duplicates: number; total: number } };
      if (!response.ok) throw new Error(`${result.error ?? "Impor gagal."}${result.row ? ` Baris ${result.row}.` : ""}`);
      if (mode === "PREVIEW") { setPreview(result.rows ?? []); setMessage(`Pratinjau ${result.rows?.length ?? 0} baris valid. Periksa sebelum impor.`); }
      else { setMessage(`${result.summary?.created ?? 0} dibuat, ${result.summary?.duplicates ?? 0} duplikat dilewati.`); setCsv(""); setPreview(null); setConfirmed(false); }
    } catch (error) { setMessage(error instanceof Error ? error.message : "Impor gagal."); }
    finally { lock.current = false; setBusy(false); }
  }

  return <section aria-labelledby="import-heading" className="mt-8 rounded-xl bg-white p-5">
    <h2 id="import-heading" className="text-xl font-bold text-bm-brand">Impor donasi historis</h2>
    <p className="mt-2 text-sm text-bm-muted">Hanya CSV sintetis saat pengujian. Maksimal 100 transaksi / 128 KiB. Semua donasi lama tampil sebagai Hamba Allah; email tidak ditampilkan dan tidak disimpan mentah.</p>
    <a href="/templates/donasi-historis.csv" download className="mt-2 inline-block font-semibold text-bm-brand underline">Unduh template CSV</a>
    <label className="mt-4 block text-sm font-semibold">Pilih berkas CSV<input type="file" accept=".csv,text/csv" onChange={(event) => void readFile(event.target.files?.[0])} className="mt-2 block w-full" /></label>
    <button type="button" disabled={busy || !csv} onClick={() => void submit("PREVIEW")} className="mt-4 rounded-lg bg-bm-brand px-4 py-2 font-bold text-white disabled:opacity-50">Validasi & pratinjau</button>
    {preview ? <div className="mt-5"><p className="font-semibold">{preview.length} baris siap diimpor</p><div className="mt-2 max-h-64 overflow-auto rounded-lg border"><table className="w-full min-w-[580px] text-left text-sm"><thead><tr><th className="p-2">Baris</th><th className="p-2">ID transaksi</th><th className="p-2">Nominal bruto</th><th className="p-2">Tanggal</th><th className="p-2">Identitas</th></tr></thead><tbody>{preview.map((row) => <tr key={row.row} className="border-t"><td className="p-2">{row.row}</td><td className="p-2">{row.transactionId}</td><td className="p-2">{row.amountRaw}</td><td className="p-2">{row.donatedAt}</td><td className="p-2">Hamba Allah{row.hasEmail ? " (HMAC)" : " (per transaksi)"}</td></tr>)}</tbody></table></div>
      <label className="mt-4 flex gap-2 text-sm"><input type="checkbox" checked={confirmed} onChange={(event) => setConfirmed(event.target.checked)} /><span>Saya telah memeriksa pratinjau dan hanya mengimpor data historis yang berwenang.</span></label>
      <button type="button" disabled={busy || !confirmed} onClick={() => void submit("IMPORT")} className="mt-3 rounded-lg bg-bm-brand px-4 py-2 font-bold text-white disabled:opacity-50">Konfirmasi impor</button>
    </div> : null}
    {message ? <p role="status" className="mt-3 text-sm">{message}</p> : null}
  </section>;
}
