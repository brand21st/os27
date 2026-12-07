import type { Metadata } from "next";
import { FestivalConsole } from "@/components/dashboard/festival/festival-console";

export const metadata: Metadata = { title: "Festival workspace" };

export default function FestivalPage() {
  return <FestivalConsole />;
}
