import type { LLMMessage, LLMUsage } from "./llmProvider";
import {
  ProviderAuthError,
  ProviderModelUnavailableError,
  ProviderPermissionError,
  ProviderRateLimitError,
  ProviderTimeoutError,
  ProviderUnavailableError
} from "../errors/aiErrors";

interface OpenAIChatResponse {
  choices?: {
    message?: {
      content?: string | null;
      reasoning_content?: string;
    };
    finish_reason?: string;
  }[];
  usage?: {
    prompt_tokens?: number;
    completion_tokens?: number;
    total_tokens?: number;
  };
}

export function normalizeUsage(usage: OpenAIChatResponse["usage"]): LLMUsage | undefined {
  if (!usage) {
    return undefined;
  }

  return {
    inputTokens: usage.prompt_tokens,
    outputTokens: usage.completion_tokens,
    totalTokens: usage.total_tokens
  };
}

const MAX_RETRIES = 2;
const BASE_DELAY_MS = 1000;
const MAX_RETRY_DELAY_MS = 10_000;
const RETRYABLE_STATUS_CODES = new Set([429, 500, 502, 503]);
const NON_RETRYABLE_STATUS_CODES = new Set([401, 403, 404, 410]);

function parseRetryAfterMs(headers: Headers): number | null {
  const header = headers.get("retry-after");
  if (!header) return null;
  const seconds = Number(header);
  if (Number.isFinite(seconds) && seconds > 0) return Math.min(seconds * 1000, MAX_RETRY_DELAY_MS);
  const date = Date.parse(header);
  if (!Number.isNaN(date)) return Math.max(0, Math.min(date - Date.now(), MAX_RETRY_DELAY_MS));
  return null;
}

