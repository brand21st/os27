"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import {
  ArrowRight,
  CreditCard,
  KeyRound,
  Lock,
  Plus,
  ScrollText,
  ShieldCheck,
  UsersRound,
  X,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCanWrite } from "@/lib/dashboard/capabilities";
import {
  COUNTRIES,
  CURRENCIES,
  OrganizationProfileInput,
  SecuritySettingsInput,
  type AuditEntry,
  type OrganizationProfileParsed,
  type OrganizationSettings,
} from "@/lib/dashboard/contracts";
import { DEMO_NOW } from "@/lib/dashboard/demo-rewards";
import { formatDate, relativeTime } from "@/lib/dashboard/format";
import {
  useAuditLog,
  useOrgSettings,
  useSaveOrgProfile,
  useSaveSecurity,
} from "@/lib/dashboard/settings-queries";
import { FieldError, TIMEZONES } from "../network/shared";
import { Panel } from "../overview/panels";
import { DemoBadge, PageHeader, QueryErrorState } from "../states";
import { useWorkspace } from "../workspace-context";
import { AuditTarget } from "./audit-shared";
import { SessionsPanel } from "./sessions-panel";

const TYPE_LABEL: Record<OrganizationSettings["type"], string> = {
  business: "Business",
  festival: "Festival",
  agency: "Agency",
  enterprise: "Enterprise",
};

