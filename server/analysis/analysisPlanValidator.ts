import type { DataProfile } from "../../src/taskpane/types/dataProfile";
import type { AnalysisPlan } from "../../src/shared/analysis/analysisPlan";

const analystIntents = new Set([
  "overview",
  "executive_summary",
  "key_insights",
  "comparison",
  "trend",
  "anomaly_detection",
  "driver_analysis",
  "correlation",
  "data_quality",
  "calculated_metric",
  "ranking",
  "distribution",
  "follow_up",
  "discount_analysis",
  "risk_investigation",
  "general_question"
]);

const operationTypes = new Set([
  "aggregate",
  "group",
  "compare",
  "compare_cross",
  "rank",
  "trend",
  "correlate",
  "detect_outliers",
  "check_quality",
  "calculate_metric",
  "contribution_analysis",
  "filter",
  "segment",
  "distribution",
  "discount_band_analysis",
  "risk_investigation",
  "loss_concentration"
]);

const aggregations = new Set(["sum", "average", "count", "distinctCount", "min", "max", "median", "standardDeviation", null]);
const metricNames = new Set(["profit_margin", "growth_percent", "variance", "variance_percent", "contribution_percent", "cagr", null]);

export interface ValidationResult {
  ok: boolean;
  errors: string[];
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

export function validateAnalysisPlan(plan: unknown, dataProfile: DataProfile): ValidationResult {
  const errors: string[] = [];
  const fields = new Set(dataProfile.columns.map((column) => column.name));

  if (!plan || typeof plan !== "object") {
    return { ok: false, errors: ["AnalysisPlan must be an object."] };
  }

  const candidate = plan as AnalysisPlan;

  if (!analystIntents.has(candidate.intent)) {
    errors.push("Invalid analysis intent.");
  }

  if (typeof candidate.objective !== "string") {
    errors.push("Analysis objective must be a string.");
  }

  if (!Array.isArray(candidate.operations)) {
    errors.push("Analysis operations must be an array.");
    return { ok: false, errors };
  }

  candidate.operations.forEach((operation, index) => {
    if (!operation || typeof operation !== "object") {
      errors.push(`Operation ${index + 1} must be an object.`);
      return;
    }

    if (typeof operation.id !== "string") {
      errors.push(`Operation ${index + 1} must have an id.`);
    }

    if (!operationTypes.has(operation.type)) {
      errors.push(`Operation ${index + 1} has an invalid type.`);
    }

    if (!isStringArray(operation.fields) || !isStringArray(operation.dimensions) || !isStringArray(operation.metrics)) {
      errors.push(`Operation ${index + 1} field references must be string arrays.`);
      return;
    }

    for (const field of [...operation.fields, ...operation.dimensions, ...operation.metrics]) {
      if (!fields.has(field)) {
        errors.push(`Unknown field: ${field}`);
      }
    }

    for (const filter of operation.filters ?? []) {
      if (!fields.has(filter.field)) {
        errors.push(`Unknown filter field: ${filter.field}`);
      }
    }

    if (!aggregations.has(operation.aggregation)) {
      errors.push(`Operation ${index + 1} has an invalid aggregation.`);
    }

    if (!["ascending", "descending", "none"].includes(operation.sort)) {
      errors.push(`Operation ${index + 1} has an invalid sort.`);
    }

    if (!(operation.limit === null || (Number.isInteger(operation.limit) && operation.limit > 0))) {
      errors.push(`Operation ${index + 1} has an invalid limit.`);
    }

    if (!metricNames.has(operation.metricName)) {
      errors.push(`Operation ${index + 1} has an invalid metricName.`);
    }
  });

  return { ok: errors.length === 0, errors };
}