function computeRetryDelay(attempt: number, retryAfterMs: number | null): number {
  const jitter = Math.random() * 500;
  if (retryAfterMs !== null) return retryAfterMs + jitter;
  return Math.min(BASE_DELAY_MS * Math.pow(2, attempt), MAX_RETRY_DELAY_MS) + jitter;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export async function callOpenAICompatibleChatCompletion(input: {
  requestId?: string;
  provider: string;
  endpoint: string;
  apiKey: string;
  model: string;
  messages: LLMMessage[];
  timeoutMs: number;
  temperature?: number;
  responseFormat?: "text" | "json_object";
  maxTokens?: number;
}): Promise<{ content: string; usage?: LLMUsage; latencyMs: number; truncated: boolean }> {
  const startedAt = Date.now();

  const body: Record<string, unknown> = {
    model: input.model,
    messages: input.messages,
    temperature: input.temperature ?? 0.2
  };

  if (input.maxTokens) {
    body.max_tokens = input.maxTokens;
  }

  if (input.responseFormat === "json_object") {
    body.response_format = { type: "json_object" };
  }

  const bodyJson = JSON.stringify(body);

  console.info(`[Vizora provider] requestId=${input.requestId ?? "none"} request provider=${input.provider}`, {
    endpoint: input.endpoint,
    method: "POST",
    model: input.model,
    messageCount: input.messages.length,
    messageLengths: input.messages.map((message) => message.content.length),
    maxTokens: input.maxTokens ?? "default",
    responseFormat: input.responseFormat ?? "text"
  });

  let lastError: unknown = null;

  for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
    if (attempt > 0) {
      const retryAfterMs = lastError instanceof ProviderRateLimitError ? lastError.retryAfterMs ?? null : null;
      const delay = computeRetryDelay(attempt - 1, retryAfterMs);
      console.info(`[Vizora provider] requestId=${input.requestId ?? "none"} retry attempt=${attempt} delay=${Math.round(delay)}ms provider=${input.provider}`);
      await sleep(delay);
    }

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), input.timeoutMs);

    try {
      const response = await fetch(input.endpoint, {
        method: "POST",
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${input.apiKey}`,
          "Content-Type": "application/json"
        },
        body: bodyJson
      });

      if (!response.ok) {
        const responseText = await response.text().catch(() => "");
        const providerMessage = getProviderErrorMessage(responseText);

        console.warn(`[Vizora provider] requestId=${input.requestId ?? "none"} HTTP error provider=${input.provider}`, {
          endpoint: input.endpoint,
          status: response.status,
          statusText: response.statusText,
          attempt,
          body: responseText.slice(0, 1000)
        });

        if (NON_RETRYABLE_STATUS_CODES.has(response.status)) {
          if (response.status === 401) throw new ProviderAuthError(input.provider, response.status);
          if (response.status === 403) throw new ProviderPermissionError(input.provider, response.status);
          throw new ProviderModelUnavailableError(input.provider, response.status, providerMessage || undefined);
        }

        if (response.status === 429) {
          const retryAfter = parseRetryAfterMs(response.headers);
          lastError = new ProviderRateLimitError(input.provider, response.status, retryAfter ?? undefined);
          if (attempt < MAX_RETRIES && (retryAfter === null || retryAfter <= 5000)) continue;
          throw lastError;
        }

        if (RETRYABLE_STATUS_CODES.has(response.status)) {
          lastError = new ProviderUnavailableError(input.provider, response.status);
          if (attempt < MAX_RETRIES) continue;
          throw lastError;
        }

        throw new ProviderUnavailableError(input.provider, response.status);
      }

      const result = (await response.json()) as OpenAIChatResponse;
      const choice = result.choices?.[0];
      const content = choice?.message?.content;
      const reasoningContent = (choice?.message as Record<string, unknown> | undefined)?.reasoning_content as string | undefined;
      const finishReason = choice?.finish_reason;
      const truncated = finishReason === "length";
      const latencyMs = Date.now() - startedAt;

      console.info(`[Vizora provider] requestId=${input.requestId ?? "none"} response provider=${input.provider}`, {
        status: response.status,
        latencyMs,
        hasContent: Boolean(content),
        hasReasoningContent: Boolean(reasoningContent),
        reasoningContentLength: reasoningContent?.length,
        finishReason,
        truncated,
        attempt,
        usage: normalizeUsage(result.usage)
      });

      if (!content) {
        if (reasoningContent) {
          console.warn(`[Vizora provider] requestId=${input.requestId ?? "none"} reasoning model returned reasoning_content (${reasoningContent.length} chars) but no content — token budget likely consumed by reasoning`, {
            provider: input.provider,
            model: input.model,
            finishReason,
            usage: normalizeUsage(result.usage)
          });
          throw new ProviderModelUnavailableError(input.provider, response.status, "reasoning model budget exhaustion — content null");
        }

        lastError = new ProviderUnavailableError(input.provider, response.status);
        if (attempt < MAX_RETRIES) continue;
        throw lastError;
      }

      return { content, usage: normalizeUsage(result.usage), latencyMs, truncated };
    } catch (error) {
      clearTimeout(timeout);

      if (error instanceof DOMException && error.name === "AbortError") {
        console.warn(`[Vizora provider] requestId=${input.requestId ?? "none"} timeout provider=${input.provider}`, {
          endpoint: input.endpoint,
          model: input.model,
          timeoutMs: input.timeoutMs,
          attempt
        });
        throw new ProviderTimeoutError(input.provider);
      }

      if (error instanceof ProviderAuthError || error instanceof ProviderPermissionError || error instanceof ProviderModelUnavailableError) {
        throw error;
      }

      if (error instanceof ProviderRateLimitError || error instanceof ProviderUnavailableError) {
        if (attempt >= MAX_RETRIES) throw error;
        lastError = error;
        continue;
      }

      console.warn(`[Vizora provider] requestId=${input.requestId ?? "none"} exception provider=${input.provider}`, {
        endpoint: input.endpoint,
        model: input.model,
        attempt,
        error: error instanceof Error ? error.message : "unknown_error"
      });
      throw error;
    } finally {
      clearTimeout(timeout);
    }
  }

  throw lastError ?? new ProviderUnavailableError(input.provider);
}

function getProviderErrorMessage(responseText: string): string | null {
  if (!responseText) {
    return null;
  }

  try {
    const parsed = JSON.parse(responseText) as { detail?: unknown; message?: unknown; title?: unknown };
    const detail = typeof parsed.detail === "string" ? parsed.detail : undefined;
    const message = typeof parsed.message === "string" ? parsed.message : undefined;
    const title = typeof parsed.title === "string" ? parsed.title : undefined;

    return detail || message || title || null;
  } catch {
    return responseText.slice(0, 300);
  }
}
