import "../../../server/config/env";
import { DEFAULT_GROQ_MODEL, GROQ_CHAT_COMPLETIONS_ENDPOINT, PROVIDER_TIMEOUT_MS } from "../../../src/shared/config/llmConfig";
import type { LLMProvider, LLMProviderResult, LLMRequest } from "./llmProvider";
import { ProviderNotConfiguredError } from "../errors/aiErrors";
import { callOpenAICompatibleChatCompletion } from "./providerUtils";

export class GroqProvider implements LLMProvider {
  readonly name = "groq";
  readonly model = process.env.GROQ_MODEL || DEFAULT_GROQ_MODEL;

  isConfigured(): boolean {
    return Boolean(process.env.GROQ_API_KEY);
  }

  async generate(input: LLMRequest): Promise<LLMProviderResult> {
    const apiKey = process.env.GROQ_API_KEY;

    if (!apiKey) {
      throw new ProviderNotConfiguredError(this.name);
    }

    const completion = await callOpenAICompatibleChatCompletion({
      requestId: input.requestId,
      provider: this.name,
      endpoint: process.env.GROQ_BASE_URL || GROQ_CHAT_COMPLETIONS_ENDPOINT,
      apiKey,
      model: this.model,
      messages: input.messages,
      timeoutMs: PROVIDER_TIMEOUT_MS,
      temperature: input.temperature,
      responseFormat: input.responseFormat,
      maxTokens: input.maxTokens
    });

    return {
      provider: this.name,
      model: this.model,
      content: completion.content,
      latencyMs: completion.latencyMs,
      usage: completion.usage,
      truncated: completion.truncated
    };
  }
}
