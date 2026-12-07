import type { Metadata, Viewport } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "Engage OS — The AI-powered growth operating system",
    template: "%s · Engage OS",
  },
  description:
    "Connect your offline and online customers. Launch QR campaigns, rewards and gamified experiences, understand customer behaviour, and turn engagement into repeat business with Engage OS.",
  keywords: [
    "QR campaigns",
    "customer engagement",
    "loyalty programme",
    "marketing automation",
    "offline to online",
    "gamification",
    "AI marketing",
  ],
  applicationName: "Engage OS",
  openGraph: {
    title: "Engage OS — Turn every interaction into growth",
    description:
      "One intelligent platform to engage, understand and grow your customers, from offline visits to online conversions.",
    type: "website",
    siteName: "Engage OS",
  },
  twitter: {
    card: "summary_large_image",
    title: "Engage OS — Turn every interaction into growth",
    description:
      "One intelligent platform to engage, understand and grow your customers.",
  },
};

export const viewport: Viewport = {
  themeColor: "#000000",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      // The dashboard's theme script sets class/color-scheme on <html> before hydration.
      suppressHydrationWarning
      className={`${geistSans.variable} ${geistMono.variable} antialiased`}
    >
      <body className="min-h-dvh">{children}</body>
    </html>
  );
}
