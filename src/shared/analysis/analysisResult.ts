import type { AnalystIntent } from "./analysisPlan";

export interface MetricResult {
  id: string;
  label: string;
  field: string;
  value: number;
  format: "number" | "percentage";
}

export interface ComparisonItem {
  group: string;
  metrics: Record<string, number>;
  contributionPercent?: number;
  rank: number;
}

export interface ComparisonResult {
  dimension: string;
  filters: AnalysisFilter[];
  items: ComparisonItem[];
}

export interface CrossComparisonItem {
  groupA: string;
  groupB: string;
  metrics: Record<string, number>;
}

export interface CrossComparisonResult {
  dimensionA: string;
  dimensionB: string;
  items: CrossComparisonItem[];
}

export interface TrendResult {
  field: string;
  dateField: string;
  firstValue: number;
  latestValue: number;
  absoluteChange: number;
  percentChange: number | null;
  direction: "up" | "down" | "flat";
  largestIncrease: { from: string; to: string; change: number } | null;
  largestDecrease: { from: string; to: string; change: number } | null;
  points: { period: string; value: number }[];
}

export interface AnomalyResult {
  field: string;
  rowLabel: string;
  value: number;
  reason: string;
  severity: "low" | "medium" | "high";
}

export interface CorrelationResult {
  x: string;
  y: string;
  r: number;
  strength: "weak" | "moderate" | "strong";
  direction: "positive" | "negative";
  observations: number;
  sensitivityR?: number;
  sensitivityObservations?: number;
  sensitivityExcluded?: string;
}

export interface DriverContribution {
  group: string;
  contribution: number;
  contributionPercent: number | null;
}

export interface DriverResult {
  metric: string;
  dimension: string;
  totalChange: number;
  contributors: DriverContribution[];
}

export interface DataQualityIssue {
  type: "missing_values" | "duplicate_rows" | "constant_column" | "suspicious_zero" | "high_cardinality" | "invalid_date" | "negative_values" | "extreme_discount" | "status_note" | "financial_mismatch" | "suspicious_derived" | "empty_column";
  field: string | null;
  message: string;
  severity: "low" | "medium" | "high";
  count: number;
}

export interface InsightResult {
  id: string;
  title: string;
  evidence: string;
  importance: "low" | "medium" | "high";
}

export interface DiscountBandResult {
  band: string;
  orderCount: number;
  averageDiscount: number | null;
  totalRevenue: number;
  totalProfit: number;
  totalCost: number;
  totalQuantity: number;
  weightedMargin: number | null;
  negativeProfitOrderCount: number;
}

export interface RiskFinding {
  orderId: string;
  record: Record<string, string | number | boolean | null>;
  mainRisk: string;
  evidence: string;
  financialImpact: number;
  classification: "confirmed_loss" | "potential_data_issue" | "business_exception";
}

export interface LossConcentrationItem {
  group: string;
  negativeProfitOrderCount: number;
  totalNegativeProfit: number;
  totalRevenue: number;
  totalCost: number;
  shareOfNegativeProfitExposure: number | null;
  orderIds: string[];
}

export interface LossConcentrationResult {
  dimension: string;
  items: LossConcentrationItem[];
}

export interface AnalysisResult {
  intent: AnalystIntent;
  objective: string;
  rowCount: number;
  columnCount: number;
  overallOrderCount: number | null;
  metrics: MetricResult[];
  comparisons: ComparisonResult[];
  crossComparisons: CrossComparisonResult[];
  trends: TrendResult[];
  anomalies: AnomalyResult[];
  correlations: CorrelationResult[];
  drivers: DriverResult[];
  qualityIssues: DataQualityIssue[];
  discountBands: DiscountBandResult[];
  riskFindings: RiskFinding[];
  lossConcentration: LossConcentrationResult[];
  insights: InsightResult[];
}
import type { AnalysisFilter } from "./analysisPlan";
