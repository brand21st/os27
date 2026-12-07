import type { Metadata } from "next";
import { HuntsPage } from "@/components/dashboard/hunts/hunts-page";

export const metadata: Metadata = { title: "Treasure Hunts" };

export default function TreasureHunts() {
  return <HuntsPage />;
}
