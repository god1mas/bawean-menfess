import { PublicFooter } from "@/components/public/public-footer";
import { PublicHeader } from "@/components/public/public-header";
import { connection } from "next/server";
import { donationPublicationMode } from "@/lib/donations/environment";
import { DonationNotice } from "@/components/public/donation-notice";
import { Suspense } from "react";

export default function SupportChoicePage() {
  return <><PublicHeader active="/donatur" /><Suspense fallback={<main className="mx-auto max-w-2xl px-5 py-10" role="status" aria-label="Memuat informasi donasi"><div className="h-9 w-2/3 animate-pulse rounded-xl bg-bm-mint" /><div className="mt-5 h-4 w-full animate-pulse rounded-lg bg-bm-mint" /><div className="mt-7 h-64 animate-pulse rounded-2xl bg-white" /><span className="sr-only">Memuat informasi donasi…</span></main>}><RuntimeDonationNotice /></Suspense><PublicFooter /></>;
}

async function RuntimeDonationNotice() {
  await connection();
  return <DonationNotice mode={donationPublicationMode()} />;
}
