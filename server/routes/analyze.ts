import type { IncomingMessage, ServerResponse } from "node:http";
import { analyzeDataset } from "../ai/analystService";

const REQUEST_ID_HEADER = "x-vizora-request-id";
const requestIdPattern = /^[A-Za-z0-9_-]{1,64}$/;

function sendJson(response: ServerResponse, statusCode: number, body: unknown, requestId: string) {
  response.statusCode = statusCode;
  response.setHeader("Content-Type", "application/json");
  response.setHeader("X-Vizora-Request-Id", requestId);
  response.end(JSON.stringify(body));
}

function readBody(request: IncomingMessage): Promise<unknown> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];

    request.on("data", (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });

    request.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"));
      } catch (error) {
        reject(error);
      }
    });

    request.on("error", reject);
  });
}

// Prefer the client-generated id so one id spans the whole Excel -> server -> provider chain.
function resolveRequestId(request: IncomingMessage): string {
  const header = request.headers[REQUEST_ID_HEADER];
  const headerValue = Array.isArray(header) ? header[0] : header;

  if (headerValue && requestIdPattern.test(headerValue)) {
    return headerValue;
  }

  return `vz_an_${Math.random().toString(36).slice(2, 10)}`;
}

export async function handleAnalyzeRoute(request: IncomingMessage, response: ServerResponse) {
  const requestId = resolveRequestId(request);
  const receivedAt = Date.now();

  console.log(`[Vizora analyze] requestId=${requestId} received`, {
    method: request.method,
    url: request.url,
    contentLength: request.headers["content-length"] ?? "unknown"
  });

  try {
    const body = (await readBody(request)) as Record<string, unknown>;

    console.log(`[Vizora analyze] requestId=${requestId} body-parsed`, {
      elapsedMs: Date.now() - receivedAt
    });

    const prompt = typeof body.prompt === "string" ? body.prompt.trim() : "";

    if (!prompt) {
      sendJson(
        response,
        400,
        {
          success: false,
          requestId,
          error: {
            code: "INVALID_REQUEST",
            message: "Enter a question for Vizora."
          }
        },
        requestId
      );
      return;
    }

    if (!body.dataContext || !body.dataset) {
      sendJson(
        response,
        400,
        {
          success: false,
          requestId,
          error: {
            code: "MISSING_CONTEXT",
            message: "Add Excel context first."
          }
        },
        requestId
      );
      return;
    }

    const result = await analyzeDataset({
      requestId,
      prompt,
      dataContext: body.dataContext as never,
      dataset: body.dataset as never,
      conversationHistory: Array.isArray(body.conversationHistory) ? (body.conversationHistory as never) : [],
      analysisState: body.analysisState ? (body.analysisState as never) : null
    });

    console.log(`[Vizora analyze] requestId=${requestId} completed`, {
      elapsedMs: Date.now() - receivedAt,
      provider: result.provider,
      model: result.model,
      fallbackUsed: result.fallbackUsed
    });

    sendJson(
      response,
      200,
      {
        success: true,
        requestId,
        response: result.response,
        analysisState: result.analysisState,
        debug: {
          provider: result.provider,
          model: result.model,
          fallbackUsed: result.fallbackUsed,
          latencyMs: result.latencyMs,
          usedHeuristicPlan: result.usedHeuristicPlan,
          plan: result.plan,
          analysisResult: result.result
        }
      },
      requestId
    );
  } catch (error) {
    console.error(`[Vizora analyze] requestId=${requestId} failed`, {
      elapsedMs: Date.now() - receivedAt,
      error: error instanceof Error ? error.message : error
    });
    sendJson(
      response,
      500,
      {
        success: false,
        requestId,
        error: {
          code: "ANALYSIS_FAILED",
          message: "Vizora could not analyze that request. Try a narrower question about the selected data."
        }
      },
      requestId
    );
  }
}
