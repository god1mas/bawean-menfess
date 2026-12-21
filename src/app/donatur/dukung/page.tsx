import { PublicFooter } from "@/components/public/public-footer";
import { PublicHeader } from "@/components/public/public-header";
import { DonationConsentForm } from "@/components/public/donation-consent-form";

export default function SupportChoicePage() {
  return <><PublicHeader /><main className="mx-auto max-w-2xl px-5 py-10"><h1 className="text-3xl font-extrabold text-bm-brand">Dukung Bawean Menfess</h1><p className="mt-3 text-bm-muted">Dukungan sukarela, tidak memengaruhi moderasi, persetujuan, atau prioritas menfess.</p><DonationConsentForm /></main><PublicFooter /></>;
}
