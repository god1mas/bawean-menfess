"use client";

import { useRef, useState } from "react";

export function DonationReviewForm() {
  const [saweriaId, setSaweriaId] = useState("");
  const [code, setCode] = useState("");
  const [action, setAction] = useState<"PUBLIC" | "PRIVATE" | "REJECT" | "HIDE" | "UNHIDE">("PUBLIC");
  const [verified, setVerified] = useState(false);
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (lock.current || !verified) return;
    lock.current = true;
    setBusy(true);
    setMessage("");
    try {
      const response = await fetch("/api/admin/donations/review", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ saweriaId, action, code: action === "PUBLIC" ? code : undefined, dashboardVerified: true }),
      });
      if (!response.ok) throw new Error();
      setMessage(({ PUBLIC: "Donasi disetujui untuk publikasi.", PRIVATE: "Donasi disimpan privat.", REJECT: "Publikasi donasi ditolak.", HIDE: "Donasi disembunyikan.", UNHIDE: "Visibilitas donasi dipulihkan." })[action]);
      setSaweriaId(""); setCode(""); setVerified(false);
    } catch {
      setMessage("Verifikasi gagal. Periksa kembali transaksi dan kode di dashboard resmi Saweria.");
    } finally { lock.current = false; setBusy(false); }
  }
  return <form onSubmit={(event) => void submit(event)} className="mt-6 space-y-4 rounded-xl bg-white p-6">
    <label className="block font-semibold">ID transaksi Saweria<input required type="text" value={saweriaId} onChange={(event) => setSaweriaId(event.target.value)} className="mt-2 block w-full rounded-lg border p-3" /></label>
    <label className="block font-semibold">Keputusan<select value={action} onChange={(event) => { setAction(event.target.value as typeof action); setVerified(false); }} className="mt-2 block w-full rounded-lg border p-3"><option value="PUBLIC">Publikasi dengan consent</option><option value="PRIVATE">Simpan privat</option><option value="REJECT">Tolak publikasi</option><option value="HIDE">Sembunyikan</option><option value="UNHIDE">Pulihkan visibilitas</option></select></label>
    {action === "PUBLIC" ? <label className="block font-semibold">Kode persetujuan<input required type="text" autoComplete="off" value={code} onChange={(event) => setCode(event.target.value)} className="mt-2 block w-full rounded-lg border p-3" /></label> : null}
    <label className="flex gap-2"><input required type="checkbox" checked={verified} onChange={(event) => setVerified(event.target.checked)} /><span>Saya sudah mencocokkan ID transaksi{action === "PUBLIC" ? " dan kode persetujuan" : ""} pada dashboard resmi Saweria.</span></label>
    <button type="submit" disabled={busy || !verified} className="rounded-lg bg-bm-brand px-5 py-3 font-bold text-white disabled:opacity-50">{busy ? "Menyimpan…" : "Simpan keputusan"}</button>
    {message ? <p role="status">{message}</p> : null}
  </form>;
}
