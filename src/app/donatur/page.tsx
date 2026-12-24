import { PublicFooter } from "@/components/public/public-footer";
import { PublicHeader } from "@/components/public/public-header";
import { DonationLeaderboard } from "@/components/public/donation-leaderboard";

export default function DonorsPage() {
  return <><PublicHeader active="/donatur" /><main className="mx-auto max-w-5xl px-5 py-10"><DonationLeaderboard /></main><PublicFooter /></>;
}
