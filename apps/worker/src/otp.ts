import type pg from "pg";
import type { Logger } from "pino";
import { type MessageSender, SendError } from "./messages.js";

// Delivers WhatsApp OTP codes (phase 13 "WhatsApp OTP" steps). The database hands each code
// out once (claiming clears it) and keeps only a salted hash for checking, so a failed delivery
// isn't retried: the participant asks for a new code. Codes and numbers are never logged.

interface ClaimedCode {
  id: string;
  phone: string;
  template: string;
  language: string;
  code: string;
}

export interface OtpDispatchResult {
  sent: number;
  failed: number;
}

export class OtpDispatcher {
  constructor(
    private readonly db: pg.Pool,
    private readonly sender: MessageSender,
    private readonly log: Logger,
  ) {}

  async dispatch(limit = 50): Promise<OtpDispatchResult> {
    const { rows } = await this.db.query<ClaimedCode>(
      "select * from public.engage_flow_claim_otps($1)",
      [limit],
    );
    const result: OtpDispatchResult = { sent: 0, failed: 0 };
    for (const row of rows) {
      try {
        const { providerMessageId } = await this.sender.send(row.phone, {
          channel: "whatsapp",
          template: row.template,
          language: row.language,
          variables: [row.code],
        });
        await this.record(row.id, true, providerMessageId, null);
        result.sent += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : "Send failed";
        this.log.warn(
          {
            codeId: row.id,
            permanent: error instanceof SendError && error.permanent,
            err: message,
          },
          "whatsapp code send failed",
        );
        await this.record(row.id, false, null, message);
        result.failed += 1;
      }
    }
    return result;
  }

  private async record(
    id: string,
    ok: boolean,
    providerMessageId: string | null,
    error: string | null,
  ) {
    await this.db.query("select public.engage_flow_otp_delivered($1, $2, $3, $4, $5)", [
      id,
      ok,
      this.sender.name,
      providerMessageId,
      error,
    ]);
  }
}
