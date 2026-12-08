// Outgoing messages from flow steps. The interpreter only describes a message; whether it may be
// sent (consent, opt-out, contact details) is decided in the database, and the worker renders
// and delivers it through a provider.

export const MESSAGE_CHANNELS = ["email", "sms", "whatsapp"] as const;
export type MessageChannel = (typeof MESSAGE_CHANNELS)[number];

/** The consent purpose each channel needs. */
export const MESSAGE_CONSENT: Record<MessageChannel, string> = {
  email: "marketing_email",
  sms: "marketing_sms",
  whatsapp: "marketing_whatsapp",
};

export type OutgoingMessage =
  | { channel: "email"; subject: string; body: string }
  | { channel: "sms"; body: string }
  | { channel: "whatsapp"; template: string; language: string; variables: string[] };

/** Placeholders organisers may use in message text. */
export const MESSAGE_PLACEHOLDERS = ["name", "campaign"] as const;
export type MessageVariables = Record<(typeof MESSAGE_PLACEHOLDERS)[number], string>;

const PLACEHOLDER = /\{\{\s*([a-z_]+)\s*\}\}/g;

/** Placeholders in `text` that aren't supported, for validation messages. */
export function unknownPlaceholders(text: string): string[] {
  const allowed = new Set<string>(MESSAGE_PLACEHOLDERS);
  return [...text.matchAll(PLACEHOLDER)].map((m) => m[1]!).filter((p) => !allowed.has(p));
}

/** Fills `{{name}}` and `{{campaign}}`. Unknown placeholders are left out. */
export function fillPlaceholders(text: string, vars: MessageVariables): string {
  return text.replace(PLACEHOLDER, (_, key: string) =>
    key in vars ? vars[key as keyof MessageVariables] : "",
  );
}

/** A message ready for a provider: placeholders filled, opt-out link added where needed. */
export type RenderedMessage =
  | { channel: "email"; subject: string; text: string; unsubscribeUrl: string }
  | { channel: "sms"; text: string }
  | { channel: "whatsapp"; template: string; language: string; variables: string[] };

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
  }
}
