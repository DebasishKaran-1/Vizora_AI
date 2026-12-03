export interface LLMMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface LLMRequest {
  requestId?: string;
  messages: LLMMessage[];
  temperature?: number;
  responseFormat?: "text" | "json_object";
  maxTokens?: number;
}

export interface LLMUsage {
  inputTokens?: number;
  outputTokens?: number;
  totalTokens?: number;
}

export interface LLMProviderResult {
  provider: string;
  model: string;
  content: string;
  latencyMs: number;
  usage?: LLMUsage;
  truncated?: boolean;
}

export interface LLMProvider {
  readonly name: string;
  readonly model: string;
  isConfigured(): boolean;
  generate(input: LLMRequest): Promise<LLMProviderResult>;
}
