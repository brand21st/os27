import {
  BarChart3,
  Bot,
  Building2,
  CreditCard,
  FlaskConical,
  Flag,
  Gamepad2,
  Gavel,
  Gift,
  Handshake,
  HandCoins,
  Heart,
  KeyRound,
  LayoutDashboard,
  ListChecks,
  MapPin,
  Map as MapIcon,
  Megaphone,
  ScanLine,
  Plug,
  QrCode,
  Settings,
  Sparkles,
  Tag,
  Trophy,
  Users,
  UsersRound,
  Workflow,
  Medal,
  type LucideIcon,
} from "lucide-react";

/**
 * Module registry for the authenticated dashboard.
 *
 * `status` is the feature flag for each module:
 * - "ready"    UI is built and wired to its /api/v1 contract.
 * - "planned"  UI is not built yet. The route shows an honest "not available" state.
 *
 * `milestone` names the backend milestone (docs/IMPLEMENTATION_PLAN.md §6) that has to land
 * before the module can show real data. Hiding or showing a nav item is a convenience only:
 * every permission is enforced by the NestJS API.
 */
export type ModuleStatus = "ready" | "planned";
export type OrgType = "business" | "festival" | "agency" | "enterprise";

export interface DashboardModule {
  id: string;
  label: string;
  href: string;
  icon: LucideIcon;
  status: ModuleStatus;
  milestone: string;
  /** Proposed API contract the module reads from. */
  endpoint?: string;
  /** Permission the API will require; used only to decide what to show. */
  permission: string;
  /**
   * Permission the API requires for changes, when it differs from reading. Live pages use it
   * to disable actions the caller can't take; the API enforces it either way.
   */
  managePermission?: string;
  orgTypes?: OrgType[];
  description: string;
  keywords?: string[];
}

export interface NavGroup {
  id: string;
  label: string;
  modules: DashboardModule[];
}

const m = (mod: DashboardModule) => mod;

