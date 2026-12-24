"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import type { Route } from "next";

type Period = "all" | "month";
type Donor = { rank: number; name: string; total: number };
type Board = { period: Period; month: string | null; top3: Donor[]; top10: Donor[]; stats: { total: number; donationCount: number; donorCount: number }; recent: Array<{ name: string; amount: number; donatedAt: string }> };
const rupiah = (value: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value);

export function DonationLeaderboard({ compact = false }: { compact?: boolean }) {
  const [period, setPeriod] = useState<Period>("all");
  const [board, setBoard] = useState<Board | null>(null);
  const [error, setError] = useState(false);
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    fetch(`/api/public/donations?period=${period}`, { signal: controller.signal, cache: "no-store" })
      .then(async (response) => { if (!response.ok) throw new Error("Leaderboard unavailable"); return response.json() as Promise<Board>; })
      .then((data) => { if (!controller.signal.aborted) { setBoard(data); setError(false); } })
      .catch(() => { if (!controller.signal.aborted) setError(true); });
    return () => controller.abort();
  }, [period, attempt]);

  const visibleBoard = board?.period === period && !error ? board : null;
  const podium = visibleBoard ? [2, 1, 3].map((rank) => visibleBoard.top3.find((donor) => donor.rank === rank)).filter((donor): donor is Donor => Boolean(donor)) : [];
  const maximum = Math.max(...podium.map((donor) => donor.total), 1);
  const tone: Record<number, string> = { 1: "border-[#d9b66a] bg-[#fff7e4] text-[#76521b]", 2: "border-[#b8c4c5] bg-[#f3f6f5] text-[#4d6664]", 3: "border-[#c99b78] bg-[#fbf0e8] text-[#855b3f]" };

  return <section aria-labelledby="donation-board-title" className="rounded-[24px] bg-white p-5 shadow-sm sm:p-6 md:p-10">
    <p className="text-xs font-bold tracking-wide text-bm-gold">DUKUNGAN KOMUNITAS</p>
    <h2 id="donation-board-title" className="mt-2 text-2xl font-extrabold text-bm-brand sm:text-3xl">Teman Kopi Admin</h2>
    <p className="mt-2 max-w-3xl text-sm leading-6 text-bm-muted">Hanya donasi yang memenuhi kebijakan publikasi yang ditampilkan; transaksi lama tetap mengikuti persetujuan terverifikasi. Dukungan tidak memengaruhi moderasi menfess.</p>
    <div className="mt-6 flex flex-wrap gap-2" role="group" aria-label="Periode leaderboard">
      {([ ["all", "Sepanjang waktu"], ["month", "Bulan ini (WIB)"] ] as const).map(([value, label]) => <button key={value} type="button" aria-pressed={period === value} disabled={period === value} onClick={() => { setError(false); setPeriod(value); }} className="min-h-11 rounded-xl border border-bm-border px-4 py-2 text-sm font-semibold text-bm-brand transition-all duration-200 hover:border-bm-brand hover:bg-bm-mint active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bm-brand disabled:cursor-default disabled:border-bm-brand disabled:bg-bm-brand disabled:text-white">{label}</button>)}
    </div>
    {error ? <div role="alert" className="mt-6 rounded-xl border border-red-200 bg-red-50 p-4 text-sm text-red-800">Data donatur belum tersedia. <button type="button" onClick={() => { setError(false); setBoard(null); setAttempt((value) => value + 1); }} className="ml-2 font-bold underline underline-offset-2 focus-visible:outline-2">Coba lagi</button></div> : !visibleBoard ? <div role="status" aria-label="Memuat leaderboard" className="mt-6 animate-pulse space-y-4"><div className="h-24 rounded-2xl bg-bm-mint" /><div className="h-40 rounded-2xl bg-bm-mint" /><span className="sr-only">Memuat leaderboard…</span></div> : <>
      {podium.length ? <div className="mt-8" aria-label="Podium tiga donatur teratas"><div className="grid grid-cols-3 items-end gap-2 sm:gap-4">{podium.map((donor) => <div key={donor.rank} className="min-w-0 text-center"><div className="mb-2 min-w-0 rounded-xl px-1 py-2 transition-transform duration-200 hover:-translate-y-1 sm:px-2"><span aria-hidden="true" className="text-xl sm:text-2xl">{donor.rank === 1 ? "🥇" : donor.rank === 2 ? "🥈" : "🥉"}</span><p className="mt-1 break-words text-xs font-bold text-bm-brand sm:text-sm">{donor.name}</p><p className="mt-1 break-words text-[11px] font-semibold text-bm-muted sm:text-sm">{rupiah(donor.total)}</p></div><div role="img" aria-label={`Peringkat ${donor.rank}, ${donor.name}, ${rupiah(donor.total)}`} style={{ height: `${Math.max(64, Math.round(180 * donor.total / maximum))}px` }} className={`flex items-start justify-center rounded-t-2xl border-2 border-b-0 pt-4 text-lg font-extrabold shadow-sm transition-all duration-200 hover:-translate-y-1 hover:shadow-lg sm:text-2xl ${tone[donor.rank]}`}>#{donor.rank}</div></div>)}</div></div> : <div className="mt-7 rounded-2xl border border-dashed border-bm-border bg-bm-page p-7 text-center"><p className="font-bold text-bm-brand">Belum ada teman ngopi di periode ini.</p><p className="mt-2 text-sm text-bm-muted">Jadilah yang pertama memberi dukungan sukarela.</p></div>}
      <dl className="mt-7 grid gap-3 sm:grid-cols-3" aria-label="Statistik komunitas">{([ ["Total donasi", rupiah(visibleBoard.stats.total)], ["Donatur", visibleBoard.stats.donorCount.toLocaleString("id-ID")], ["Transaksi", visibleBoard.stats.donationCount.toLocaleString("id-ID")] ] as const).map(([label, value]) => <div key={label} className="min-w-0 rounded-2xl border border-bm-border bg-bm-page p-4 transition-all duration-200 hover:border-bm-brand hover:shadow-sm"><dt className="text-xs font-semibold text-bm-muted">{label}</dt><dd className="mt-2 break-words text-lg font-extrabold text-bm-brand">{value}</dd></div>)}</dl>
      {!compact ? <><h3 className="mt-8 text-lg font-bold text-bm-brand">Peringkat lainnya</h3><ol className="mt-2 divide-y divide-bm-border" aria-label="Sepuluh donatur teratas">{visibleBoard.top10.filter((item) => item.rank > 3).map((item) => <li key={item.rank} className="flex flex-wrap items-center justify-between gap-2 rounded-lg px-2 py-3 text-sm transition-colors duration-200 hover:bg-bm-mint"><span className="min-w-0 break-words text-bm-brand"><strong className="mr-3">#{item.rank}</strong>{item.name}</span><strong className="text-bm-brand">{rupiah(item.total)}</strong></li>)}</ol><h3 className="mt-8 text-lg font-bold text-bm-brand">Donasi publik terbaru</h3>{visibleBoard.recent.length ? <ol className="mt-2 divide-y divide-bm-border">{visibleBoard.recent.map((item, index) => <li key={`${item.donatedAt}-${index}`} className="flex flex-wrap justify-between gap-2 px-2 py-3 text-sm transition-colors duration-200 hover:bg-bm-mint"><span className="break-words">{item.name}</span><span className="font-semibold text-bm-brand">{rupiah(item.amount)}</span></li>)}</ol> : <p className="mt-2 text-sm text-bm-muted">Belum ada donasi publik terbaru.</p>}</> : null}
    </>}
    <div className="mt-7 flex flex-col gap-3 sm:flex-row sm:items-center sm:gap-4">
      {compact && visibleBoard ? <Link href={"/donatur" as Route} className="inline-flex min-h-12 w-full items-center justify-center rounded-xl border border-bm-brand bg-white px-5 py-3 text-center font-bold text-bm-brand transition-all duration-200 hover:bg-bm-mint hover:shadow-sm active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bm-brand sm:w-auto">Lihat semua donatur</Link> : null}
      <Link href={"/donatur/dukung" as Route} className="inline-flex min-h-12 w-full items-center justify-center rounded-xl border border-bm-accent bg-bm-accent px-5 py-3 text-center font-bold text-bm-brand transition-all duration-200 hover:bg-[#eec984] hover:shadow-md active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bm-brand sm:w-auto">Dukung via Saweria</Link>
    </div>
  </section>;
}
