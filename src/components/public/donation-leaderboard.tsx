"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { Route } from "next";

type Board = { period: "all" | "month"; month: string | null; top3: Array<{ rank: number; name: string; total: number }>; top10: Array<{ rank: number; name: string; total: number }>; stats: { total: number; donationCount: number; donorCount: number }; recent: Array<{ name: string; amount: number; donatedAt: string }> };
const rupiah = (value: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value);

export function DonationLeaderboard({ compact = false }: { compact?: boolean }) {
  const [period, setPeriod] = useState<"all" | "month">("all");
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/public/donations?period=${period}`, { signal: controller.signal, cache: "no-store" }).then(async (response) => {
      if (!response.ok) throw new Error();
      return response.json() as Promise<Board>;
    }).then((data) => { setBoard(data); setError(false); }).catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [period]);
  return <section aria-labelledby="donation-board-title" className="rounded-[24px] bg-white p-6 md:p-10">
    <p className="text-xs font-bold text-bm-gold">DUKUNGAN KOMUNITAS</p>
    <h2 id="donation-board-title" className="mt-2 text-2xl font-extrabold text-bm-brand">Teman Kopi Admin</h2>
    <p className="mt-2 text-sm text-bm-muted">Hanya donasi yang memenuhi kebijakan publikasi yang ditampilkan; transaksi lama tetap mengikuti persetujuan terverifikasi. Dukungan tidak memengaruhi moderasi menfess.</p>
    <div className="mt-5 flex gap-2" role="group" aria-label="Periode leaderboard">
      <button type="button" aria-pressed={period === "all"} onClick={() => setPeriod("all")} className="rounded-lg border px-4 py-2 aria-pressed:bg-bm-brand aria-pressed:text-white">Sepanjang waktu</button>
      <button type="button" aria-pressed={period === "month"} onClick={() => setPeriod("month")} className="rounded-lg border px-4 py-2 aria-pressed:bg-bm-brand aria-pressed:text-white">Bulan ini (WIB)</button>
    </div>
    {error ? <p role="alert" className="mt-6 text-red-700">Data donatur belum tersedia.</p> : !board || board.period !== period ? <p role="status" className="mt-6">Memuat leaderboard…</p> : <>
      <div className="mt-6 grid gap-3 sm:grid-cols-3" aria-label="Podium tiga donatur teratas">{board.top3.map((item) => <div key={item.rank} className="rounded-xl bg-bm-mint p-4"><p className="font-bold text-bm-brand">#{item.rank} {item.name}</p><p className="mt-1 text-sm">{rupiah(item.total)}</p></div>)}</div>
      <p className="mt-5 text-sm text-bm-muted">{board.stats.donorCount} donatur · {board.stats.donationCount} donasi · {rupiah(board.stats.total)}</p>
      {!compact ? <><ol className="mt-5 divide-y divide-bm-border" aria-label="Sepuluh donatur teratas">{board.top10.map((item) => <li key={item.rank} className="flex justify-between gap-3 py-3"><span>#{item.rank} {item.name}</span><strong>{rupiah(item.total)}</strong></li>)}</ol><h3 className="mt-6 font-bold text-bm-brand">Donasi publik terbaru</h3><ol className="mt-2 divide-y divide-bm-border">{board.recent.map((item, index) => <li key={`${item.donatedAt}-${index}`} className="flex justify-between gap-3 py-2"><span>{item.name}</span><span>{rupiah(item.amount)}</span></li>)}</ol></> : <Link href={"/donatur" as Route} className="mt-5 inline-block font-bold text-bm-brand underline">Lihat semua donatur</Link>}
    </>}
    <Link href={"/donatur/dukung" as Route} className="mt-6 inline-block rounded-xl bg-bm-accent px-5 py-3 font-bold text-bm-brand">Dukung via Saweria</Link>
  </section>;
}
