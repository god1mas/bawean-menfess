import { PublicFooter } from "@/components/public/public-footer";
import { PublicHeader } from "@/components/public/public-header";
import { connection } from "next/server";
import { donationPublicationMode } from "@/lib/donations/environment";
import { DonationNotice } from "@/components/public/donation-notice";
import { Suspense } from "react";

export default function SupportChoicePage() {
  return <><PublicHeader /><Suspense fallback={<main className="mx-auto max-w-2xl px-5 py-10" role="status">Memuat informasi donasi…</main>}><RuntimeDonationNotice /></Suspense><PublicFooter /></>;
}

async function RuntimeDonationNotice() {
  await connection();
  return <DonationNotice mode={donationPublicationMode()} />;
}
