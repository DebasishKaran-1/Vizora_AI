import type { LLMProvider, LLMProviderResult, LLMRequest } from "./providers/llmProvider";
import { GroqProvider } from "./providers/groqProvider";
import { NvidiaProvider } from "./providers/nvidiaProvider";
import { AIUnavailableError, ProviderError, ProviderNotConfiguredError } from "./errors/aiErrors";

const MIN_INTERPRETER_CONTENT_LENGTH = 80;

export interface RoutedLLMProviderResult extends LLMProviderResult {
  fallbackUsed: boolean;
  attempts: {
    provider: string;
    model: string;
    outcome: "success" | "failed" | "skipped";
    reason?: string;
    latencyMs?: number;
  }[];
}

function createProviderByName(name: string): LLMProvider | null {
  if (name === "nvidia") {
    return new NvidiaProvider();
  }

  if (name === "groq") {
    return new GroqProvider();
  }

  return null;
}

function getProviderOrder(): LLMProvider[] {
  const primaryName = process.env.LLM_PRIMARY || "nvidia";
  const fallbackName = process.env.LLM_FALLBACK || "groq";
  const providers = [createProviderByName(primaryName), createProviderByName(fallbackName)].filter((provider): provider is LLMProvider => provider !== null);
  const seen = new Set<string>();

  return providers.filter((provider) => {
    if (seen.has(provider.name)) {
      return false;
    }

    seen.add(provider.name);
    return true;
  });
}

function isFallbackEligible(error: unknown): boolean {
  if (error instanceof ProviderNotConfiguredError) {
    return true;
  }

  if (error instanceof ProviderError) {
    return (
      error.code === "TIMEOUT" ||
      error.code === "RATE_LIMIT" ||
      error.code === "UNAVAILABLE" ||
      error.code === "MODEL_UNAVAILABLE" ||
      error.code === "BAD_RESPONSE" ||
      error.code === "AUTH" ||
      error.code === "PERMISSION"
    );
  }

  return false;
}

export async function routeLLMRequest(input: LLMRequest): Promise<RoutedLLMProviderResult> {
  const providers = getProviderOrder();
  return routeLLMRequestWithProviders(input, providers);
}

export async function routeLLMRequestWithProviders(input: LLMRequest, providers: LLMProvider[]): Promise<RoutedLLMProviderResult> {
  const attempts: RoutedLLMProviderResult["attempts"] = [];

  if (providers.length === 0) {
    throw new AIUnavailableError("No LLM provider is configured.");
  }

  let configuredProviderCount = 0;

  for (const [index, provider] of providers.entries()) {
    if (!provider.isConfigured()) {
      attempts.push({
        provider: provider.name,
        model: provider.model,
        outcome: "skipped",
        reason: "not_configured"
      });
      continue;
    }

    configuredProviderCount += 1;

    try {
      console.log(`[Vizora router] requestId=${input.requestId ?? "none"} attempt provider=${provider.name} model=${provider.model}`);
      const result = await provider.generate(input);

      const contentLength = result.content.trim().length;
      const isTooShort = input.responseFormat !== "json_object" && contentLength < MIN_INTERPRETER_CONTENT_LENGTH;

      if (isTooShort || result.truncated) {
        const reason = result.truncated
          ? `truncated (finish_reason=length, ${contentLength} chars)`
          : `too short (${contentLength} chars, min=${MIN_INTERPRETER_CONTENT_LENGTH})`;

        console.warn(`[Vizora router] requestId=${input.requestId ?? "none"} unusable response provider=${provider.name}: ${reason}`);

        attempts.push({
          provider: provider.name,
          model: provider.model,
          outcome: "failed",
          reason,
          latencyMs: result.latencyMs
        });

        continue;
      }

      attempts.push({
        provider: provider.name,
        model: provider.model,
        outcome: "success",
        latencyMs: result.latencyMs
      });

      console.log(`[Vizora router] requestId=${input.requestId ?? "none"} success provider=${provider.name} model=${provider.model} fallbackUsed=${index > 0} latencyMs=${result.latencyMs}`);

      return {
        ...result,
        fallbackUsed: index > 0,
        attempts
      };
    } catch (error) {
      attempts.push({
        provider: provider.name,
        model: provider.model,
        outcome: "failed",
        reason: error instanceof Error ? error.message : "unknown_error"
      });

      console.warn(`[Vizora router] requestId=${input.requestId ?? "none"} failed provider=${provider.name}`, error instanceof ProviderError ? error.code : error);

      if (!isFallbackEligible(error)) {
        break;
      }
    }
  }

  if (configuredProviderCount === 0) {
    throw new AIUnavailableError("No LLM provider is configured.", attempts);
  }

  throw new AIUnavailableError(undefined, attempts);
}
