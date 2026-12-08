// Outgoing messages from flow steps. The interpreter only describes a message; whether it may be
// sent (consent, opt-out, contact details) is decided in the database, and the worker renders
// and delivers it through a provider.

export const MESSAGE_CHANNELS = ["email", "sms", "whatsapp", "push"] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

/**
 * The consent purpose each channel needs. Push has none: the customer's own browser
 * subscription (turned on by them, revocable at any time) is the opt-in (phase 6).
 */
export const MESSAGE_CONSENT: Record<MessageChannel, string | null> = {
  email: "marketing_email",
  sms: "marketing_sms",
  whatsapp: "marketing_whatsapp",
  push: null,
};

export type OutgoingMessage =
  | { channel: "email"; subject: string; body: string }
  | { channel: "sms"; body: string }
  | { channel: "whatsapp"; template: string; language: string; variables: string[] }
  /** `url`: a path in the web app ("/me") or an https link opened when the notification is tapped. */
  | { channel: "push"; title: string; body: string; url?: string };

/**
 * Placeholders organisers may use in message text. `{{code}}` is the latest code a "Generate
 * code" step created in the journey; the database fills it in when the message is queued
 * (phase 9), so providers never see it.
 */
export const MESSAGE_PLACEHOLDERS = ["name", "campaign", "code"] as const;
export type MessageVariables = Record<"name" | "campaign", string> & { code?: string };

const PLACEHOLDER = /\{\{\s*([a-z_]+)\s*\}\}/g;

/** Placeholders in `text` that aren't supported, for validation messages. */
export function unknownPlaceholders(text: string): string[] {
  const allowed = new Set<string>(MESSAGE_PLACEHOLDERS);
  return [...text.matchAll(PLACEHOLDER)].map((m) => m[1]!).filter((p) => !allowed.has(p));
}

/** Fills `{{name}}` and `{{campaign}}`. Unknown placeholders are left out. */
export function fillPlaceholders(text: string, vars: MessageVariables): string {
  return text.replace(PLACEHOLDER, (_, key: string) =>
    key in vars ? (vars[key as keyof MessageVariables] ?? "") : "",
  );
}

/** A message ready for a provider: placeholders filled, opt-out link added where needed. */
export type RenderedMessage =
  | { channel: "email"; subject: string; text: string; unsubscribeUrl: string }
  | { channel: "sms"; text: string }
  | { channel: "whatsapp"; template: string; language: string; variables: string[] }
  | { channel: "push"; title: string; body: string; url: string; unsubscribeUrl: string };

/** Where a push notification opens: an https link as is, a path on the web app, else `/me`. */
export function pushTarget(url: string | undefined, webBase: string): string {
  if (url && /^https:\/\//i.test(url)) return url;
  const path = url && url.startsWith("/") && !url.startsWith("//") ? url : "/me";
  return new URL(path, webBase).toString();
}

export function renderMessage(
  message: OutgoingMessage,
  vars: MessageVariables,
  unsubscribeUrl: string,
): RenderedMessage {
  switch (message.channel) {
    case "email":
      return {
        channel: "email",
        subject: fillPlaceholders(message.subject, vars),
        text: `${fillPlaceholders(message.body, vars)}\n\n—\nYou're receiving this because you agreed to updates from ${vars.campaign}. Unsubscribe: ${unsubscribeUrl}`,
        unsubscribeUrl,
      };
    case "sms":
      return {
        channel: "sms",
        text: `${fillPlaceholders(message.body, vars)} Opt out: ${unsubscribeUrl}`,
      };
    case "whatsapp":
      // Opt-out for WhatsApp is part of the approved template and the provider's STOP handling.
      return {
        channel: "whatsapp",
        template: message.template,
        language: message.language,
        variables: message.variables.map((v) => fillPlaceholders(v, vars)),
      };
    case "push":
      // The opt-out link becomes a "Turn off" action on the notification.
      return {
        channel: "push",
        title: fillPlaceholders(message.title, vars),
        body: fillPlaceholders(message.body, vars),
        url: pushTarget(message.url, new URL(unsubscribeUrl).origin),
        unsubscribeUrl,
      };
  }
}
