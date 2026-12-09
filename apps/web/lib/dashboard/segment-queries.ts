"use client";

import {
  type CustomerProfile,
  describeSegment,
  SegmentDefinition,
  segmentMatches,
} from "@engage/flows";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type { CustomerSummary } from "./contracts";
import { demoCustomers } from "./demo-customers";
import { DEMO_NOW } from "./demo-rewards";
import { demoUuid } from "./flow-queries";

/** Matches `SegmentView` in apps/api/src/segments/segments.service.ts. */
export interface Segment {
  id: string;
  name: string;
  description: string | null;
  /** `managed`: no rules; journey steps add and remove customers (`definition` is null). */
  kind: "rules" | "managed";
  definition: SegmentDefinition | null;
  /** The rules in one plain sentence. */
  summary: string;
  status: "active" | "archived";
  /** Customers matching now, or members of a managed segment (active segments only). */
  size: number | null;
  createdAt: string;
  updatedAt: string;
}

export interface SegmentPreview {
  matching: number;
  total: number;
  summary: string;
}

export interface SegmentInput {
  name: string;
  description?: string | null;
  kind?: "rules" | "managed";
  /** Rule segments only. */
  definition?: SegmentDefinition;
}

/** Matches `MANAGED_SUMMARY` in apps/api/src/segments/segments.service.ts. */
export const MANAGED_SUMMARY = "Customers added by journey steps";

/* ---------- demo mode: segments live in this browser, matched against demo customers ---------- */

interface DemoSegment {
  id: string;
  name: string;
  description: string | null;
  /** Missing in segments saved before phase 6: those are rule segments. */
  kind?: "rules" | "managed";
  definition: SegmentDefinition | null;
  status: "active" | "archived";
  createdAt: string;
  updatedAt: string;
}

const demoKey = (orgId: string) => `engage-demo-segments:${orgId}`;

const SEED: Omit<DemoSegment, "id" | "createdAt" | "updatedAt">[] = [
  {
    name: "Regulars",
    description: "Come back often and have been around lately.",
    definition: {
      match: "all",
      rules: [
        { field: "verified_visits", op: "gte", value: 3 },
        { field: "last_active_days", op: "within", value: 30 },
      ],
    },
    status: "active",
  },
  {
    name: "Lapsed",
    description: null,
    definition: {
      match: "all",
      rules: [{ field: "last_active_days", op: "not_within", value: 21 }],
    },
    status: "active",
  },
  {
    name: "WhatsApp opted in",
    description: null,
    definition: {
      match: "all",
      rules: [{ field: "consent", op: "is", value: "marketing_whatsapp" }],
    },
    status: "active",
  },
  {
    name: "VIP list",
    description: "Filled by journey steps.",
    kind: "managed",
    definition: null,
    status: "active",
  },
];

const isManaged = (s: DemoSegment) => s.kind === "managed" || !s.definition;

function readDemo(orgId: string): DemoSegment[] {
  try {
    const raw = window.localStorage.getItem(demoKey(orgId));
    if (raw) return JSON.parse(raw) as DemoSegment[];
  } catch {
    // Fall through to the seed.
  }
  const at = new Date(DEMO_NOW).toISOString();
  return SEED.map((s) => ({
    ...s,
    id: demoUuid(`segment-${orgId}-${s.name}`),
    createdAt: at,
    updatedAt: at,
  }));
}

function writeDemo(orgId: string, list: DemoSegment[]) {
  window.localStorage.setItem(demoKey(orgId), JSON.stringify(list));
}

const CONSENT = {
  email: "marketing_email",
  sms: "marketing_sms",
  whatsapp: "marketing_whatsapp",
} as const;