export const NAV_GROUPS: NavGroup[] = [
  {
    id: "workspace",
    label: "Workspace",
    modules: [
      m({
        id: "overview",
        label: "Overview",
        href: "/dashboard",
        icon: LayoutDashboard,
        status: "ready",
        milestone: "M6",
        endpoint: "GET /dashboard/overview",
        permission: "dashboard.read",
        description: "Business performance at a glance.",
        keywords: ["home", "kpi"],
      }),
      m({
        id: "festival",
        label: "Festival workspace",
        href: "/dashboard/festival",
        icon: Flag,
        status: "ready",
        milestone: "M7",
        endpoint: "GET /analytics/overview",
        permission: "analytics.read",
        orgTypes: ["festival"],
        description:
          "Festival-level metrics, participating merchants, checkpoints, sponsors and fraud monitoring.",
      }),
      m({
        id: "campaigns",
        label: "Campaigns",
        href: "/dashboard/campaigns",
        icon: Megaphone,
        status: "ready",
        milestone: "M4",
        endpoint: "GET /campaigns",
        permission: "campaigns.read",
        managePermission: "campaigns.manage",
        description: "Create, publish and monitor campaigns.",
      }),
      m({
        id: "customers",
        label: "Customers",
        href: "/dashboard/customers",
        icon: Users,
        status: "ready",
        milestone: "M3",
        endpoint: "GET /customers",
        permission: "customers.read",
        description: "Customer profiles, segments, consent history and activity timelines.",
      }),
      m({
        id: "counter",
        label: "Counter",
        href: "/dashboard/counter",
        icon: ScanLine,
        status: "ready",
        milestone: "M5",
        endpoint: "POST /counter/redemptions/verify",
        permission: "redemptions.verify",
        description: "Confirm visits, check customers in and hand over rewards at the counter.",
        keywords: ["staff", "verify", "redeem", "check-in", "pickup"],
      }),
    ],
  },
  {
    id: "role",
    label: "Your work",
    modules: [
      m({
        id: "sponsor-portal",
        label: "Sponsor portal",
        href: "/dashboard/sponsor-portal",
        icon: HandCoins,
        status: "ready",
        milestone: "M6",
        endpoint: "GET /sponsor-portal",
        permission: "analytics.aggregate.read",
        description: "Your sponsored campaigns, funded rewards and combined results.",
      }),
      m({
        id: "judging",
        label: "Judging",
        href: "/dashboard/judging",
        icon: Gavel,
        status: "ready",
        milestone: "Later",
        endpoint: "GET /contests",
        permission: "contests.judge",
        description: "Contest entries assigned to you, and your scores.",
      }),
    ],
  },
  {
    id: "engagement",
    label: "Engagement",
    modules: [
      m({
        id: "qr",
        label: "Smart QR Codes",
        href: "/dashboard/qr",
        icon: QrCode,
        status: "ready",
        milestone: "M4",
        endpoint: "GET /qr-codes",
        permission: "qr.read",
        description:
          "Campaign, business, location, checkpoint and coupon QR codes. Scans and verified visits are tracked separately.",
      }),
      m({
        id: "gamification",
        label: "Gamification",
        href: "/dashboard/gamification",
        icon: Gamepad2,
        status: "ready",
        milestone: "Later",
        permission: "gamification.read",
        description: "Levels, achievements and game mechanics across campaigns.",
      }),
      m({
        id: "treasure-hunts",
        label: "Treasure Hunts",
        href: "/dashboard/treasure-hunts",
        icon: MapIcon,
        status: "ready",
        milestone: "M4",
        permission: "campaigns.read",
        description:
          "Build hunts with physical and digital checkpoints, verification rules and leaderboards.",
      }),
      m({
        id: "contests",
        label: "Contests",
        href: "/dashboard/contests",
        icon: Trophy,
        status: "ready",
        milestone: "Later",
        endpoint: "GET /contests",
        permission: "contests.read",
        description: "Creative and photo contests with judging workflows.",
      }),
      m({
        id: "challenges",
        label: "Challenges",
        href: "/dashboard/challenges",
        icon: ListChecks,
        status: "ready",
        milestone: "Later",
        endpoint: "GET /challenges",
        permission: "campaigns.read",
        description: "Quizzes and challenges customers complete to earn points.",
      }),
      m({
        id: "leaderboards",
        label: "Leaderboards",
        href: "/dashboard/leaderboards",
        icon: Medal,
        status: "ready",
        milestone: "M6",
        permission: "campaigns.read",
        description: "Live rankings across campaigns and hunts.",
      }),
    ],
  },
  {
    id: "commerce",
    label: "Commerce & Rewards",
    modules: [
      m({
        id: "rewards",
        label: "Rewards",
        href: "/dashboard/rewards",
        icon: Gift,
        status: "ready",
        milestone: "M5",
        endpoint: "GET /rewards",
        permission: "rewards.read",
        description:
          "Reward inventory, claims, redemptions and the points ledger. All changes run through atomic API transactions.",
      }),
      m({
        id: "loyalty",
        label: "Loyalty",
        href: "/dashboard/loyalty",
        icon: Heart,
        status: "ready",
        milestone: "M5",
        permission: "rewards.read",
        description: "Loyalty tiers, benefits and points rules.",
      }),
      m({
        id: "coupons",
        label: "Coupons",
        href: "/dashboard/coupons",
        icon: Tag,
        status: "ready",
        milestone: "M5",
        permission: "rewards.read",
        description: "Single-use and campaign coupons with redemption tracking.",
      }),
    ],
  },
  {
    id: "network",
    label: "Network",
    modules: [
      m({
        id: "businesses",
        label: "Businesses",
        href: "/dashboard/businesses",
        icon: Building2,
        status: "ready",
        milestone: "M3",
        endpoint: "GET /businesses",
        permission: "businesses.read",
        description: "Business profiles, categories, opening hours and campaign participation.",
      }),
      m({
        id: "locations",
        label: "Locations",
        href: "/dashboard/locations",
        icon: MapPin,
        status: "ready",
        milestone: "M3",
        endpoint: "GET /locations",
        permission: "businesses.read",
        description: "Addresses, coordinates, QR checkpoints and staff per location.",
      }),
      m({
        id: "sponsors",
        label: "Sponsors",
        href: "/dashboard/sponsors",
        icon: Handshake,
        status: "ready",
        milestone: "M6",
        endpoint: "GET /sponsors",
        permission: "sponsors.read",
        description: "Sponsor profiles, packages, funded rewards and aggregate reports.",
      }),
    ],
  },
  {
    id: "intelligence",
    label: "Intelligence",
    modules: [
      m({
        id: "analytics",
        label: "Analytics",
        href: "/dashboard/analytics",
        icon: BarChart3,
        status: "ready",
        milestone: "M6",
        endpoint: "GET /analytics/overview",
        permission: "analytics.read",
        description:
          "Acquisition, retention, funnels, cohorts and location performance, with measured and estimated metrics labelled.",
      }),
      m({
        id: "intelligence",
        label: "AI Intelligence",
        href: "/dashboard/intelligence",
        icon: Sparkles,
        status: "ready",
        milestone: "M6",
        endpoint: "GET /intelligence/recommendations",
        permission: "analytics.read",
        description: "Ask questions about your business and review evidence-based recommendations.",
      }),
      m({
        id: "automations",
        label: "Automations",
        href: "/dashboard/automations",
        icon: Workflow,
        status: "ready",
        milestone: "Later",
        endpoint: "GET /automations/workflows",
        permission: "automations.read",
        description: "Visual workflows that respect customer consent.",
      }),
      m({
        id: "experiments",
        label: "A/B Experiments",
        href: "/dashboard/experiments",
        icon: FlaskConical,
        status: "ready",
        milestone: "Later",
        endpoint: "GET /experiments",
        permission: "experiments.read",
        description: "Campaign, offer and message experiments with uncertainty shown.",
      }),
    ],
  },
  {
    id: "settings",
    label: "Workspace settings",
    modules: [
      m({
        id: "integrations",
        label: "Integrations",
        href: "/dashboard/integrations",
        icon: Plug,
        status: "ready",
        milestone: "Later",
        endpoint: "GET /integrations",
        permission: "integrations.read",
        description: "Connectors, their status and sync history.",
      }),
      m({
        id: "team",
        label: "Team",
        href: "/dashboard/team",
        icon: UsersRound,
        status: "ready",
        milestone: "M3",
        endpoint: "GET /members",
        permission: "members.read",
        description: "Invite members and assign roles.",
      }),
      m({
        id: "settings",
        label: "Settings",
        href: "/dashboard/settings",
        icon: Settings,
        status: "ready",
        milestone: "M3",
        endpoint: "GET /organization",
        permission: "org.read",
        description: "Organisation profile, roles and security.",
      }),
      m({
        id: "billing",
        label: "Billing",
        href: "/dashboard/billing",
        icon: CreditCard,
        status: "ready",
        milestone: "M6",
        endpoint: "GET /billing",
        permission: "billing.read",
        managePermission: "billing.manage",
        description: "Plan, invoices and usage.",
      }),
      m({
        id: "api",
        label: "API & Webhooks",
        href: "/dashboard/api",
        icon: KeyRound,
        status: "ready",
        milestone: "Later",
        endpoint: "GET /api-keys",
        permission: "integrations.manage",
        description: "Scoped API keys and HMAC-signed webhooks.",
      }),
    ],
  },
];

