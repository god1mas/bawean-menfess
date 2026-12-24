import { siteConfig } from "@/config/site";
import type { DonationPublicationMode } from "@/lib/donations/environment";

export function DonationNotice({ mode }: { mode: DonationPublicationMode }) {
  return <main className="mx-auto max-w-2xl px-5 py-10">
    <h1 className="text-3xl font-extrabold text-bm-brand">Dukung Bawean Menfess</h1>
    <p className="mt-3 text-bm-muted">Dukungan sukarela, tidak memengaruhi moderasi, persetujuan, atau prioritas menfess.</p>
    <section aria-labelledby="donation-notice-title" className="mt-7 rounded-2xl border border-bm-border bg-white p-6 text-bm-brand shadow-sm sm:p-8">
      <h2 id="donation-notice-title" className="text-xl font-bold">Pemberitahuan publikasi donasi</h2>
      {mode === "V2_PUBLIC" ?
        <p className="mt-4 leading-7">Nama donatur dan nominal donasi akan ditampilkan secara otomatis di leaderboard Bawean Menfess. Email dan pesan donasi tetap bersifat pribadi. Jika berkenan, silakan lanjut berdonasi.</p> :
        <p className="mt-4 leading-7">Jika publikasi otomatis diaktifkan nanti, nama donatur dan nominal donasi akan ditampilkan di leaderboard Bawean Menfess. Email dan pesan donasi tetap bersifat pribadi.</p>}
      {mode === "V1_PENDING" ?
        <p className="mt-4 rounded-lg bg-bm-mint p-3 text-sm leading-6">Publikasi otomatis belum aktif. Transaksi baru menunggu peninjauan dan tidak otomatis ditampilkan di leaderboard.</p> : null}
      {mode === "V2_PRIVATE" ?
        <p className="mt-4 rounded-lg bg-bm-mint p-3 text-sm leading-6">Publikasi otomatis belum aktif. Transaksi baru disimpan privat dan tidak tampil di leaderboard.</p> : null}
      <div className="mt-6 flex flex-wrap gap-3">
        <a href={siteConfig.supportUrl} target="_blank" rel="noopener noreferrer" className="rounded-lg bg-bm-brand px-5 py-3 font-bold text-white transition-all duration-200 hover:bg-bm-deep hover:shadow-md active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bm-brand">Lanjut Donasi</a>
        <a href="/donatur" className="rounded-lg border border-bm-brand px-5 py-3 font-bold text-bm-brand transition-all duration-200 hover:bg-bm-mint active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bm-brand">Kembali</a>
      </div>
    </section>
  </main>;
}
