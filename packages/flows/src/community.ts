import { z } from "zod";
import type { FlowNode } from "./graph.js";
import type { PortDefinition } from "./registry.js";

// Phase 13: WhatsApp OTP, contests and referrals. This file holds the settings those steps
// share and what a participant is shown of them.
// - WhatsApp OTP: the API makes a code with server-side randomness; the database keeps only a
//   salted hash with an expiry and an attempt limit, and the worker delivers the code once
//   through the WhatsApp sender. Flows with the step can't be published until a real WhatsApp
//   provider is configured.
// - Contests: participants send a short written entry before a closing time; organisers
//   shortlist and place entries in the dashboard, then announce the results, which sends each
//   entrant down their placing's path.
// - Referrals: each participant gets an invite link; friends who join the campaign through it
//   are counted, and the step completes at the target.

/** Emitted when a participant enters the right code, or uses up their attempts. */
export const OTP_CHECKED_EVENT = "flow.otp_checked";
/** Emitted when a participant sends their contest entry. */
export const CONTEST_ENTERED_EVENT = "flow.contest_entered";
/** Emitted for each entrant when the organiser announces a contest's results. */
export const CONTEST_RESULT_EVENT = "flow.contest_result";
/** Emitted for the inviter when a friend joins the campaign through their invite link. */
export const REFERRAL_JOINED_EVENT = "flow.referral_joined";

const CONTROL = /[\u0000-\u001f\u007f]/;
const line = (max: number, empty: string) =>
  z
    .string()
    .trim()
    .min(1, empty)
    .max(max, `Keep it to ${max} characters.`)
    .refine((v) => !CONTROL.test(v), { message: "Use a single line of text." });

export const communityText = {
  title: line(80, "Add a title."),
  intro: z.string().trim().max(300),
};

/* ------------------------------------------------------------------ WhatsApp OTP */

export const OTP_LENGTH = 6;
/** Codes one participant can ask for at one step. */
export const OTP_MAX_SENDS = 3;
/** Seconds before another code can be asked for. */
export const OTP_RESEND_SECONDS = 60;
export const OTP_CODE = /^[0-9]{6}$/;

/** A WhatsApp OTP step as the participant sees it: never the template or the code. */
export interface PublicOtp {
  nodeId: string;
  title: string;
  intro: string;
  expiryMinutes: number;
}

export function publicOtp(node: FlowNode): PublicOtp | null {
  if (node.type !== "customer.whatsapp_otp") return null;
  const c = node.config;
  return {
    nodeId: node.id,
    title: String(c.title ?? "") || "Verify your WhatsApp number",
    intro: String(c.intro ?? ""),
    expiryMinutes: Number(c.expiryMinutes) || 10,
  };
}

/* ------------------------------------------------------------------ contest */

export const MAX_PLACINGS = 5;
export const PLACING_PORT = /^place[1-5]$/;

export const placingList = z
  .array(line(40, "Name the placing."))
  .min(1, "Add at least one placing.")
  .max(MAX_PLACINGS, `Use at most ${MAX_PLACINGS} placings.`)
  .refine((ps) => new Set(ps.map((p) => p.toLowerCase())).size === ps.length, {
    message: "Placings must have different names.",
  });

/** One path per placing (`place1`…), then "Not placed" and "No entry". */
export function contestPorts(c: { placings?: unknown }): PortDefinition[] {
  const placings = Array.isArray(c.placings) ? c.placings.map((p) => String(p ?? "")) : [];
  return [
    ...placings.map((label, i) => ({
      id: `place${i + 1}`,
      label: label.slice(0, 28) || `Placing ${i + 1}`,
    })),
    { id: "not_placed", label: "Not placed" },
    { id: "no_entry", label: "No entry" },
  ];
}

/** The placing a port stands for, or null for "not placed" / "no entry". */
export function placingForPort(node: FlowNode, port: string): string | null {
  const m = /^place([1-5])$/.exec(port);
  const placings = Array.isArray(node.config.placings) ? node.config.placings : [];
  const label = m ? placings[Number(m[1]) - 1] : undefined;
  return typeof label === "string" && label ? label : null;
}

/** A contest as the participant sees it. */
export interface PublicContest {
  nodeId: string;
  title: string;
  prompt: string;
  maxLength: number;
  closesAt: string;
  /** True once their entry is in: they then wait for the results. */
  entered: boolean;
}

export function publicContest(node: FlowNode, entered: boolean): PublicContest | null {
  if (node.type !== "engagement.contest") return null;
  const c = node.config;
  return {
    nodeId: node.id,
    title: String(c.title ?? "") || "Contest",
    prompt: String(c.prompt ?? ""),
    maxLength: Number(c.maxLength) || 500,
    closesAt: String(c.closesAt ?? ""),
    entered,
  };
}

/* ------------------------------------------------------------------ referral */

/** Invite codes: 12 lower-case hex characters, made by the database. */
export const REFERRAL_CODE = /^[0-9a-f]{12}$/;
export const MAX_REFERRAL_TARGET = 50;

/** A referral step as the participant sees it. The link itself comes from the API. */
export interface PublicReferral {
  nodeId: string;
  title: string;
  intro: string;
  target: number;
  joined: number;
}

export function publicReferral(node: FlowNode, joined: number): PublicReferral | null {
  if (node.type !== "engagement.referral") return null;
  const c = node.config;
  const target = Number(c.target) || 1;
  return {
    nodeId: node.id,
    title: String(c.title ?? "") || "Invite your friends",
    intro: String(c.intro ?? ""),
    target,
    joined: Math.min(Math.max(joined, 0), target),
  };
}
