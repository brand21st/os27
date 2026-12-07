export const navLinks = [
  { label: "Platform", href: "#platform" },
  { label: "Social", href: "#social" },
  { label: "CRO", href: "#cro" },
  { label: "Growth", href: "#growth" },
  { label: "Campaigns", href: "#campaigns" },
  { label: "Pricing", href: "#pricing" },
  { label: "Resources", href: "#resources" },
] as const;

/**
 * Social profiles. Replace these with the real Engage OS profile URLs
 * before launch — they currently point at each network's home page.
 */
export const socialLinks = [
  { label: "LinkedIn", href: "https://www.linkedin.com" },
  { label: "Instagram", href: "https://www.instagram.com" },
  { label: "X", href: "https://x.com" },
  { label: "YouTube", href: "https://www.youtube.com" },
] as const;

export type WaitlistIntent = "early-access" | "demo" | "sales";

export const intentLabels: Record<WaitlistIntent, string> = {
  "early-access": "Early access",
  demo: "Book a demo",
  sales: "Talk to sales",
};
