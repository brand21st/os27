import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/site/legal-page";

export const metadata: Metadata = {
  title: "Terms of Service",
  description: "Terms of Service for Engage OS.",
};

export default function TermsPage() {
  return (
    <LegalPage title="Terms of Service">
      <p>
        Engage OS is currently in private early access. Our Terms of Service
        will be published before the platform opens to customers, and you&apos;ll
        be asked to accept them when you create an account.
      </p>
      <h2>This website</h2>
      <p>
        Product previews, dashboards and figures shown on this website use demo
        data for illustration. Campaign concepts, such as the festival example,
        are proposals and not deployed customer case studies.
      </p>
      <h2>Contact</h2>
      <p>
        For questions about these terms, use the{" "}
        <Link href="/#contact" className="text-ink underline underline-offset-4">
          contact form
        </Link>
        .
      </p>
    </LegalPage>
  );
}
