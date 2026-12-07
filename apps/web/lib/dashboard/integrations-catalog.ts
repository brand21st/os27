/*
 * The integrations Engage OS offers, and whether each one actually exists yet. This is product
 * configuration, not demo data: demo mode shows the same availability as live, so a connector
 * that hasn't been built is never shown as connected. Flip `availability` when a connector ships
 * (and the API starts returning its status from GET /integrations).
 */

export type IntegrationId =
  "vachat" | "shopify" | "whatsapp" | "pos" | "crm" | "email" | "api" | "webhooks";

export type IntegrationCategory = "messaging" | "commerce" | "crm" | "developer";

export interface DataFlow {
  direction: "in" | "out";
  what: string;
}

export interface Integration {
  id: IntegrationId;
  name: string;
  category: IntegrationCategory;
  /** Two letters for the tile until brand logos are licensed and added. */
  mark: string;
  /** Tailwind classes for the tile. */
  tone: string;
  summary: string;
  availability: "available" | "coming_soon";
  /** What it does (available) or is planned to do (coming soon). */
  capabilities: string[];
  dataFlows: DataFlow[];
  /** Where it's set up, for available integrations. */
  configureHref?: string;
  /** Something that works today for the same job, for coming-soon ones. */
  meanwhile?: { text: string; href: string };
  /** Shown when the scope isn't agreed yet. */
  scopeNote?: string;
}

export const CATEGORY_LABEL: Record<IntegrationCategory, string> = {
  messaging: "Messaging",
  commerce: "Commerce",
  crm: "CRM",
  developer: "Developer tools",
};

export const INTEGRATIONS: Integration[] = [
  {
    id: "vachat",
    name: "Vachat",
    category: "messaging",
    mark: "Va",
    tone: "bg-violet-500/15 text-violet-700 dark:text-violet-300",
    summary: "Connect your Vachat account to Engage OS.",
    availability: "coming_soon",
    capabilities: [],
    dataFlows: [],
    scopeNote:
      "What this connector syncs hasn’t been defined yet. Its scope will be listed here once it’s confirmed.",
    meanwhile: {
      text: "Webhooks can already send Engage OS events to any system that accepts HTTPS requests.",
      href: "/dashboard/integrations/webhooks",
    },
  },
  {
    id: "shopify",
    name: "Shopify",
    category: "commerce",
    mark: "Sh",
    tone: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300",
    summary: "Reward online orders and use Engage OS coupons in your Shopify store.",
    availability: "coming_soon",
    capabilities: [
      "Award loyalty points when an order is paid",
      "Create Engage OS coupons as Shopify discount codes, so each code still works once",
      "Match online orders to the campaign that brought the customer",
    ],
    dataFlows: [
      { direction: "in", what: "Paid orders: total, items and the customer’s email" },
      { direction: "in", what: "Customers who agreed to marketing" },
      { direction: "out", what: "Discount codes for coupons you choose to sync" },
    ],
    meanwhile: {
      text: "A key with the coupons:redeem permission lets your store check and redeem codes today.",
      href: "/dashboard/integrations/api",
    },
  },
  {
    id: "whatsapp",
    name: "WhatsApp",
    category: "messaging",
    mark: "Wa",
    tone: "bg-green-500/15 text-green-700 dark:text-green-300",
    summary: "Message customers who opted in to WhatsApp, through the WhatsApp Business Platform.",
    availability: "coming_soon",
    capabilities: [
      "Send reward, coupon and hunt progress messages using approved templates",
      "Only message customers with WhatsApp consent recorded in Engage OS",
      "Record an opt-out as withdrawn consent straight away",
    ],
    dataFlows: [
      { direction: "out", what: "Template messages to opted-in customers" },
      { direction: "in", what: "Delivery status and opt-out replies" },
    ],
    meanwhile: {
      text: "Webhooks can pass reward and consent events to a messaging tool you already use.",
      href: "/dashboard/integrations/webhooks",
    },
  },
  {
    id: "pos",
    name: "Point of sale",
    category: "commerce",
    mark: "Po",
    tone: "bg-amber-500/15 text-amber-700 dark:text-amber-300",
    summary: "Redeem coupons and award points at the till.",
    availability: "coming_soon",
    capabilities: [
      "Ready-made connectors for popular till systems",
      "Award points from receipts without extra steps for staff",
      "Count a purchase as a verified store visit",
    ],
    dataFlows: [
      { direction: "in", what: "Receipts: store, total and coupon code used" },
      { direction: "out", what: "Coupon checks and redemptions" },
    ],
    meanwhile: {
      text: "Tills that can make HTTPS calls can redeem coupons now with a coupons:redeem API key.",
      href: "/dashboard/integrations/api",
    },
  },
  {
    id: "crm",
    name: "CRM",
    category: "crm",
    mark: "Cr",
    tone: "bg-sky-500/15 text-sky-700 dark:text-sky-300",
    summary: "Keep customer records and engagement in step with your CRM.",
    availability: "coming_soon",
    capabilities: [
      "Send customers who gave consent, with their engagement summary",
      "Update consent in both places when it changes",
      "Use CRM segments as campaign audiences",
    ],
    dataFlows: [
      { direction: "out", what: "Customers with consent, points and last activity" },
      { direction: "in", what: "Segments and consent changes" },
    ],
    meanwhile: {
      text: "The API with customers:read, plus customer and consent webhooks, can feed a CRM today.",
      href: "/dashboard/integrations/api",
    },
  },
  {
    id: "email",
    name: "Email",
    category: "messaging",
    mark: "Em",
    tone: "bg-rose-500/15 text-rose-700 dark:text-rose-300",
    summary: "Send campaign and reward emails through your email provider.",
    availability: "coming_soon",
    capabilities: [
      "Send reward and coupon emails from your own domain",
      "Only email customers with email consent",
      "Turn an unsubscribe into withdrawn consent",
    ],
    dataFlows: [
      { direction: "out", what: "Emails to customers with email consent" },
      { direction: "in", what: "Bounces and unsubscribes" },
    ],
    meanwhile: {
      text: "Customer and reward webhooks can trigger emails in the tool you use now.",
      href: "/dashboard/integrations/webhooks",
    },
  },
  {
    id: "api",
    name: "Custom API",
    category: "developer",
    mark: "{}",
    tone: "bg-primary/15 text-primary",
    summary: "Call Engage OS from your own systems with scoped API keys.",
    availability: "available",
    capabilities: [
      "Read campaigns, QR codes, rewards and analytics",
      "Redeem coupons from a till or website",
      "Read customers, only with a key you allow to",
    ],
    dataFlows: [
      { direction: "in", what: "Requests signed with a key for this organisation" },
      { direction: "out", what: "Only the data the key’s permissions allow" },
    ],
    configureHref: "/dashboard/api",
  },
  {
    id: "webhooks",
    name: "Webhooks",
    category: "developer",
    mark: "Wh",
    tone: "bg-primary/15 text-primary",
    summary: "Get signed HTTPS calls when customers join, claim rewards or redeem coupons.",
    availability: "available",
    capabilities: [
      "Choose which of 8 events each endpoint receives",
      "Every request is signed so your system can check it came from Engage OS",
      "Failed deliveries are retried for up to 24 hours",
    ],
    dataFlows: [{ direction: "out", what: "Signed JSON events to your HTTPS endpoints" }],
    configureHref: "/dashboard/api?tab=webhooks",
  },
];

export const integrationById = (id: string) => INTEGRATIONS.find((i) => i.id === id);
