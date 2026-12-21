"use client";

import { useRef, useState } from "react";
import { siteConfig } from "@/config/site";

export function DonationConsentForm() {
  const busy = useRef(false);
  const [email, setEmail] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState(false);

  async function createCode() {
    if (busy.current) return;
    busy.current = true;
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/public/donations/consent", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }), cache: "no-store",
      });
      const result = await response.json();
      if (!response.ok || typeof result.code !== "string") throw new Error("Kode belum dapat dibuat. Periksa email atau coba lagi nanti.");
      setCode(result.code);
    } catch {
      setError("Kode belum dapat dibuat. Periksa email atau coba lagi nanti.");
    } finally {
      busy.current = false;
      setLoading(false);
    }
  }

  return (
    <div className="mt-7 space-y-6 text-sm text-bm-brand">
      <div className="rounded-2xl border border-bm-border p-5">
        <h2 className="text-lg font-bold">Bersedia tampil di daftar donatur?</h2>
        <p className="mt-2 leading-6 text-bm-muted">Jika ya, masukkan email yang sama dengan yang akan dipakai di Saweria. Email hanya diproses menjadi digest privat; donasi tetap menunggu verifikasi manual admin.</p>
        {code ? (
          <div className="mt-5 space-y-3">
            <p>Salin kode ini dan tempelkan pada pesan donasi Saweria. Kode berlaku dua jam dan hanya sekali pakai.</p>
            <output className="block break-all rounded-lg bg-bm-mint p-3 font-mono" aria-label="Kode persetujuan">{code}</output>
            <button type="button" onClick={async () => { try { await navigator.clipboard.writeText(code); setCopied(true); } catch { setError("Gagal menyalin; salin kode secara manual."); } }} className="rounded-lg bg-bm-brand px-4 py-3 font-bold text-white focus-visible:outline-2 focus-visible:outline-offset-2">{copied ? "Tersalin" : "Salin kode"}</button>
            <a href={siteConfig.supportUrl} target="_blank" rel="noopener noreferrer" className="ml-3 inline-block rounded-lg bg-bm-accent px-4 py-3 font-bold focus-visible:outline-2 focus-visible:outline-offset-2">Lanjut ke Saweria</a>
            <p className="text-bm-muted">Admin akan mencocokkan kode dan ID transaksi di dashboard resmi Saweria. Tanpa bukti yang valid, donasi tidak dipublikasikan.</p>
          </div>
        ) : (
          <form className="mt-5 flex flex-col gap-3" onSubmit={(event) => { event.preventDefault(); void createCode(); }}>
            <label htmlFor="donation-email" className="font-semibold">Email Saweria</label>
            <input id="donation-email" type="email" required maxLength={254} autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} className="rounded-lg border border-bm-border p-3" />
            <button type="submit" disabled={loading} className="rounded-lg bg-bm-brand px-4 py-3 font-bold text-white disabled:opacity-60">{loading ? "Membuat kode…" : "Ya, buat kode persetujuan"}</button>
          </form>
        )}
      </div>
      <div className="rounded-2xl border border-bm-border p-5">
        <h2 className="text-lg font-bold">Tidak ingin tampil?</h2>
        <p className="mt-2 leading-6 text-bm-muted">Kamu tetap boleh berdonasi tanpa kode. Donasi tidak akan masuk leaderboard.</p>
        <a href={siteConfig.supportUrl} target="_blank" rel="noopener noreferrer" className="mt-4 inline-block rounded-lg border border-bm-brand px-4 py-3 font-bold focus-visible:outline-2 focus-visible:outline-offset-2">Donasi privat tanpa kode</a>
      </div>
      {error ? <p role="alert" className="text-red-700">{error}</p> : null}
    </div>
  );
}
