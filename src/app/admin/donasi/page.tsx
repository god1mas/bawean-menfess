import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAdminAuthorization } from "@/lib/admin-auth";
import { DonationReviewForm } from "@/components/admin/donation-review-form";
import { Suspense } from "react";
import type { Metadata } from "next";
import { prisma } from "@/lib/prisma";
import { getDonationAdminDashboard, parseDonationAdminFilters } from "@/lib/donations/admin-dashboard";
import { DonationImportForm } from "@/components/admin/donation-import-form";

export const metadata: Metadata = { title: "Verifikasi donasi — Bawean Menfess", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function DonationReviewPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  return <Suspense fallback={<main className="grid min-h-svh place-items-center" role="status">Memuat verifikasi donasi…</main>}><AuthorizedReview searchParams={searchParams} /></Suspense>;
}

async function AuthorizedReview({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const auth = await getAdminAuthorization(await headers());
  if (auth.kind !== "authorized") redirect("/admin/login");
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(await searchParams)) if (typeof value === "string") params.set(key, value);
  const filters = parseDonationAdminFilters(params);
  const dashboard = await getDonationAdminDashboard(prisma, filters);
  const rupiah = (value: number) => new Intl.NumberFormat("id-ID", { style: "currency", currency: "IDR", maximumFractionDigits: 0 }).format(value);
  const pageHref = (page: number) => { const next = new URLSearchParams(params); next.set("page", String(page)); return `/admin/donasi?${next.toString()}`; };
  return <main className="mx-auto min-h-svh max-w-6xl bg-bm-admin-shell px-5 py-10">
    <a href="/admin" className="font-bold text-bm-brand underline">Kembali ke moderasi</a>
    <h1 className="mt-5 text-2xl font-extrabold text-bm-brand">Donatur</h1>
    <p className="mt-3 text-bm-muted">Data berikut hanya untuk admin. Publikasi manual V1 tetap memerlukan pencocokan transaksi dan kode persetujuan di dashboard resmi Saweria. V2 mengikuti gate publikasi yang terpisah.</p>
    <section aria-label="Statistik donasi" className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      {[["Nominal bruto", rupiah(dashboard.stats.amountRaw)], ["Donatur", dashboard.stats.donorCount], ["Transaksi", dashboard.stats.transactionCount], ["Dipublikasi", dashboard.stats.statuses.PUBLIC ?? 0]].map(([label, value]) => <div key={label} className="rounded-xl bg-white p-5"><p className="text-sm text-bm-muted">{label}</p><p className="mt-1 text-xl font-bold text-bm-brand">{value}</p></div>)}
    </section>
    <section aria-label="Status publikasi" className="mt-3 flex flex-wrap gap-3 text-sm text-bm-muted">{["PENDING", "PUBLIC", "PRIVATE", "LEGACY_ANONYMOUS"].map((status) => <span key={status}>{status}: {dashboard.stats.statuses[status] ?? 0}</span>)}</section>
    <form method="get" className="mt-6 grid gap-3 rounded-xl bg-white p-5 sm:grid-cols-2 lg:grid-cols-5">
      <label className="text-sm font-semibold">Nama atau ID publik<input name="q" defaultValue={filters.search} maxLength={120} className="mt-1 w-full rounded-lg border p-2" /></label>
      <label className="text-sm font-semibold">Periode<select name="period" defaultValue={filters.period} className="mt-1 w-full rounded-lg border p-2"><option value="all">Semua</option><option value="month">Bulan ini (WIB)</option></select></label>
      <label className="text-sm font-semibold">Sumber<select name="source" defaultValue={filters.source} className="mt-1 w-full rounded-lg border p-2"><option value="all">Semua</option><option value="SAWERIA_WEBHOOK">Saweria</option><option value="LEGACY_IMPORT">Historis</option></select></label>
      <label className="text-sm font-semibold">Status<select name="visibility" defaultValue={filters.visibility} className="mt-1 w-full rounded-lg border p-2"><option value="all">Semua</option>{["PENDING", "PUBLIC", "PRIVATE", "LEGACY_ANONYMOUS"].map((status) => <option key={status} value={status}>{status}</option>)}</select></label>
      <button className="self-end rounded-lg bg-bm-brand px-4 py-2 font-bold text-white focus-visible:outline-2">Terapkan</button>
    </form>
    <section aria-label="Transaksi donasi" className="mt-6 space-y-3">
      {dashboard.rows.length === 0 ? <p className="rounded-xl bg-white p-5">Belum ada transaksi untuk filter ini.</p> : dashboard.rows.map((row) => <article key={row.transactionId} className="rounded-xl bg-white p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2"><h2 className="font-bold text-bm-brand">{row.displayName} · {rupiah(row.amountRaw)}</h2><span className="text-xs text-bm-muted">{row.visibility}{row.isHidden ? " · disembunyikan" : ""}</span></div>
        <dl className="mt-3 grid gap-x-5 gap-y-2 text-sm sm:grid-cols-2">
          <div><dt className="font-semibold">ID transaksi</dt><dd className="break-all">{row.transactionId}</dd></div>
          <div><dt className="font-semibold">ID publik</dt><dd className="break-all">{row.publicId}</dd></div>
          <div><dt className="font-semibold">Tanggal</dt><dd>{new Intl.DateTimeFormat("id-ID", { timeZone: "Asia/Jakarta", dateStyle: "medium", timeStyle: "short" }).format(new Date(row.donatedAt))} WIB</dd></div>
          <div><dt className="font-semibold">Sumber / kebijakan / consent</dt><dd>{row.source} / V{row.publicationPolicyVersion} / {row.consentStatus}</dd></div>
        </dl>
        {row.message ? <div className="mt-3 rounded-lg bg-bm-admin-shell p-3 text-sm"><p className="font-semibold">Pesan privat</p><p className="whitespace-pre-wrap break-words">{row.message}</p></div> : null}
      </article>)}
    </section>
    <nav aria-label="Halaman donasi" className="mt-5 flex items-center justify-between gap-3">{filters.page > 1 ? <a href={pageHref(filters.page - 1)} className="font-semibold underline">Sebelumnya</a> : <span />}<span>Halaman {filters.page} dari {dashboard.pageCount}</span>{filters.page < dashboard.pageCount ? <a href={pageHref(filters.page + 1)} className="font-semibold underline">Berikutnya</a> : <span />}</nav>
    <section className="mt-8"><h2 className="text-xl font-bold text-bm-brand">Verifikasi publikasi</h2><DonationReviewForm /></section>
    <DonationImportForm />
  </main>;
}