export const ALL_MODULES = NAV_GROUPS.flatMap((g) => g.modules);

export const AI_MODULE_ICON = Bot;

export function findModuleByPath(pathname: string): DashboardModule | undefined {
  // Longest href first so /dashboard/campaigns wins over /dashboard.
  return [...ALL_MODULES]
    .sort((a, b) => b.href.length - a.href.length)
    .find((mod) =>
      mod.href === "/dashboard"
        ? pathname === "/dashboard"
        : pathname === mod.href || pathname.startsWith(`${mod.href}/`),
    );
}

export interface NavViewer {
  orgType: OrgType;
  /** `null` means "no session yet" — show the full map so the product can be explored. */
  permissions: string[] | null;
  /** Role-based view (§19). Shapes navigation only; the API enforces access. */
  allow?: (moduleId: string) => boolean;
}

export function visibleGroups(viewer: NavViewer): NavGroup[] {
  return NAV_GROUPS.map((g) => ({
    ...g,
    modules: g.modules.filter(
      (mod) =>
        (!mod.orgTypes || mod.orgTypes.includes(viewer.orgType)) &&
        (viewer.permissions === null || viewer.permissions.includes(mod.permission)) &&
        (!viewer.allow || viewer.allow(mod.id)),
    ),
  })).filter((g) => g.modules.length > 0);
}
