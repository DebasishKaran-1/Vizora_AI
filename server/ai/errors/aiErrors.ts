export type ProviderErrorCode =
  | "AUTH"
  | "PERMISSION"
  | "RATE_LIMIT"
  | "TIMEOUT"
  | "UNAVAILABLE"
  | "MODEL_UNAVAILABLE"
  | "BAD_RESPONSE"
  | "NOT_CONFIGURED";

export class ProviderError extends Error {
  constructor(
    message: string,
    public readonly code: ProviderErrorCode,
    public readonly provider: string,
    public readonly statusCode?: number
  ) {
    super(message);
  }
}

export class ProviderTimeoutError extends ProviderError {
  constructor(provider: string) {
    super("Provider request timed out.", "TIMEOUT", provider);
  }
}

export class ProviderRateLimitError extends ProviderError {
  public readonly retryAfterMs?: number;

  constructor(provider: string, statusCode?: number, retryAfterMs?: number) {
    super("Provider rate limited the request.", "RATE_LIMIT", provider, statusCode);
    this.retryAfterMs = retryAfterMs;
  }
}

export class ProviderAuthError extends ProviderError {
  constructor(provider: string, statusCode?: number) {
    super("Provider authentication failed.", "AUTH", provider, statusCode);
  }
}

export class ProviderPermissionError extends ProviderError {
  constructor(provider: string, statusCode?: number) {
    super("Provider permission denied.", "PERMISSION", provider, statusCode);
  }
}

export class ProviderUnavailableError extends ProviderError {
  constructor(provider: string, statusCode?: number) {
    super("Provider is unavailable.", "UNAVAILABLE", provider, statusCode);
  }
}

export class ProviderModelUnavailableError extends ProviderError {
  constructor(provider: string, statusCode?: number, message = "Provider model or endpoint is unavailable.") {
    super(message, "MODEL_UNAVAILABLE", provider, statusCode);
  }
}

export class ProviderNotConfiguredError extends ProviderError {
  constructor(provider: string) {
    super("Provider is not configured.", "NOT_CONFIGURED", provider);
  }
}

export interface AIUnavailableAttempt {
  provider: string;
  model: string;
  outcome: "success" | "repair_success" | "failed" | "skipped";
  reason?: string;
  latencyMs?: number;
}

export class AIUnavailableError extends Error {
  constructor(
    message = "Vizora's AI is temporarily unavailable. Try again shortly.",
    public readonly attempts: AIUnavailableAttempt[] = []
  ) {
    super(message);
  }
}