function SelectField({
  id,
  value,
  onChange,
  items,
}: {
  id: string;
  value: string;
  onChange: (v: string) => void;
  items: { value: string; label: string }[];
}) {
  return (
    <Select value={value} onValueChange={(v) => v && onChange(String(v))} items={items}>
      <SelectTrigger id={id} className="w-full">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {items.map((i) => (
          <SelectItem key={i.value} value={i.value}>
            {i.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/* ---------- General ---------- */

function ProfileForm({ s }: { s: OrganizationSettings }) {
  const save = useSaveOrgProfile();
  const can = useCanWrite("settings");
  const defaults: OrganizationProfileInput = {
    name: s.name,
    slug: s.slug,
    contactEmail: s.contactEmail ?? "",
    website: s.website ?? "",
    country: s.country,
    timezone: s.timezone,
    currency: s.currency,
  };
  const { register, control, handleSubmit, reset, formState } = useForm<
    OrganizationProfileInput,
    unknown,
    OrganizationProfileParsed
  >({
    resolver: zodResolver(OrganizationProfileInput),
    defaultValues: defaults,
    mode: "onTouched",
  });
  const errors = formState.errors;
  const slugChanged = formState.dirtyFields.slug;

  return (
    <form
      noValidate
      onSubmit={handleSubmit((v) => save.mutate(v))}
      className="grid items-start gap-3 lg:grid-cols-3"
    >
      <div className="space-y-3 lg:col-span-2">
        <Panel title="Organisation">
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="org-name">Name</Label>
              <Input id="org-name" {...register("name")} aria-invalid={!!errors.name} />
              <FieldError message={errors.name?.message} />
            </div>
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor="org-slug">Short name</Label>
              <Input
                id="org-slug"
                className="font-mono"
                {...register("slug")}
                aria-invalid={!!errors.slug}
              />
              <FieldError message={errors.slug?.message} />
              <p className="text-xs text-muted-foreground">
                Used in links and exports. Must be unique across Engage OS.
              </p>
              {slugChanged && !errors.slug && (
                <p className="rounded-md border border-amber-500/30 bg-amber-500/5 p-2 text-xs">
                  Links already shared with the old short name may stop working.
                </p>
              )}
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="org-email">Contact email</Label>
              <Input
                id="org-email"
                type="email"
                placeholder="hello@example.com"
                {...register("contactEmail")}
                aria-invalid={!!errors.contactEmail}
              />
              <FieldError message={errors.contactEmail?.message} />
              <p className="text-xs text-muted-foreground">Shown to customers on campaign pages.</p>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="org-web">Website</Label>
              <Input
                id="org-web"
                type="url"
                placeholder="https://"
                {...register("website")}
                aria-invalid={!!errors.website}
              />
              <FieldError message={errors.website?.message} />
            </div>
          </div>
        </Panel>
        <Panel title="Regional defaults">
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="org-country">Country</Label>
              <Controller
                control={control}
                name="country"
                render={({ field }) => (
                  <SelectField
                    id="org-country"
                    value={field.value}
                    onChange={field.onChange}
                    items={COUNTRIES.map((c) => ({ value: c.code, label: c.name }))}
                  />
                )}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="org-tz">Time zone</Label>
              <Controller
                control={control}
                name="timezone"
                render={({ field }) => (
                  <SelectField
                    id="org-tz"
                    value={field.value}
                    onChange={field.onChange}
                    items={TIMEZONES.map((t) => ({ value: t, label: t.replace("_", " ") }))}
                  />
                )}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="org-currency">Currency</Label>
              <Controller
                control={control}
                name="currency"
                render={({ field }) => (
                  <SelectField
                    id="org-currency"
                    value={field.value}
                    onChange={field.onChange}
                    items={CURRENCIES.map((c) => ({ value: c, label: c }))}
                  />
                )}
              />
            </div>
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            Used for new locations, campaign schedules and reports. Existing locations keep their
            own time zone.
          </p>
        </Panel>
        <div className="flex flex-wrap items-center gap-2">
          <Button type="submit" disabled={!can.allowed || !formState.isDirty || save.isPending}>
            {save.isPending ? "Saving…" : "Save changes"}
          </Button>
          {formState.isDirty && (
            <Button type="button" variant="ghost" onClick={() => reset(defaults)}>
              Discard
            </Button>
          )}
          {!can.allowed && <span className="text-xs text-muted-foreground">{can.reason}</span>}
        </div>
      </div>
      <Panel title="About this organisation">
        <dl className="space-y-2 text-sm">
          {[
            ["Type", TYPE_LABEL[s.type]],
            ["Status", s.status === "active" ? "Active" : s.status],
            ["Created", formatDate(s.createdAt)],
            [
              "Last changed",
              `${formatDate(s.updatedAt)}${s.updatedBy ? ` by ${s.updatedBy}` : ""}`,
            ],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between gap-4">
              <dt className="text-muted-foreground">{k}</dt>
              <dd className="text-right">{v}</dd>
            </div>
          ))}
        </dl>
        <p className="mt-3 text-xs text-muted-foreground">
          The organisation type decides which modules appear and can’t be changed here.
        </p>
      </Panel>
    </form>
  );
}

/* ---------- Security ---------- */

function DomainsPanel({ s }: { s: OrganizationSettings }) {
  const save = useSaveSecurity();
  const can = useCanWrite("settings");
  const [domains, setDomains] = useState(s.security.allowedEmailDomains);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);
  const changed = domains.join() !== s.security.allowedEmailDomains.join();

  const add = () => {
    const value = draft.trim().toLowerCase().replace(/^@/, "");
    if (!value) return;
    const parsed = SecuritySettingsInput.safeParse({ allowedEmailDomains: [...domains, value] });
    if (!parsed.success) return setError(parsed.error.issues[0].message);
    if (domains.includes(value)) return setError("Already in the list");
    setDomains([...domains, value]);
    setDraft("");
    setError(null);
  };

  return (
    <Panel title="Who can be invited">
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">
          {domains.length
            ? "Invites can only go to work emails at these domains. People already on the team keep their access."
            : "Invites can go to any email address. Add a domain to limit them to your own staff."}
        </p>
        {domains.length > 0 && (
          <ul className="flex flex-wrap gap-1.5">
            {domains.map((d) => (
              <li
                key={d}
                className="inline-flex items-center gap-1 rounded-md border bg-muted/50 py-0.5 pr-1 pl-2 font-mono text-xs"
              >
                @{d}
                <button
                  type="button"
                  aria-label={`Remove ${d}`}
                  disabled={!can.allowed}
                  className="rounded p-0.5 hover:bg-muted disabled:opacity-50"
                  onClick={() => setDomains(domains.filter((x) => x !== d))}
                >
                  <X className="size-3" />
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="flex gap-2">
          <Input
            value={draft}
            onChange={(e) => {
              setDraft(e.target.value);
              setError(null);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                add();
              }
            }}
            placeholder="example.com"
            aria-label="Email domain"
            aria-invalid={!!error}
            disabled={!can.allowed}
            className="h-8 max-w-64 font-mono"
          />
          <Button
            size="sm"
            variant="outline"
            onClick={add}
            disabled={!can.allowed || !draft.trim()}
          >
            <Plus /> Add
          </Button>
        </div>
        <FieldError message={error ?? undefined} />
        <div className="flex flex-wrap items-center gap-2 border-t pt-3">
          <Button
            size="sm"
            disabled={!can.allowed || !changed || save.isPending}
            onClick={() => save.mutate({ allowedEmailDomains: domains })}
          >
            Save
          </Button>
          {changed && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setDomains(s.security.allowedEmailDomains)}
            >
              Discard
            </Button>
          )}
          {!can.allowed && <span className="text-xs text-muted-foreground">{can.reason}</span>}
        </div>
      </div>
    </Panel>
  );
}

function RecentActivity({ now }: { now: number }) {
  const { data, error, isPending, refetch } = useAuditLog();
  return (
    <Panel
      title="Recent activity"
      action={
        <Link
          href="/dashboard/settings/audit-log"
          className="text-xs font-medium text-primary hover:underline"
        >
          Full audit log
        </Link>
      }
    >
      {isPending ? (
        <Skeleton className="h-32 w-full" />
      ) : error ? (
        <QueryErrorState
          error={error}
          endpoint="GET /api/v1/audit-logs"
          onRetry={() => refetch()}
          className="py-6"
        />
      ) : data.length === 0 ? (
        <p className="text-sm text-muted-foreground">Nothing recorded yet.</p>
      ) : (
        <ul className="-my-1.5 divide-y">
          {data.slice(0, 6).map((e: AuditEntry) => (
            <li key={e.id} className="flex items-start gap-3 py-2 text-sm">
              <div className="min-w-0 flex-1">
                <p className="truncate">{e.summary}</p>
                <p className="text-xs text-muted-foreground">
                  {e.actor?.name ?? "System"}
                  {e.target && (
                    <>
                      {" · "}
                      <AuditTarget target={e.target} />
                    </>
                  )}
                </p>
              </div>
              <span className="shrink-0 text-xs text-muted-foreground">
                {relativeTime(e.at, now)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}

const RULES = [
  "Every organisation keeps at least one owner. The last owner can’t be removed, suspended or demoted.",
  "Nobody can change their own roles or suspend themselves.",
  "Suspended members can’t sign in until they’re reactivated.",
  "Invites expire after 7 days and can be resent or revoked.",
  "Each request is checked against the person’s roles on the server, not just hidden in the dashboard.",
];

function Security({ s, now }: { s: OrganizationSettings; now: number }) {
  return (
    <div className="grid items-start gap-3 lg:grid-cols-3">
      <div className="space-y-3 lg:col-span-2">
        <SessionsPanel now={now} />
        <DomainsPanel key={s.security.allowedEmailDomains.join()} s={s} />
        <RecentActivity now={now} />
      </div>
      <div className="space-y-3">
        <Panel title="Signing in">
          <ul className="space-y-2 text-sm">
            {["Email and password", "Google", "GitHub"].map((m) => (
              <li key={m} className="flex items-center gap-2">
                <KeyRound className="size-3.5 text-muted-foreground" /> {m}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">
            New accounts confirm their email with a code before they can join. Sign-in methods are
            set for the whole platform, not per organisation.
          </p>
        </Panel>
        <Panel title="Always enforced">
          <ul className="space-y-2 text-sm">
            {RULES.map((r) => (
              <li key={r} className="flex items-start gap-2">
                <Lock className="mt-0.5 size-3.5 shrink-0 text-muted-foreground" />
                <span>{r}</span>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </div>
  );
}

/* ---------- Page ---------- */

const LINKS = [
  {
    href: "/dashboard/team",
    icon: UsersRound,
    title: "Team members",
    body: "Invite people and choose what they can do.",
  },
  {
    href: "/dashboard/team/roles",
    icon: ShieldCheck,
    title: "Roles and permissions",
    body: "Compare what each role allows.",
  },
  {
    href: "/dashboard/settings/audit-log",
    icon: ScrollText,
    title: "Audit log",
    body: "Every change, who made it and when.",
  },
  {
    href: "/dashboard/billing",
    icon: CreditCard,
    title: "Billing",
    body: "Plan, usage and invoices.",
  },
];

const TABS = ["general", "security"] as const;

export function SettingsPage() {
  const { demo } = useWorkspace();
  const [clock] = useState(() => Date.now());
  const now = demo ? DEMO_NOW : clock;
  const router = useRouter();
  const pathname = usePathname();
  const params = useSearchParams();
  const tab = TABS.find((t) => t === params.get("tab")) ?? "general";
  const { data, error, isPending, refetch } = useOrgSettings();

  return (
    <div className="space-y-5">
      <PageHeader
        title={<span className="flex items-center gap-2">Settings {demo && <DemoBadge />}</span>}
        description="Your organisation’s details, defaults and security."
      />

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {LINKS.map(({ href, icon: Icon, title, body }) => (
          <Link
            key={href}
            href={href}
            className="group flex items-start gap-3 rounded-lg border bg-card p-3 transition-colors hover:bg-muted/40"
          >
            <Icon className="mt-0.5 size-4 shrink-0 text-muted-foreground" />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-1 text-sm font-medium">
                {title}
                <ArrowRight className="size-3 opacity-0 transition-opacity group-hover:opacity-100" />
              </span>
              <span className="block text-xs text-muted-foreground">{body}</span>
            </span>
          </Link>
        ))}
      </div>

      <Tabs
        value={tab}
        onValueChange={(v) => {
          const next = new URLSearchParams(params);
          if (v === "general") next.delete("tab");
          else next.set("tab", String(v));
          router.replace(next.size ? `${pathname}?${next}` : pathname, { scroll: false });
        }}
      >
        <TabsList>
          <TabsTrigger value="general">General</TabsTrigger>
          <TabsTrigger value="security">Security</TabsTrigger>
        </TabsList>
        {isPending ? (
          <Skeleton className="mt-3 h-80" />
        ) : error ? (
          <QueryErrorState
            error={error}
            endpoint="GET /api/v1/organization"
            onRetry={() => refetch()}
            className="mt-3 py-16"
          />
        ) : (
          <>
            <TabsContent value="general" className="mt-3">
              {/* Keyed so a save (or another org) resets the form to what was stored. */}
              <ProfileForm key={`${data.id}:${data.updatedAt}`} s={data} />
            </TabsContent>
            <TabsContent value="security" className="mt-3">
              <Security s={data} now={now} />
            </TabsContent>
          </>
        )}
      </Tabs>
    </div>
  );
}
