import { announcementConfig } from "@/config/announcement";

export function TemporaryAnnouncement() {
  if (!announcementConfig.enabled) return null;

  return (
    <aside
      aria-label="Pengumuman sementara Bawean Menfess"
      className="mb-5 rounded-[20px] border border-[#e6c98b] bg-[#fff4dc] p-5 md:mb-7 md:px-8 md:py-6"
    >
      <p className="text-xs font-extrabold tracking-wider text-[#91651f]">
        📢 PENGUMUMAN SEMENTARA
      </p>

      <p className="mt-3 text-xl font-extrabold text-bm-brand md:text-2xl">
        Mohon bersabar ya, Sender! 🙏
      </p>

      <p className="mt-3 max-w-4xl text-sm leading-7 text-[#55564a] md:text-base">
        Saat ini HP admin sedang mengalami kerusakan dan dalam proses
        perbaikan. Kamu tetap bisa mengirim menfess seperti biasa.
        Namun, publikasi di Instagram akan mengalami keterlambatan
        hingga perangkat admin kembali berfungsi.
      </p>

      <p className="mt-3 text-sm font-semibold text-bm-brand">
        Terima kasih atas kesabaran dan pengertiannya. 💚
      </p>
    </aside>
  );
}