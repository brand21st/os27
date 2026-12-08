/*
 * Platform Super Admin contracts (spec §19). Proposed API, served by NestJS under /admin and
 * guarded by the `platform_admins` table, never by an organisation role. Platform admins see
 * tenants and aggregates; customer-level personal data is not part of any of these responses.
 */
import { z } from "zod";
import type { PlanId, TeamRole } from "@/lib/dashboard/contracts";

export type PlatformOrgType = "business" | "festival";
export type PlatformOrgStatus = "active" | "trial" | "suspended";
export type PlatformBillingStatus = "paid" | "trialing" | "past_due" | "cancelled";

export interface PlatformOrg {
  id: string;
  name: string;
  type: PlatformOrgType;
  status: PlatformOrgStatus;
  plan: PlanId;
  billing: PlatformBillingStatus;
  /** Monthly recurring revenue in rupees (yearly plans divided by 12). 0 while trialing. */
  mrr: number;
  owner: { name: string; email: string };
  city: string;
  createdAt: string;
  lastActiveAt: string;
  counts: { businesses: number; locations: number; members: number; customers: number };
  activeCampaigns: number;
  /** Last 30 days. */
  usage: { scans: number; verifiedActions: number; redemptions: number; apiRequests: number };
  /** Things worth a look, worked out by the API. */
  flags: {
    kind: "usage_spike" | "over_limit" | "payment_failed" | "many_failed_logins";
    note: string;
  }[];
  suspension: { reason: string; at: string; by: string } | null;
}

export interface PlatformOrgFilters {
  q: string;
  status: PlatformOrgStatus | "all";
  plan: PlanId | "all";
  type: PlatformOrgType | "all";
  flagged: boolean;
}

export const SuspendOrgInput = z.object({
  reason: z
    .string()
    .trim()
    .min(10, "Say why in at least 10 characters. The owner sees this reason.")
    .max(300),
  confirmName: z.string(),
});
export type SuspendOrgInput = z.infer<typeof SuspendOrgInput>;

/* ---------- Platform usage ---------- */

export interface PlatformStat {
  key: string;
  label: string;
  value: number;
  previous: number | null;
  unit: "count" | "inr" | "percent";
  note: string;
}

export interface PlatformUsage {
  period: { from: string; to: string };
  stats: PlatformStat[];
  daily: { date: string; scans: number; verifiedActions: number; signups: number }[];
  byType: { type: PlatformOrgType; orgs: number; scans: number }[];
  topOrgs: { id: string; name: string; scans: number; verifiedActions: number }[];
}

/* ---------- System health ---------- */

export type ServiceState = "operational" | "degraded" | "down";

export interface SystemHealth {
  checkedAt: string;
  services: {
    id: string;
    name: string;
    description: string;
    state: ServiceState;
    latencyMs: number | null;
    uptime30d: number;
    note: string | null;
  }[];
  queues: {
    name: string;
    description: string;
    waiting: number;
    active: number;
    failed24h: number;
    oldestWaitSec: number;
  }[];
  database: {
    connectionsUsed: number;
    connectionsMax: number;
    storageGb: number;
    storageMaxGb: number;
    slowQueries24h: number;
    lastBackupAt: string;
  };
  incidents: {
    id: string;
    title: string;
    impact: "minor" | "major";
    status: "investigating" | "monitoring" | "resolved";
    startedAt: string;
    resolvedAt: string | null;
    updates: { at: string; text: string }[];
  }[];
}

/* ---------- API monitoring ---------- */

export interface ApiMonitoring {
  window: "24h" | "7d";
  totals: {
    requests: number;
    errorRate: number;
    p50Ms: number;
    p95Ms: number;
    rateLimited: number;
  };
  series: { at: string; requests: number; errors: number; p95Ms: number }[];
  endpoints: {
    method: "GET" | "POST" | "PATCH" | "DELETE";
    path: string;
    requests: number;
    errorRate: number;
    p95Ms: number;
  }[];
  errors: { status: number; code: string; count: number; lastAt: string; example: string }[];
  clients: {
    id: string;
    label: string;
    keyPrefix: string;
    org: { id: string; name: string };
    requests: number;
    rateLimited: number;
    lastSeenAt: string;
  }[];
}

/* ---------- Billing ---------- */

export interface PlatformBilling {
  asOf: string;
  mrr: number;
  mrrPrevious: number;
  payingOrgs: number;
  trialing: number;
  pastDue: { orgs: number; amount: number };
  churned30d: number;
  byPlan: { plan: PlanId; orgs: number; mrr: number }[];
  monthly: { month: string; mrr: number; newMrr: number; churnedMrr: number }[];
  failedPayments: {
    id: string;
    org: { id: string; name: string };
    amount: number;
    attempts: number;
    reason: string;
    nextRetryAt: string | null;
  }[];
  trialsEnding: { org: { id: string; name: string }; plan: PlanId; endsAt: string }[];
}

/* ---------- Security log ---------- */

export const SECURITY_KINDS = {
  sign_in_failed: "Failed sign-in",
  sign_in_new_device: "Sign-in from a new device",
  mfa_disabled: "Two-step verification turned off",
  permission_denied: "Permission denied",
  rate_limited: "Rate limited",
  api_key_created: "API key created",
  api_key_revoked: "API key revoked",
  data_export: "Data export",
  admin_action: "Platform admin action",
} as const;
export type SecurityKind = keyof typeof SECURITY_KINDS;
export type SecuritySeverity = "info" | "warning" | "critical";

export interface SecurityEvent {
  id: string;
  at: string;
  kind: SecurityKind;
  severity: SecuritySeverity;
  actor: { kind: "user" | "platform_admin" | "api_key" | "unknown"; label: string };
  org: { id: string; name: string } | null;
  /** Truncated by the API: the last block is never stored in full. */
  ip: string | null;
  summary: string;
  requestId: string;
}

export interface SecurityFilters {
  q: string;
  severity: SecuritySeverity | "all";
  kind: SecurityKind | "all";
  /** Only events for one organisation. */
  orgId?: string;
}

/* ---------- Users ---------- */

/** A dashboard account (staff of an organisation, or a platform admin). Never a customer. */
export interface PlatformUser {
  id: string;
  name: string;
  email: string;
  status: "active" | "invited" | "locked";
  platformAdmin: boolean;
  twoStep: boolean;
  memberships: { org: { id: string; name: string }; role: TeamRole }[];
  createdAt: string;
  lastSignInAt: string | null;
  activeSessions: number;
  lock: { reason: string; at: string; by: string } | null;
}

export interface PlatformUserFilters {
  q: string;
  status: PlatformUser["status"] | "all";
  twoStep: "all" | "on" | "off";
}

export const LockUserInput = z.object({
  reason: z.string().trim().min(10, "Say why in at least 10 characters.").max(300),
});
