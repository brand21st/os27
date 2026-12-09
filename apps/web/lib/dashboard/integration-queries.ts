"use client";

import { useMutation, useQueries, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { useWorkspace } from "@/components/dashboard/workspace-context";
import { apiFetch } from "./api";
import type {
  ApiKey,
  ApiKeyInput,
  CreatedApiKey,
  WebhookDelivery,
  WebhookEndpoint,
  WebhookEvent,
  WebhookParsed,
} from "./contracts";
import {
  createDemoKey,
  createDemoWebhook,
  deleteDemoWebhook,
  demoApiKeys,
  demoDeliveries,
  demoWebhook,
  demoWebhooks,
  revokeDemoKey,
  rotateDemoSecret,
  sendDemoTest,
  setDemoWebhookStatus,
  updateDemoWebhook,
} from "./demo-integrations";

/*
 * Proposed API (Later): GET/POST /api-keys, POST /api-keys/:id/revoke, GET/POST /webhooks,
 * GET/PATCH/DELETE /webhooks/:id, POST /webhooks/:id/rotate-secret, POST /webhooks/:id/test,
 * GET /webhooks/:id/deliveries. Secrets come back only in the create and rotate responses.
 */

const delay = <T>(v: T, ms = 300) => new Promise<T>((r) => setTimeout(() => r(v), ms));
const DEMO_NOTE = { description: "Demo mode — nothing was saved." };

function useMode() {
  const { demo, org } = useWorkspace();
  return { demo, orgKey: demo ? (org?.id ?? "demo") : "live", orgId: org?.id ?? "" };
}

/** Runs a demo function inside the promise so a refusal reaches onError. */
const demoCall = <T>(fn: () => T) => new Promise<T>((r) => r(fn())).then((v) => delay(v));

export function useApiKeys() {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["api-keys", orgKey],
    queryFn: () =>
      demo
        ? delay(demoApiKeys(orgId))
        : apiFetch<{ items: ApiKey[] }>("/api-keys").then((r) => r.items),
  });
}

export function useWebhooks() {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["webhooks", orgKey],
    queryFn: () =>
      demo
        ? delay(demoWebhooks(orgId))
        : apiFetch<{ items: WebhookEndpoint[] }>("/webhooks").then((r) => r.items),
  });
}

/** null when the endpoint doesn't exist (deleted, or another organisation's). */
export function useWebhook(id: string) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["webhooks", orgKey, id],
    queryFn: () =>
      demo
        ? delay(demoWebhook(orgId, id))
        : apiFetch<WebhookEndpoint>(`/webhooks/${encodeURIComponent(id)}`),
  });
}

export function useDeliveries(id: string, enabled = true) {
  const { demo, orgKey, orgId } = useMode();
  return useQuery({
    queryKey: ["webhook-deliveries", orgKey, id],
    // Live deliveries settle in the worker; keep checking while any is still queued.
    refetchInterval: (q) =>
      !demo && q.state.data?.some((d) => d.status === "pending") ? 3000 : false,
    enabled,
    queryFn: () =>
      demo
        ? demoCall(() => demoDeliveries(orgId, id))
        : apiFetch<{ items: WebhookDelivery[] }>(
            `/webhooks/${encodeURIComponent(id)}/deliveries`,
          ).then((r) => r.items),
  });
}

function useIntegrationMutation<V, R>(opts: {
  demo: (v: V, orgId: string) => R;
  live: (v: V) => { path: string; method: "POST" | "PATCH" | "DELETE"; body?: unknown };
  /** Omit when the result (a secret) is shown in a dialog instead of a toast. */
  success?: (v: V, r: R, demo: boolean) => string;
  failure: string;
}) {
  const { demo, orgId } = useMode();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (v: V) => {
      if (demo) return demoCall(() => opts.demo(v, orgId));
      const { path, method, body } = opts.live(v);
      return apiFetch<R>(path, {
        method,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    },
    onSuccess: (r, v) => {
      qc.invalidateQueries({ queryKey: ["api-keys"] });
      qc.invalidateQueries({ queryKey: ["webhooks"] });
      qc.invalidateQueries({ queryKey: ["webhook-deliveries"] });
      qc.invalidateQueries({ queryKey: ["audit-log"] });
      if (opts.success) toast.success(opts.success(v, r, demo), demo ? DEMO_NOTE : undefined);
    },
    onError: (e) => toast.error(opts.failure, { description: e.message }),
  });
}

