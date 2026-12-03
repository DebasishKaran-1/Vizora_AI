import assert from "node:assert/strict";
import type { LLMProvider, LLMProviderResult, LLMRequest } from "../server/ai/providers/llmProvider";
import { ProviderModelUnavailableError, ProviderRateLimitError, ProviderTimeoutError, ProviderUnavailableError, AIUnavailableError } from "../server/ai/errors/aiErrors";
import { routeLLMRequestWithProviders } from "../server/ai/llmRouter";

const input: LLMRequest = {
  requestId: "test-request",
  messages: [
    {
      role: "user",
      content: "Summarize this dataset."
    }
  ]
};

class MockProvider implements LLMProvider {
  constructor(
    readonly name: string,
    readonly model: string,
    private readonly behavior: "success" | "timeout" | "rate-limit" | "model-unavailable" | "unavailable" | "not-configured"
  ) {}

  isConfigured(): boolean {
    return this.behavior !== "not-configured";
  }

  async generate(): Promise<LLMProviderResult> {
    if (this.behavior === "timeout") {
      throw new ProviderTimeoutError(this.name);
    }

    if (this.behavior === "rate-limit") {
      throw new ProviderRateLimitError(this.name, 429);
    }

    if (this.behavior === "model-unavailable") {
      throw new ProviderModelUnavailableError(this.name, 410);
    }

    if (this.behavior === "unavailable") {
      throw new ProviderUnavailableError(this.name, 500);
    }

    return {
      provider: this.name,
      model: this.model,
      content: "The dataset shows strong revenue growth across all regions, with the North region leading at 1.2M total revenue and a 34% profit margin. The South region follows closely behind.",
      latencyMs: 10
    };
  }
}

let result = await routeLLMRequestWithProviders(input, [new MockProvider("nvidia", "nvidia-test", "success"), new MockProvider("groq", "groq-test", "success")]);
assert.equal(result.provider, "nvidia");
assert.equal(result.fallbackUsed, false);
assert.ok(result.content.includes("strong revenue growth"));

result = await routeLLMRequestWithProviders(input, [new MockProvider("nvidia", "nvidia-test", "timeout"), new MockProvider("groq", "groq-test", "success")]);
assert.equal(result.provider, "groq");
assert.equal(result.fallbackUsed, true);

result = await routeLLMRequestWithProviders(input, [new MockProvider("nvidia", "nvidia-test", "rate-limit"), new MockProvider("groq", "groq-test", "success")]);
assert.equal(result.provider, "groq");

result = await routeLLMRequestWithProviders(input, [new MockProvider("nvidia", "retired-nvidia-model", "model-unavailable"), new MockProvider("groq", "groq-test", "success")]);
assert.equal(result.provider, "groq");
assert.equal(result.fallbackUsed, true);

result = await routeLLMRequestWithProviders(input, [new MockProvider("nvidia", "nvidia-test", "unavailable"), new MockProvider("groq", "groq-test", "success")]);
assert.equal(result.provider, "groq");

result = await routeLLMRequestWithProviders(input, [new MockProvider("nvidia", "nvidia-test", "not-configured"), new MockProvider("groq", "groq-test", "success")]);
assert.equal(result.provider, "groq");
assert.equal(result.attempts[0].outcome, "skipped");

await assert.rejects(
  () => routeLLMRequestWithProviders(input, [new MockProvider("nvidia", "nvidia-test", "timeout"), new MockProvider("groq", "groq-test", "unavailable")]),
  AIUnavailableError
);

await assert.rejects(
  () => routeLLMRequestWithProviders(input, [new MockProvider("nvidia", "nvidia-test", "not-configured"), new MockProvider("groq", "groq-test", "not-configured")]),
  AIUnavailableError
);

console.log("llmRouter tests passed");
