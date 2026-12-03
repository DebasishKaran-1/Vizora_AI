export const REQUEST_ID_HEADER = "X-Vizora-Request-Id";

export function createRequestId(prefix = "vz_cl"): string {
  return `${prefix}_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
}

export function trace(requestId: string, stage: string, detail?: Record<string, unknown>) {
  console.log(`[Vizora trace] requestId=${requestId} stage=${stage}`, detail ?? "");
}
