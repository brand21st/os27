"use client";

import { createClient, type InsForgeClient } from "@insforge/sdk";

/**
 * The browser InsForge client, used only for sign-in and realtime. Business data never goes
 * through it: every read and write goes to the Engage OS API (`lib/dashboard/api.ts`), which
 * receives the access token from this client.
 *
 * NEXT_PUBLIC_INSFORGE_ANON_KEY is the public anon key, safe in the browser. Never put the
 * InsForge API key in a NEXT_PUBLIC_ variable.
 */
let client: InsForgeClient | null = null;

export const insforgeConfigured = Boolean(
  process.env.NEXT_PUBLIC_INSFORGE_URL && process.env.NEXT_PUBLIC_INSFORGE_ANON_KEY,
);

export function getInsforge(): InsForgeClient {
  if (typeof window === "undefined") throw new Error("getInsforge() is browser-only");
  if (!insforgeConfigured) {
    throw new Error("Set NEXT_PUBLIC_INSFORGE_URL and NEXT_PUBLIC_INSFORGE_ANON_KEY.");
  }
  client ??= createClient({
    baseUrl: process.env.NEXT_PUBLIC_INSFORGE_URL!,
    anonKey: process.env.NEXT_PUBLIC_INSFORGE_ANON_KEY!,
  });
  return client;
}

/** A current access token (refreshed when close to expiry), or null when signed out. */
export async function accessToken(): Promise<string | null> {
  if (!insforgeConfigured || typeof window === "undefined") return null;
  return getInsforge().getHttpClient().getValidAccessToken(60);
}
