import type { Metadata } from "next";
import Link from "next/link";
import { LegalPage } from "@/components/site/legal-page";

export const metadata: Metadata = {
  title: "Privacy Policy",
  description: "How Engage OS handles the information you share with us.",
};

export default function PrivacyPage() {
  return (
    <LegalPage title="Privacy Policy">
      <p>
        Our full privacy policy will be published before Engage OS launches.
        Until then, here is how we handle the information you share through
        this website.
      </p>
      <h2>What we collect</h2>
      <p>
        When you join the waitlist, request a demo or contact sales, we collect
        the details you enter in the form: your name, email address, business
        name, type of business and any message you include.
      </p>
      <h2>How we use it</h2>
      <p>
        We use these details only to respond to your request and to contact you
        about Engage OS early access. We don&apos;t sell your information.
      </p>
      <h2>Questions or removal requests</h2>
      <p>
        To ask a question or have your details removed, use the{" "}
        <Link href="/#contact" className="text-ink underline underline-offset-4">
          contact form
        </Link>
        .
      </p>
    </LegalPage>
  );
}
