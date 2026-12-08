import type { Metadata, Viewport } from "next";
import { Bricolage_Grotesque } from "next/font/google";
import { FestProviders } from "@/components/fest/providers";

const bricolage = Bricolage_Grotesque({
  variable: "--font-bricolage",
  subsets: ["latin"],
  weight: ["500", "700", "800"],
});

export const metadata: Metadata = {
  title: { default: "Festival passport", template: "%s · Engage" },
  robots: { index: false, follow: false },
};

export const viewport: Viewport = {
  themeColor: "#173a2a",
  width: "device-width",
  initialScale: 1,
};

/** Visitor and stall-staff screens: phone-first, outside the dashboard shell. */
export default function FestLayout({ children }: { children: React.ReactNode }) {
  return (
    <div className={`${bricolage.variable} min-h-dvh bg-mist text-forest-ink`}>
      <FestProviders>{children}</FestProviders>
    </div>
  );
}
