import type { CellValue, DataProfile, DataType } from "../../taskpane/types/dataProfile";

export type AnalystIntent =
  | "overview"
  | "executive_summary"
  | "key_insights"
  | "comparison"
  | "trend"
  | "anomaly_detection"
  | "driver_analysis"
  | "correlation"
  | "data_quality"
  | "calculated_metric"
  | "ranking"
  | "distribution"
  | "follow_up"
  | "discount_analysis"
  | "risk_investigation"
  | "general_question";

export type AnalysisOperationType =
  | "aggregate"
  | "group"
  | "compare"
  | "compare_cross"
  | "rank"
  | "trend"
  | "correlate"
  | "detect_outliers"
  | "check_quality"
  | "calculate_metric"
  | "contribution_analysis"
  | "filter"
  | "segment"
  | "distribution"
  | "discount_band_analysis"
  | "risk_investigation"
  | "loss_concentration";

export type AnalysisAggregation = "sum" | "average" | "count" | "distinctCount" | "min" | "max" | "median" | "standardDeviation";

export interface AnalysisFilter {
  field: string;
  operator: "equals" | "notEquals" | "contains";
  value: CellValue;
}

export interface AnalysisOperation {
  id: string;
  type: AnalysisOperationType;
  fields: string[];
  dimensions: string[];
  metrics: string[];
  aggregation: AnalysisAggregation | null;
  filters: AnalysisFilter[];
  sort: "ascending" | "descending" | "none";
  limit: number | null;
  metricName: "profit_margin" | "growth_percent" | "variance" | "variance_percent" | "contribution_percent" | "cagr" | null;
}

export interface AnalysisPlan {
  intent: AnalystIntent;
  objective: string;
  operations: AnalysisOperation[];
}

export interface AnalystConversationMessage {
  role: "user" | "assistant";
  content: string;
}

export interface AnalysisFocusGroup {
  dimension: string;
  value: string;
}

export interface AnalysisState {
  lastIntent: AnalystIntent | null;
  lastMetric: string | null;
  lastDimension: string | null;
  lastFilters: AnalysisFilter[];
  lastComparedGroups: string[];
  lastAnalysisSummary: string | null;
  // The specific group the conversation is currently about (e.g. Region=South), distinct from
  // lastComparedGroups (a ranked list where [0] is the TOP group, not necessarily the one being discussed).
  lastFocusGroup: AnalysisFocusGroup | null;
}

export interface SelectedDataset {
  worksheetName: string;
  rangeAddress: string;
  values: CellValue[][];
  text?: string[][];
  numberFormats?: string[][];
  rowCount: number;
  columnCount: number;
}

export interface AnalystRequestContext {
  dataProfile: DataProfile;
  fieldProfiles: {
    name: string;
    type: DataType;
    min?: number | string;
    max?: number | string;
    average?: number;
    uniqueCount?: number;
  }[];
  sampleRows: Record<string, CellValue>[];
}
