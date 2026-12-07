"use server";

import {
  waitlistSchema,
  type WaitlistField,
  type WaitlistState,
} from "@/lib/waitlist-schema";

export async function joinWaitlist(
  _prev: WaitlistState,
  formData: FormData,
): Promise<WaitlistState> {
  // Honeypot: real people never fill this hidden field.
  if (String(formData.get("company_website") ?? "").length > 0) {
    return { status: "success", intent: "early-access" };
  }

  const parsed = waitlistSchema.safeParse({
    name: formData.get("name") ?? "",
    email: formData.get("email") ?? "",
    businessName: formData.get("businessName") ?? "",
    businessType: formData.get("businessType") ?? "",
    intent: formData.get("intent") ?? "early-access",
    message: formData.get("message") ?? "",
  });

  if (!parsed.success) {
    const fieldErrors: Partial<Record<WaitlistField, string>> = {};
    for (const issue of parsed.error.issues) {
      const key = issue.path[0] as WaitlistField;
      if (!fieldErrors[key]) fieldErrors[key] = issue.message;
    }
    return { status: "error", message: "Check the highlighted fields.", fieldErrors };
  }

  const baseUrl = process.env.INSFORGE_BASE_URL;
  const apiKey = process.env.INSFORGE_API_KEY;
  if (!baseUrl || !apiKey) {
    console.error("[waitlist] INSFORGE_BASE_URL or INSFORGE_API_KEY is not set");
    return {
      status: "error",
      message: "Sign-ups aren't connected yet. Please try again later.",
    };
  }

  const d = parsed.data;
  try {
    const res = await fetch(`${baseUrl}/api/database/records/waitlist`, {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify([
        {
          name: d.name,
          email: d.email.toLowerCase(),
          business_name: d.businessName || null,
          business_type: d.businessType,
          intent: d.intent,
          message: d.message || null,
        },
      ]),
      cache: "no-store",
    });

    if (res.status === 409) {
      return { status: "success", intent: d.intent, duplicate: true };
    }
    if (!res.ok) {
      console.error("[waitlist] insert failed", res.status, await res.text());
      return {
        status: "error",
        message: "We couldn't save your request. Please try again in a moment.",
      };
    }
    return { status: "success", intent: d.intent };
  } catch (err) {
    console.error("[waitlist] network error", err);
    return {
      status: "error",
      message: "We couldn't reach the server. Check your connection and try again.",
    };
  }
}
