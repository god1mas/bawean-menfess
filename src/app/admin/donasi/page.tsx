import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { getAdminAuthorization } from "@/lib/admin-auth";
import { DonationReviewForm } from "@/components/admin/donation-review-form";
import { Suspense } from "react";
import type { Metadata } from "next";

export const metadata: Metadata = { title: "Verifikasi donasi — Bawean Menfess", robots: { index: false, follow: false }, referrer: "no-referrer" };

export default function DonationReviewPage() {
  return <Suspense fallback={<main className="grid min-h-svh place-items-center" role="status">Memuat verifikasi donasi…</main>}><AuthorizedReview /></Suspense>;
}

async function AuthorizedReview() {
  const auth = await getAdminAuthorization(await headers());
  if (auth.kind !== "authorized") redirect("/admin/login");
  return <main className="mx-auto min-h-svh max-w-2xl bg-bm-admin-shell px-5 py-10"><a href="/admin" className="font-bold text-bm-brand underline">Kembali ke moderasi</a><h1 className="mt-5 text-2xl font-extrabold text-bm-brand">Verifikasi donasi Saweria</h1><p className="mt-3 text-bm-muted">Buka dashboard resmi Saweria secara terpisah. Jangan mengandalkan pesan webhook saja. Email dan identity hash tidak ditampilkan di sini.</p><DonationReviewForm /></main>;
}
