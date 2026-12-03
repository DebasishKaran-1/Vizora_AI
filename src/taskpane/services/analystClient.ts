import type { AnalysisPlan, AnalysisState, AnalystConversationMessage, AnalystRequestContext, SelectedDataset } from "../../shared/analysis/analysisPlan";
import type { AnalysisResult } from "../../shared/analysis/analysisResult";
import { createRequestId, trace, REQUEST_ID_HEADER } from "../utils/trace";

export interface AnalyzeResponse {
  success: true;
  requestId: string;
  response: string;
  analysisState: AnalysisState;
  debug: {
    provider: string;
    model: string;
    fallbackUsed: boolean;
    latencyMs: number;
    usedHeuristicPlan: boolean;
    plan: AnalysisPlan;
    analysisResult: AnalysisResult;
  };
}

interface AnalyzeErrorResponse {
  success: false;
  requestId?: string;
  error?: {
    code: string;
    message: string;
  };
}

// Server worst case is 2 LLM calls (planner, interpreter) x 2 providers x 30s provider timeout = 120s.
// Keep the client watchdog above that so a legitimate slow-but-successful fallback never gets
// misreported as a client timeout.
const CLIENT_REQUEST_TIMEOUT_MS = 125_000;

export async function requestAnalysis(input: {
  prompt: string;
  dataContext: AnalystRequestContext;
  dataset: SelectedDataset;
  conversationHistory: AnalystConversationMessage[];
  analysisState: AnalysisState | null;
  requestId?: string;
}): Promise<AnalyzeResponse> {
  const requestId = input.requestId ?? createRequestId();
  const startedAt = Date.now();
  const controller = new AbortController();
  const timeout = window.setTimeout(() => controller.abort(), CLIENT_REQUEST_TIMEOUT_MS);
  const payload = JSON.stringify(input);

  trace(requestId, "dispatch", { promptLength: input.prompt.length, payloadBytes: payload.length, origin: window.location.origin });

  let response: Response;

  try {
    response = await fetch("/api/analyze", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        [REQUEST_ID_HEADER]: requestId
      },
      body: payload,
      signal: controller.signal
    });
  } catch (error) {
    const elapsedMs = Date.now() - startedAt;
    const isAbort = error instanceof DOMException && error.name === "AbortError";

    trace(requestId, isAbort ? "client-timeout" : "fetch-rejected", {
      elapsedMs,
      errorName: error instanceof Error ? error.name : typeof error,
      errorMessage: error instanceof Error ? error.message : String(error)
    });

    if (isAbort) {
      throw new Error(`Vizora timed out waiting for a response after ${Math.round(elapsedMs / 1000)}s (requestId=${requestId}).`);
    }

    throw new Error(
      `Vizora could not reach its local server after ${elapsedMs}ms (requestId=${requestId}, ${error instanceof Error ? error.message : "unknown network error"}). Check that the Vizora dev server is running and its certificate is trusted.`
    );
  } finally {
    window.clearTimeout(timeout);
  }

  trace(requestId, "response-headers", {
    elapsedMs: Date.now() - startedAt,
    status: response.status,
    ok: response.ok,
    serverRequestId: response.headers.get(REQUEST_ID_HEADER)
  });

  let body: AnalyzeResponse | AnalyzeErrorResponse;

  try {
    body = (await response.json()) as AnalyzeResponse | AnalyzeErrorResponse;
  } catch (error) {
    trace(requestId, "response-parse-failed", {
      elapsedMs: Date.now() - startedAt,
      status: response.status,
      errorMessage: error instanceof Error ? error.message : String(error)
    });

    throw new Error(`Vizora received an unreadable response from its local server (requestId=${requestId}, status=${response.status}).`);
  }

  trace(requestId, "response-parsed", {
    elapsedMs: Date.now() - startedAt,
    success: body.success,
    serverRequestId: body.requestId
  });

  if (!response.ok || !body.success) {
    const errorBody = body as AnalyzeErrorResponse;
    throw new Error(errorBody.error?.message ?? `Vizora could not analyze that request (requestId=${requestId}).`);
  }

  return body;
}
