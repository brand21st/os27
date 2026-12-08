import type { Metadata } from "next";
import { RolesPage } from "@/components/dashboard/team/roles-page";

export const metadata: Metadata = { title: "Roles and permissions" };

export default function Roles() {
  return <RolesPage />;
}
