import { ServiceUnavailableException } from "@nestjs/common";
import OpenAI from "openai";
import type { Env } from "../config/env.js";

/** One structured call: the model must answer by calling `tool` once. */
export interface AiToolRequest {
  system: string;
  messages: { role: "user" | "assistant"; content: string }[];
  tool: { name: string; description: string; parameters: Record<string, unknown> };
  maxTokens?: number;
}

export interface AiToolResult {
  /** The tool arguments, parsed from JSON but not yet validated. */
  input: unknown;
  model: string;
  usage?: { inputTokens: number; outputTokens: number };
}

/** The only way the API talks to a model. Swappable in tests and for other providers. */
export interface AiProvider {
  readonly available: boolean;
  readonly model: string | null;
  callTool(request: AiToolRequest): Promise<AiToolResult>;
}

export const AI_PROVIDER = Symbol("AI_PROVIDER");

export const aiUnavailable = () =>
  new ServiceUnavailableException({
    message: "AI isn't set up for this workspace yet.",
    errorCode: "AI_NOT_CONFIGURED",
  });

export const aiFailed = (message = "The AI service didn't give a usable answer. Try again.") =>
  new ServiceUnavailableException({ message, errorCode: "AI_UNAVAILABLE" });

export class UnconfiguredAiProvider implements AiProvider {
  readonly available = false;
  readonly model = null;
  callTool(): Promise<AiToolResult> {
    return Promise.reject(aiUnavailable());
  }
}

/** OpenRouter through its OpenAI-compatible API. The key never leaves the server. */
export class OpenRouterProvider implements AiProvider {
  readonly available = true;
  readonly model: string;
  readonly #client: OpenAI;

  constructor(
    env: Pick<Env, "OPENROUTER_API_KEY" | "OPENROUTER_MODEL" | "AI_TIMEOUT_MS" | "WEB_APP_URL">,
  ) {
    this.model = env.OPENROUTER_MODEL;
    this.#client = new OpenAI({
      baseURL: "https://openrouter.ai/api/v1",
      apiKey: env.OPENROUTER_API_KEY,
      timeout: env.AI_TIMEOUT_MS,
      maxRetries: 1,
      defaultHeaders: { "HTTP-Referer": env.WEB_APP_URL, "X-Title": "Engage OS" },
    });
  }

  async callTool(request: AiToolRequest): Promise<AiToolResult> {
    let completion: OpenAI.Chat.Completions.ChatCompletion;
    try {
      completion = await this.#client.chat.completions.create({
        model: this.model,
        max_tokens: request.maxTokens ?? 8000,
        temperature: 0.2,
        messages: [{ role: "system", content: request.system }, ...request.messages],
        tools: [{ type: "function", function: request.tool }],
        tool_choice: { type: "function", function: { name: request.tool.name } },
      });
    } catch (error) {
      // Provider errors can echo request details; keep them out of the response.
      const status = error instanceof OpenAI.APIError ? error.status : undefined;
      throw aiFailed(
        status === 429
          ? "The AI service is busy. Try again in a minute."
          : "The AI service couldn't be reached. Try again.",
      );
    }
    const call = completion.choices[0]?.message.tool_calls?.find(
      (c) => c.type === "function" && c.function.name === request.tool.name,
    );
    if (!call || call.type !== "function") throw aiFailed();
    let input: unknown;
    try {
      input = JSON.parse(call.function.arguments);
    } catch {
      throw aiFailed();
    }
    return {
      input,
      model: completion.model,
      ...(completion.usage && {
        usage: {
          inputTokens: completion.usage.prompt_tokens,
          outputTokens: completion.usage.completion_tokens,
        },
      }),
    };
  }
}

export function createAiProvider(env: Env): AiProvider {
  return env.OPENROUTER_API_KEY ? new OpenRouterProvider(env) : new UnconfiguredAiProvider();
}
