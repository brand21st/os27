"use client";

import { useEffect, useState, type ReactNode } from "react";
import { useRouter } from "next/navigation";
import { useQueryClient } from "@tanstack/react-query";
import { Building2, FlaskConical, Settings2, Sparkles } from "lucide-react";
import { toast } from "sonner";
import { SAMPLE_FESTIVAL, seedBatheryFest, type ApiCall } from "@engage/fixtures";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useAuth } from "@/lib/auth/auth-context";
import { ApiError, apiFetch } from "@/lib/dashboard/api";
import { CardSkeleton, QueryErrorState, StatePanel } from "./states";
import { useWorkspace } from "./workspace-context";

/** Runs the sample festival seed through the signed-in user's own API session. */
export const dashboardApiCall: ApiCall = (method, path, options = {}) =>
  apiFetch(path, {
    method,
    org: options.org,
    query: options.query,
    body: options.body === undefined ? undefined : JSON.stringify(options.body),
  });

function DemoButton() {
  const { setDemo } = useWorkspace();
  return (
    <Button size="sm" variant="outline" onClick={() => setDemo(true)}>
      <FlaskConical /> Preview with demo data
    </Button>
  );
}

function slugify(name: string) {
  return name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48);
}

/** Lets a signed-in user with no organization create one, or load the sample festival. */
export function CreateOrganization() {
  const qc = useQueryClient();
  const { setOrgId } = useWorkspace();
  const router = useRouter();
  const [name, setName] = useState("");
  const [busy, setBusy] = useState<"create" | "seed" | null>(null);
  const [step, setStep] = useState<string | null>(null);

  const done = async (organizationId: string) => {
    await qc.invalidateQueries({ queryKey: ["workspace"] });
    setOrgId(organizationId);
  };

  const create = async (e: React.FormEvent) => {
    e.preventDefault();
    const slug = slugify(name);
    if (!name.trim() || !slug) return;
    setBusy("create");
    try {
      const org = await apiFetch<{ id: string }>("/organizations", {
        method: "POST",
        org: null,
        body: JSON.stringify({ name: name.trim(), slug }),
      });
      toast.success(`${name.trim()} created`);
      await done(org.id);
      router.push("/dashboard/getting-started");
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Couldn't create the organisation");
    } finally {
      setBusy(null);
    }
  };

  const seed = async () => {
    setBusy("seed");
    try {
      const result = await seedBatheryFest(dashboardApiCall, { onProgress: setStep });
      toast.success(
        result.created
          ? `${SAMPLE_FESTIVAL.name} sample is ready`
          : `${SAMPLE_FESTIVAL.name} sample already exists`,
      );
      await done(result.organizationId);
    } catch (err) {
      toast.error(err instanceof ApiError ? err.message : "Couldn't set up the sample");
    } finally {
      setBusy(null);
      setStep(null);
    }
  };

  return (
    <div className="mx-auto max-w-lg space-y-6 py-10">
      <div className="space-y-1">
        <h1 className="text-xl font-semibold tracking-tight">Set up your organisation</h1>
        <p className="text-sm text-muted-foreground">
          Everything in Engage OS belongs to an organisation: a business, a network of shops or a
          festival. You&apos;ll be its owner.
        </p>
      </div>
      <form onSubmit={create} className="space-y-3 rounded-lg border bg-card p-4">
        <div className="space-y-1.5">
          <Label htmlFor="org-name">Organisation name</Label>
          <Input
            id="org-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Corner Café"
            maxLength={120}
            required
          />
          {name.trim() ? (
            <p className="text-xs text-muted-foreground">
              Address: <span className="font-mono">{slugify(name) || "—"}</span>
            </p>
          ) : null}
        </div>
        <Button type="submit" disabled={!!busy || !slugify(name)}>
          <Building2 /> {busy === "create" ? "Creating…" : "Create organisation"}
        </Button>
      </form>
      <div className="space-y-2 rounded-lg border border-dashed p-4">
        <p className="text-sm font-medium">Or start from a sample festival</p>
        <p className="text-sm text-muted-foreground">
          Creates {SAMPLE_FESTIVAL.name} with {SAMPLE_FESTIVAL.summary}, owned by you. It&apos;s
          real data in your account, so you can delete it later.
        </p>
        <Button variant="outline" onClick={seed} disabled={!!busy}>
          <Sparkles />{" "}
          {busy === "seed" ? (step ?? "Setting up…") : `Set up ${SAMPLE_FESTIVAL.name} sample`}
        </Button>
      </div>
    </div>
  );
}

/**
 * Decides what the dashboard can show: demo data, a sign-in prompt, onboarding for a user
 * with no organization, or the page itself.
 */
export function WorkspaceGate({ children }: { children: ReactNode }) {
  const ws = useWorkspace();
  const auth = useAuth();

  if (ws.demo) return <>{children}</>;

  if (auth.status === "unconfigured") {
    return (
      <StatePanel
        icon={<Settings2 />}
        title="Sign-in isn't configured"
        className="py-16"
        actions={<DemoButton />}
      >
        Set <code className="text-xs">NEXT_PUBLIC_INSFORGE_URL</code> and{" "}
        <code className="text-xs">NEXT_PUBLIC_INSFORGE_ANON_KEY</code> in{" "}
        <code className="text-xs">apps/web/.env.local</code>, then restart the dev server.
      </StatePanel>
    );
  }
  if (auth.status === "loading" || ws.loading) {
    return (
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true">
        {Array.from({ length: 4 }, (_, i) => (
          <CardSkeleton key={i} />
        ))}
      </div>
    );
  }
  if (auth.status === "signed-out") return <ToLogin />;
  if (!ws.org) return <OrgListFallback />;
  return <>{children}</>;
}

function OrgListFallback() {
  const qc = useQueryClient();
  const error = qc
    .getQueryCache()
    .findAll({ queryKey: ["workspace"] })
    .find((q) => q.state.error)?.state.error;
  if (error) {
    return (
      <QueryErrorState
        error={error}
        onRetry={() => void qc.invalidateQueries({ queryKey: ["workspace"] })}
      />
    );
  }
  return <CreateOrganization />;
}

/** Signed-out visitors go to /login and come back to the page they asked for. */
function ToLogin() {
  const router = useRouter();
  useEffect(() => {
    // Read the address here rather than with useSearchParams, which would need a Suspense
    // boundary around every dashboard page.
    const next = `${window.location.pathname}${window.location.search}`;
    router.replace(`/login?next=${encodeURIComponent(next)}`);
  }, [router]);
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4" aria-busy="true">
      {Array.from({ length: 4 }, (_, i) => (
        <CardSkeleton key={i} />
      ))}
    </div>
  );
}