/** What a segment sees of a demo customer, as `engage_customer_profile` would build it. */
export function demoProfile(c: CustomerSummary): CustomerProfile {
  return {
    pointsBalance: c.loyalty?.balance ?? 0,
    verifiedVisits: c.counts.verifiedActions,
    campaignsJoined: c.counts.verifiedActions > 0 ? 1 : 0,
    tags: [],
    consents: (Object.keys(CONSENT) as (keyof typeof CONSENT)[])
      .filter((ch) => c.consent[ch])
      .map((ch) => CONSENT[ch]),
    lastActiveAt: c.lastActiveAt,
  };
}

const demoNow = () => new Date(DEMO_NOW);

const managedKey = (orgId: string) => `engage-demo-managed-members:${orgId}`;

/** Demo managed segments: members per campaign, as each demo flow's journeys left them. */
export function saveDemoManagedMembers(
  orgId: string,
  campaignId: string,
  added: Map<string, Set<string>>,
) {
  try {
    const all = readDemoManagedMembers(orgId);
    all[campaignId] = Object.fromEntries([...added].map(([id, set]) => [id, [...set]]));
    window.localStorage.setItem(managedKey(orgId), JSON.stringify(all));
  } catch {
    // Storage full or unavailable: sizes just stay as they were.
  }
}

function readDemoManagedMembers(orgId: string): Record<string, Record<string, string[]>> {
  try {
    const raw = window.localStorage.getItem(managedKey(orgId));
    return raw ? (JSON.parse(raw) as Record<string, Record<string, string[]>>) : {};
  } catch {
    return {};
  }
}

/** Members of a demo managed segment: whoever any published demo flow added. */
function managedMembers(orgId: string, segmentId: string) {
  const ids = new Set<string>();
  for (const bySegment of Object.values(readDemoManagedMembers(orgId))) {
    for (const id of bySegment[segmentId] ?? []) ids.add(id);
  }
  return ids;
}

/** Active demo segments with each one's members (demo customer ids, as UUIDs). */
export function demoSegmentMembers(orgId: string) {
  const customers = demoCustomers(orgId);
  return readDemo(orgId)
    .filter((s) => s.status === "active")
    .map((s) => ({
      id: s.id,
      name: s.name,
      managed: isManaged(s),
      members: isManaged(s)
        ? managedMembers(orgId, s.id)
        : new Set(
            customers
              .filter((c) => segmentMatches(s.definition!, demoProfile(c), demoNow()))
              .map((c) => demoUuid(c.id)),
          ),
    }));
}

function demoView(orgId: string, s: DemoSegment): Segment {
  const managed = isManaged(s);
  const size =
    s.status !== "active"
      ? null
      : managed
        ? managedMembers(orgId, s.id).size
        : demoCustomers(orgId).filter((c) =>
            segmentMatches(s.definition!, demoProfile(c), demoNow()),
          ).length;
  return {
    ...s,
    kind: managed ? "managed" : "rules",
    definition: managed ? null : s.definition,
    summary: managed ? MANAGED_SUMMARY : describeSegment(s.definition!),
    size,
  };
}

function demoPreview(orgId: string, definition: SegmentDefinition): SegmentPreview {
  const customers = demoCustomers(orgId);
  return {
    matching: customers.filter((c) => segmentMatches(definition, demoProfile(c), demoNow())).length,
    total: customers.length,
    summary: describeSegment(definition),
  };
}

function useMode() {
  const { demo, org, permissions } = useWorkspace();
  return {
    demo,
    orgKey: demo ? (org?.id ?? "demo") : "live",
    orgId: org?.id ?? "demo",
    /** Who may see segments (the flow editor needs them to pick one). */
    canRead: demo || permissions.has("customers.read") || permissions.has("campaigns.manage"),
    canManage: demo || permissions.has("customers.manage"),
  };
}

/* ---------- hooks ---------- */

export function useSegmentAccess() {
  const { canRead, canManage } = useMode();
  return { canRead, canManage };
}

