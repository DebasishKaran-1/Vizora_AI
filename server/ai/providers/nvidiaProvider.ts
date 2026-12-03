import "../../../server/config/env";
import {
  DEFAULT_NVIDIA_MODEL,
  NVIDIA_CHAT_COMPLETIONS_ENDPOINT,
  NVIDIA_TIMEOUT_MS
} from "../../../src/shared/config/llmConfig";
import type { LLMProvider, LLMProviderResult, LLMRequest } from "./llmProvider";
import { ProviderNotConfiguredError } from "../errors/aiErrors";
import { callOpenAICompatibleChatCompletion } from "./providerUtils";

export class NvidiaProvider implements LLMProvider {
  readonly name = "nvidia";
  readonly model = process.env.NVIDIA_MODEL || DEFAULT_NVIDIA_MODEL;

  isConfigured(): boolean {
    return Boolean(process.env.NVIDIA_API_KEY);
  }

  async generate(input: LLMRequest): Promise<LLMProviderResult> {
    const apiKey = process.env.NVIDIA_API_KEY;

    if (!apiKey) {
      throw new ProviderNotConfiguredError(this.name);
    }

    const completion = await callOpenAICompatibleChatCompletion({
      requestId: input.requestId,
      provider: this.name,
      endpoint: process.env.NVIDIA_BASE_URL || NVIDIA_CHAT_COMPLETIONS_ENDPOINT,
      apiKey,
      model: this.model,
      messages: input.messages,
      timeoutMs: NVIDIA_TIMEOUT_MS,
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
