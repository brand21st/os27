/**
 * Illustrative sample data for product previews.
 * None of these figures describe a real customer or real results — every
 * surface that renders them is labelled "Demo data".
 */

export const kpis = [
  { label: "Total engagements", value: "48,210", delta: "+12.4%", up: true },
  { label: "Unique customers", value: "9,384", delta: "+8.1%", up: true },
  { label: "Active campaigns", value: "14", delta: "+3", up: true },
  { label: "QR scans", value: "21,647", delta: "+15.2%", up: true },
  { label: "Conversion rate", value: "6.8%", delta: "+0.9 pts", up: true },
  { label: "Repeat customer rate", value: "31.5%", delta: "+2.3 pts", up: true },
  { label: "Reward redemptions", value: "2,912", delta: "−4.0%", up: false },
] as const;

/** Social accounts grown through campaign follow / subscribe / review steps. */
export const socialGrowth = [
  { platform: "Instagram", gained: "+1,240", unit: "followers" },
  { platform: "WhatsApp", gained: "+860", unit: "opted-in contacts" },
  { platform: "Facebook", gained: "+540", unit: "page followers" },
  { platform: "YouTube", gained: "+312", unit: "subscribers" },
  { platform: "Google", gained: "+96", unit: "new reviews" },
] as const;

export const weekly = [
  { day: "Mon", engagements: 4820, scans: 2210, conversions: 290 },
  { day: "Tue", engagements: 5310, scans: 2480, conversions: 332 },
  { day: "Wed", engagements: 5120, scans: 2390, conversions: 341 },
  { day: "Thu", engagements: 6040, scans: 2830, conversions: 402 },
  { day: "Fri", engagements: 7480, scans: 3410, conversions: 498 },
  { day: "Sat", engagements: 10120, scans: 4630, conversions: 711 },
  { day: "Sun", engagements: 9320, scans: 3690, conversions: 642 },
];

export const campaigns = [
  { name: "Weekend Scan & Win", channel: "In-store QR", engagement: 82, conversion: 9.4, status: "Live" },
  { name: "Festival Passport", channel: "Multi-store", engagement: 76, conversion: 7.1, status: "Live" },
  { name: "Lapsed customer offer", channel: "WhatsApp", engagement: 64, conversion: 11.2, status: "Live" },
  { name: "Spin & Win at checkout", channel: "Counter QR", engagement: 58, conversion: 4.3, status: "Testing" },
  { name: "Referral rewards", channel: "Landing page", engagement: 41, conversion: 5.6, status: "Paused" },
] as const;

export const journey = [
  { stage: "QR scanned", value: 21647 },
  { stage: "Joined campaign", value: 12930 },
  { stage: "Completed challenge", value: 7814 },
  { stage: "Redeemed reward", value: 2912 },
  { stage: "Returned within 30 days", value: 918 },
];

export const segments = [
  { name: "Weekend regulars", share: 34 },
  { name: "Deal seekers", share: 27 },
  { name: "New this month", share: 22 },
  { name: "At risk (30d+)", share: 17 },
];

export const recommendations = [
  {
    title: "Send a personalised return offer",
    body: "Customers who joined the weekend campaign are more likely to return when they receive a personalised offer within 7 days.",
    impact: "High",
    action: "Draft offer",
  },
  {
    title: "Fix the checkout drop-off",
    body: "Your QR campaign is generating high engagement, but checkout conversions need improvement. Test a shorter redemption flow.",
    impact: "Medium",
    action: "Create A/B test",
  },
  {
    title: "Win back quiet customers",
    body: "Consider launching a reward campaign for customers who haven't returned in 30 days.",
    impact: "High",
    action: "Build campaign",
  },
] as const;
