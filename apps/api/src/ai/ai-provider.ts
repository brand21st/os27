import { Inject, Injectable, Logger } from "@nestjs/common";
import { ENV, type Env } from "../config/env.js";

export interface JsonCompletionRequest {
  system: string;
  user: string;
  /** Name and JSON Schema the model's reply must follow. */
  schemaName: string;
  schema: Record<string, unknown>;
  maxTokens?: number;
}

export type AiFailure = "not_configured" | "busy" | "refused" | "failed";

export class AiProviderError extends Error {
  constructor(
    readonly failure: AiFailure,
    message: string,
  ) {
    super(message);
    this.name = "AiProviderError";
  }
}

/** Model access for business features. Swap the implementation without touching callers. */
export abstract class AiProvider {
  /** Returns the parsed JSON reply. Throws AiProviderError. */
  abstract completeJson(req: JsonCompletionRequest): Promise<unknown>;
}

const OPENROUTER_URL = "https://openrouter.ai/api/v1/chat/completions";
const TIMEOUT_MS = 90_000;

type Fetch = typeof fetch;

interface ChatCompletion {
  choices?: {
    finish_reason?: string | null;
    message?: { content?: string | null; refusal?: string | null };
  }[];
}

/** OpenRouter (OpenAI-compatible) with the InsForge-provisioned key. */
@Injectable()
export class OpenRouterAiProvider extends AiProvider {
  private readonly logger = new Logger("OpenRouter");
  private fetchImpl: Fetch = (...args) => fetch(...args);

  constructor(@Inject(ENV) private readonly env: Env) {
    super();
  }

  /** Test seam. */
  useFetch(fetchImpl: Fetch): this {
    this.fetchImpl = fetchImpl;
    return this;
  }

  async completeJson(req: JsonCompletionRequest): Promise<unknown> {
    const key = this.env.OPENROUTER_API_KEY;
    if (!key) throw new AiProviderError("not_configured", "AI is not configured on this server.");

    let res: Response;
    try {
      res = await this.fetchImpl(OPENROUTER_URL, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body: JSON.stringify({
          model: this.env.OPENROUTER_MODEL,
          max_tokens: req.maxTokens ?? 16_000,
          messages: [
            { role: "system", content: req.system },
            { role: "user", content: req.user },
          ],
          response_format: {
            type: "json_schema",
            json_schema: { name: req.schemaName, strict: true, schema: req.schema },
          },
        }),
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (error) {
      this.logger.warn(`OpenRouter unreachable: ${(error as Error).message}`);
      throw new AiProviderError("busy", "The AI service didn't respond in time.");
    }

    if (res.status === 429 || res.status >= 500) {
      throw new AiProviderError("busy", `The AI service is busy (HTTP ${res.status}).`);
    }
    if (!res.ok) {
      this.logger.error(`OpenRouter HTTP ${res.status}: ${(await res.text()).slice(0, 500)}`);
      throw new AiProviderError("failed", "The AI request was rejected.");
    }

    const body = (await res.json()) as ChatCompletion;
    const choice = body.choices?.[0];
    if (choice?.message?.refusal || choice?.finish_reason === "content_filter") {
      throw new AiProviderError("refused", "The AI declined this request.");
    }
    if (choice?.finish_reason === "length") {
      throw new AiProviderError("failed", "The AI reply was cut off.");
    }
    const text = stripCodeFence(choice?.message?.content ?? "");
    try {
      return JSON.parse(text);
    } catch {
      throw new AiProviderError("failed", "The AI reply wasn't valid JSON.");
    }
  }
}

/** Some models wrap JSON in ```json fences even with a schema; accept both. */
export function stripCodeFence(text: string): string {
  const t = text.trim();
  const m = /^```(?:json)?\s*([\s\S]*?)\s*```$/.exec(t);
  return m?.[1] ?? t;
}