export function useSegments(status: "active" | "archived" = "active") {
  const { demo, orgKey, orgId, canRead } = useMode();
  return useQuery({
    queryKey: ["segments", orgKey, status],
    enabled: canRead,
    queryFn: async (): Promise<Segment[]> => {
      if (demo) {
        return readDemo(orgId)
          .filter((s) => s.status === status)
          .sort((a, b) => a.name.localeCompare(b.name))
          .map((s) => demoView(orgId, s));
      }
      const r = await apiFetch<{ segments: Segment[] }>(`/segments?status=${status}`);
      return r.segments;
    },
  });
}

/** How many customers a definition matches right now. Only valid definitions are sent. */
export function useSegmentPreview(definition: unknown) {
  const { demo, orgKey, orgId, canRead } = useMode();
  const parsed = SegmentDefinition.safeParse(definition);
  const key = parsed.success ? JSON.stringify(parsed.data) : null;
  return useQuery({
    queryKey: ["segment-preview", orgKey, key],
    enabled: canRead && !!key,
    staleTime: 30_000,
    placeholderData: (prev) => prev,
    queryFn: () =>
      demo
        ? Promise.resolve(demoPreview(orgId, parsed.data!))
        : apiFetch<SegmentPreview>("/segments/preview", {
            method: "POST",
            body: JSON.stringify({ definition: parsed.data }),
          }),
  });
}

export function useSaveSegment() {
  const { demo, orgKey, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (
      input: { id?: string } & Partial<SegmentInput> & { status?: "active" | "archived" },
    ): Promise<Segment> => {
      if (demo) {
        const list = readDemo(orgId);
        const now = new Date().toISOString();
        const clash = list.find(
          (s) =>
            s.status === "active" &&
            s.id !== input.id &&
            input.name !== undefined &&
            s.name.toLowerCase() === input.name.trim().toLowerCase(),
        );
        if (clash) throw new Error("There's already a segment with that name.");
        if (input.id) {
          const i = list.findIndex((s) => s.id === input.id);
          if (i < 0) throw new Error("Segment not found.");
          if (isManaged(list[i]!) && input.definition) {
            throw new Error(
              "Managed segments have no rules: journey steps add and remove customers.",
            );
          }
          const next: DemoSegment = {
            ...list[i]!,
            ...(input.name !== undefined && { name: input.name.trim() }),
            ...(input.description !== undefined && { description: input.description || null }),
            ...(input.definition && { definition: input.definition }),
            ...(input.status && { status: input.status }),
            updatedAt: now,
          };
          list[i] = next;
          writeDemo(orgId, list);
          return demoView(orgId, next);
        }
        const created: DemoSegment = {
          id: demoUuid(`segment-${orgId}-${now}-${Math.random()}`),
          name: input.name!.trim(),
          description: input.description || null,
          kind: input.kind ?? "rules",
          definition: input.kind === "managed" ? null : input.definition!,
          status: "active",
          createdAt: now,
          updatedAt: now,
        };
        writeDemo(orgId, [...list, created]);
        return demoView(orgId, created);
      }
      const { id, ...body } = input;
      return apiFetch<Segment>(id ? `/segments/${id}` : "/segments", {
        method: id ? "PATCH" : "POST",
        body: JSON.stringify(body),
      });
    },
    onSuccess: (s, input) => {
      toast.success(
        input.status === "archived"
          ? `Archived “${s.name}”`
          : input.status === "active" && !input.definition
            ? `Restored “${s.name}”`
            : input.id
              ? `Saved “${s.name}”`
              : `Created “${s.name}”`,
      );
      void qc.invalidateQueries({ queryKey: ["segments", orgKey] });
      // Journey results by segment (and demo journeys) depend on membership. The flow drafts
      // themselves are owned by the editor and are left alone.
      void qc.invalidateQueries({
        predicate: (q) =>
          q.queryKey[0] === "campaign-flow" &&
          q.queryKey[1] === orgKey &&
          ["stats", "segments", "runs"].includes(String(q.queryKey[3])),
      });
    },
  });
}