export function useCreateApiKey() {
  return useIntegrationMutation<ApiKeyInput, CreatedApiKey>({
    demo: (v, orgId) => createDemoKey(orgId, v),
    live: (v) => ({ path: "/api-keys", method: "POST", body: v }),
    failure: "Couldn’t create the key",
  });
}

export function useRevokeApiKey() {
  return useIntegrationMutation<ApiKey, ApiKey>({
    demo: (k, orgId) => revokeDemoKey(orgId, k.id),
    live: (k) => ({ path: `/api-keys/${encodeURIComponent(k.id)}/revoke`, method: "POST" }),
    success: (k) => `${k.name} revoked. Requests using it now fail.`,
    failure: "Couldn’t revoke the key",
  });
}

export function useCreateWebhook() {
  return useIntegrationMutation<WebhookParsed, { endpoint: WebhookEndpoint; secret: string }>({
    demo: (v, orgId) => createDemoWebhook(orgId, v),
    live: (v) => ({ path: "/webhooks", method: "POST", body: v }),
    failure: "Couldn’t add the endpoint",
  });
}

export function useUpdateWebhook(id: string) {
  return useIntegrationMutation<WebhookParsed, WebhookEndpoint>({
    demo: (v, orgId) => updateDemoWebhook(orgId, id, v),
    live: (v) => ({ path: `/webhooks/${encodeURIComponent(id)}`, method: "PATCH", body: v }),
    success: () => "Endpoint updated",
    failure: "Couldn’t update the endpoint",
  });
}

export function useSetWebhookStatus(id: string) {
  return useIntegrationMutation<WebhookEndpoint["status"], WebhookEndpoint>({
    demo: (status, orgId) => setDemoWebhookStatus(orgId, id, status),
    live: (status) => ({
      path: `/webhooks/${encodeURIComponent(id)}`,
      method: "PATCH",
      body: { status },
    }),
    success: (status) => (status === "active" ? "Endpoint turned on" : "Endpoint paused"),
    failure: "Couldn’t update the endpoint",
  });
}

export function useRotateSecret(id: string) {
  return useIntegrationMutation<void, { endpoint: WebhookEndpoint; secret: string }>({
    demo: (_v, orgId) => rotateDemoSecret(orgId, id),
    live: () => ({ path: `/webhooks/${encodeURIComponent(id)}/rotate-secret`, method: "POST" }),
    failure: "Couldn’t rotate the secret",
  });
}

export function useDeleteWebhook(id: string) {
  return useIntegrationMutation<void, WebhookEndpoint>({
    demo: (_v, orgId) => deleteDemoWebhook(orgId, id),
    live: () => ({ path: `/webhooks/${encodeURIComponent(id)}`, method: "DELETE" }),
    success: () => "Endpoint deleted",
    failure: "Couldn’t delete the endpoint",
  });
}

export function useSendTest(id: string) {
  return useIntegrationMutation<WebhookEvent, WebhookDelivery>({
    demo: (event, orgId) => sendDemoTest(orgId, id, event),
    live: (event) => ({
      path: `/webhooks/${encodeURIComponent(id)}/test`,
      method: "POST",
      body: { event },
    }),
    success: (event, _r, demo) =>
      demo ? `Test ${event} recorded, not sent` : `Test ${event} queued for delivery`,
    failure: "Couldn’t send the test",
  });
}

/** Recent deliveries across every endpoint, newest first, for the integrations sync history. */
export function useAllDeliveries(endpoints: WebhookEndpoint[] | undefined) {
  const { demo, orgKey, orgId } = useMode();
  return useQueries({
    queries: (endpoints ?? []).map((e) => ({
      queryKey: ["webhook-deliveries", orgKey, e.id],
      queryFn: () =>
        demo
          ? demoCall(() => demoDeliveries(orgId, e.id))
          : apiFetch<{ items: WebhookDelivery[] }>(
              `/webhooks/${encodeURIComponent(e.id)}/deliveries`,
            ).then((r) => r.items),
    })),
    combine: (results) => ({
      isPending: results.some((r) => r.isPending),
      error: results.find((r) => r.error)?.error ?? null,
      data: results
        .flatMap((r) => r.data ?? [])
        .sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
    }),
  });
}
