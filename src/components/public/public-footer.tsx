import Link from "next/link";
import type { Route } from "next";
import { SupportLink } from "@/components/public/support-link";

export function PublicFooter() {
  return (
    <footer className="mx-auto flex max-w-[1300px] flex-col gap-4 px-6 py-10 text-[11px] text-bm-muted sm:flex-row sm:items-center sm:justify-between md:text-xs">
      <p className="font-bold text-bm-brand">
        BAWEAN MENFESS <span aria-hidden="true">•</span> Ceritamu, Ruang Kita.
      </p>
      <nav aria-label="Navigasi footer" className="flex flex-wrap gap-x-5 gap-y-2">
        <Link href={"/donatur" as Route} className="rounded-sm transition-colors duration-200 hover:text-bm-brand active:text-bm-gold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-bm-brand">Teman Ngopi</Link>
        <Link href={"/tentang" as Route} className="hover:text-bm-brand">
          Tentang
        </Link>
        <Link href={"/aturan" as Route} className="hover:text-bm-brand">
          Aturan komunitas
        </Link>
        <Link href={"/privasi" as Route} className="hover:text-bm-brand">
          Privasi
        </Link>
        <SupportLink
          showIcon={false}
          className="font-semibold text-bm-brand hover:text-bm-gold focus-visible:outline-2 focus-visible:outline-offset-3 focus-visible:outline-bm-brand"
        />
      </nav>
    </footer>
  );
}
