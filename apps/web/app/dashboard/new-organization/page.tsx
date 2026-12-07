import type { Metadata } from "next";
import { CreateOrganization } from "@/components/dashboard/workspace-gate";

export const metadata: Metadata = { title: "New organisation" };

export default function NewOrganizationPage() {
  return <CreateOrganization />;
}
