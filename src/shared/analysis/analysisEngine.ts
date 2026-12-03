import type { DataType } from "../../taskpane/types/dataProfile";
import type { AnalysisFilter, AnalysisOperation, AnalysisPlan, SelectedDataset } from "./analysisPlan";
import type {
  AnalysisResult,
  AnomalyResult,
  ComparisonResult,
  CorrelationResult,
  CrossComparisonResult,
  DataQualityIssue,
  DiscountBandResult,
  DriverResult,
  InsightResult,
  LossConcentrationResult,
  MetricResult,
  RiskFinding,
  TrendResult
} from "./analysisResult";
import { average, contributionPercent, growthPercent, median, pearsonCorrelation, percentile, standardDeviation, sum, variance, variancePercent } from "./statistics";
import { findCostField, findDiscountField, findProfitField, findRevenueField, findStatusField, findTargetField, isReturnOrCancelStatus } from "./metricSemantics";

export interface FieldMeta {
  name: string;
  type: DataType;
  index: number;
}

export interface DatasetTable {
  fields: FieldMeta[];
  rows: Record<string, string | number | boolean | null>[];
}

function humanLabel(idField: string): string {
  return idField
    .replace(/[-_]?(id|ref|reference|number|no\.?)$/i, "")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_-]+/g, " ")
    .trim() || "Record";
}

function normalizeHeader(value: unknown, index: number): string {
  const header = value === null || value === undefined || value === "" ? `Column ${index + 1}` : String(value);
  return header.trim();
}

function toNumber(value: unknown): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string") {
    const normalized = value.replace(/[$₹,\s%]/g, "");
    const parsed = Number(normalized);
    return Number.isFinite(parsed) ? parsed : null;
  }

  return null;
}

function toDisplay(value: unknown): string {
  if (value === null || value === undefined || value === "") {
    return "(blank)";
  }

  return String(value);
}

const monthOrder = new Map(
  ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "sept", "oct", "nov", "dec"].map((month, index) => [month, month === "sept" ? 8 : index])
);

function periodSortValue(period: string): number {
  const normalized = period.trim().toLowerCase();
  const parsedDate = Date.parse(normalized);

  if (Number.isFinite(parsedDate)) {
    return parsedDate;
  }

  const monthMatch = normalized.match(/jan|feb|mar|apr|may|jun|jul|aug|sept|sep|oct|nov|dec/);
  const yearMatch = normalized.match(/\b(20\d{2}|19\d{2}|\d{2})\b/);

  if (monthMatch) {
    const year = yearMatch ? Number(yearMatch[1].length === 2 ? `20${yearMatch[1]}` : yearMatch[1]) : 2000;
    return year * 12 + (monthOrder.get(monthMatch[0]) ?? 0);
  }

  const numeric = Number(normalized.replace(/[^\d.-]/g, ""));
  return Number.isFinite(numeric) ? numeric : Number.MAX_SAFE_INTEGER;
}

export function createTable(dataset: SelectedDataset, fieldTypes: Record<string, DataType>): DatasetTable {
  const headers = Array.from({ length: dataset.columnCount }, (_, index) => normalizeHeader(dataset.values[0]?.[index], index));
  const fields = headers.map<FieldMeta>((name, index) => ({ name, index, type: fieldTypes[name] ?? "unknown" }));

  const rows = dataset.values.slice(1).map((row, rowIndex) => {
    return fields.reduce<Record<string, string | number | boolean | null>>((result, field) => {
      const displayValue = dataset.text?.[rowIndex + 1]?.[field.index];
      const rawValue = row[field.index];
      result[field.name] = displayValue !== undefined && displayValue !== "" ? displayValue : rawValue ?? null;
      return result;
    }, {});
  });

  return { fields, rows };
}

export function numericFields(table: DatasetTable): FieldMeta[] {
  return table.fields.filter((field) => field.type === "number");
}

export function dateFields(table: DatasetTable): FieldMeta[] {
  return table.fields.filter((field) => field.type === "date");
}

export function categoricalFields(table: DatasetTable): FieldMeta[] {
  return table.fields.filter((field) => field.type === "text" || field.type === "boolean");
}

function numbersFor(table: DatasetTable, fieldName: string, rows = table.rows): number[] {
  return rows.map((row) => toNumber(row[fieldName])).filter((value): value is number => value !== null);
}

function applyFilters(table: DatasetTable, filters: AnalysisFilter[]): DatasetTable {
  if (filters.length === 0) {
    return table;
  }

  return {
    ...table,
    rows: table.rows.filter((row) => {
      return filters.every((filter) => {
        const value = toDisplay(row[filter.field]).toLowerCase();
        const expected = toDisplay(filter.value).toLowerCase();

        if (filter.operator === "notEquals") {
          return value !== expected;
        }

        if (filter.operator === "contains") {
          return value.includes(expected);
        }

        return value === expected;
      });
    })
  };
}

function aggregate(values: number[], aggregation: AnalysisOperation["aggregation"]): number {
  if (aggregation === "average") {
    return average(values);
  }

  if (aggregation === "count") {
    return values.length;
  }

  if (aggregation === "distinctCount") {
    return new Set(values).size;
  }

  if (aggregation === "min") {
    return values.length === 0 ? 0 : Math.min(...values);
  }

  if (aggregation === "max") {
    return values.length === 0 ? 0 : Math.max(...values);
  }

  if (aggregation === "median") {
    return median(values);
  }

  if (aggregation === "standardDeviation") {
    return standardDeviation(values);
  }

  return sum(values);
}

function getPrimaryMetric(operation: AnalysisOperation, table: DatasetTable): string | null {
  return operation.metrics[0] ?? operation.fields.find((field) => table.fields.some((candidate) => candidate.name === field && candidate.type === "number")) ?? numericFields(table)[0]?.name ?? null;
}

function getPrimaryDimension(operation: AnalysisOperation, table: DatasetTable): string | null {
  return operation.dimensions[0] ?? operation.fields.find((field) => table.fields.some((candidate) => candidate.name === field && candidate.type !== "number")) ?? categoricalFields(table)[0]?.name ?? null;
}

function buildMetricResults(table: DatasetTable): MetricResult[] {
  return numericFields(table).flatMap((field) => {
    const values = numbersFor(table, field.name);

    if (values.length === 0) {
      return [];
    }

    return [
      { id: `sum_${field.name}`, label: `Total ${field.name}`, field: field.name, value: sum(values), format: "number" },
      { id: `avg_${field.name}`, label: `Average ${field.name}`, field: field.name, value: average(values), format: "number" },
      { id: `median_${field.name}`, label: `Median ${field.name}`, field: field.name, value: median(values), format: "number" },
      { id: `stdev_${field.name}`, label: `Std dev ${field.name}`, field: field.name, value: standardDeviation(values), format: "number" }
    ];
  });
}

export function compareByDimension(table: DatasetTable, dimension: string, metricNames: string[], sort: AnalysisOperation["sort"], limit: number | null, filters: AnalysisFilter[]): ComparisonResult | null {
  const groups = new Map<string, typeof table.rows>();

  for (const row of table.rows) {
    const groupName = toDisplay(row[dimension]);
    groups.set(groupName, [...(groups.get(groupName) ?? []), row]);
  }

  const primaryMetric = metricNames[0];
  const primaryTotal = primaryMetric ? sum(numbersFor(table, primaryMetric)) : 0;
  const idField = findIdentifierField(table);
  const fieldNames = table.fields.map((field) => field.name);
  const revenueField = findRevenueField(fieldNames);
  let items = Array.from(groups.entries()).map(([group, rows]) => {
    const metrics = metricNames.reduce<Record<string, number>>((result, metric) => {
      result[metric] = sum(numbersFor(table, metric, rows));
      return result;
    }, {});

    // Order count and average order value are useful context for almost any grouped business
    // comparison ("compare order volumes and average order values"), computed generically here
    // rather than requiring a separate operation per request. Appended after the requested
    // metrics so callers that read metrics[0] (e.g. chart building) are unaffected.
    const orderCount = idField ? new Set(rows.map((row) => toDisplay(row[idField]))).size : rows.length;
    metrics["Order Count"] = orderCount;

    if (revenueField && orderCount > 0) {
      const revenueTotal = metrics[revenueField] ?? sum(numbersFor(table, revenueField, rows));
      metrics["Average Order Value"] = revenueTotal / orderCount;
    }

    if (orderCount > 0) {
      for (const metric of metricNames) {
        if (metric === revenueField) continue;
        const perEntityKey = `Avg ${metric} per ${idField ? humanLabel(idField) : "Record"}`;
        metrics[perEntityKey] = metrics[metric] / orderCount;
      }
    }

    return {
      group,
      metrics,
      contributionPercent: primaryMetric ? contributionPercent(metrics[primaryMetric], primaryTotal) ?? undefined : undefined,
      rank: 0
    };
  });

  if (primaryMetric && sort !== "none") {
    items = items.sort((a, b) => (sort === "ascending" ? a.metrics[primaryMetric] - b.metrics[primaryMetric] : b.metrics[primaryMetric] - a.metrics[primaryMetric]));
  }

  items = items.slice(0, limit ?? items.length).map((item, index) => ({ ...item, rank: index + 1 }));

  return { dimension, filters, items };
}

// Tolerant day-first date parser for re-bucketing a trend's periods — tries the common explicit
// formats before falling back to the platform's own Date.parse (which is unreliable for day-first
// "DD/MM/YY" strings, the format Excel commonly displays outside the US).
function parsePeriodDate(period: string): Date | null {
  const trimmed = period.trim();

  const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})$/);
  if (isoMatch) {
    return new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
  }

  const dayFirstMatch = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{2,4})$/);
  if (dayFirstMatch) {
    const day = Number(dayFirstMatch[1]);
    const month = Number(dayFirstMatch[2]);
    const year = Number(dayFirstMatch[3]) < 100 ? Number(dayFirstMatch[3]) + 2000 : Number(dayFirstMatch[3]);

    if (day >= 1 && day <= 31 && month >= 1 && month <= 12) {
      return new Date(year, month - 1, day);
    }
  }

  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? new Date(parsed) : null;
}

// A date field with day-level (or finer) granularity produces far more points than a "monthly
// trend" question can use — the model then has no monthly figures to read at all. When there are
// more points than a month-by-month view would have, collapse them into calendar-month buckets;
// if any period can't be parsed as a date, leave the original points alone rather than guess.
function bucketTrendPointsByMonth(points: { period: string; value: number }[]): { period: string; value: number }[] {
  if (points.length <= 12) {
    return points;
  }

  const buckets = new Map<string, { label: string; total: number; sortKey: number }>();

  for (const point of points) {
    const date = parsePeriodDate(point.period);

    if (!date) {
      return points;
    }

    const key = `${date.getFullYear()}-${date.getMonth()}`;
    const existing = buckets.get(key);

    if (existing) {
      existing.total += point.value;
    } else {
      buckets.set(key, { label: date.toLocaleString("en-US", { month: "short", year: "numeric" }), total: point.value, sortKey: date.getFullYear() * 12 + date.getMonth() });
    }
  }

  return Array.from(buckets.values())
    .sort((a, b) => a.sortKey - b.sortKey)
    .map((bucket) => ({ period: bucket.label, value: bucket.total }));
}

export function buildTrends(table: DatasetTable, operation: AnalysisOperation): TrendResult[] {
  const dateField = dateFields(table)[0]?.name;
  const metric = getPrimaryMetric(operation, table);

  if (!dateField || !metric) {
    return [];
  }

  const grouped = new Map<string, number[]>();

  for (const row of table.rows) {
    const period = toDisplay(row[dateField]);
    const value = toNumber(row[metric]);

    if (value !== null) {
      grouped.set(period, [...(grouped.get(period) ?? []), value]);
    }
  }

  const rawPoints = Array.from(grouped.entries())
    .map(([period, values]) => ({ period, value: sum(values) }))
    .sort((a, b) => periodSortValue(a.period) - periodSortValue(b.period) || a.period.localeCompare(b.period, undefined, { numeric: true }));
  const points = bucketTrendPointsByMonth(rawPoints);

  if (points.length < 2) {
    return [];
  }

  const firstValue = points[0].value;
  const latestValue = points[points.length - 1].value;
  const absoluteChange = latestValue - firstValue;
  const changes = points.slice(1).map((point, index) => ({
    from: points[index].period,
    to: point.period,
    change: point.value - points[index].value
  }));
  const largestIncrease = changes.length > 0 ? changes.reduce((best, item) => (item.change > best.change ? item : best), changes[0]) : null;
  const largestDecrease = changes.length > 0 ? changes.reduce((best, item) => (item.change < best.change ? item : best), changes[0]) : null;

  return [
    {
      field: metric,
      dateField,
      firstValue,
      latestValue,
      absoluteChange,
      percentChange: growthPercent(firstValue, latestValue),
      direction: absoluteChange > 0 ? "up" : absoluteChange < 0 ? "down" : "flat",
      largestIncrease,
      largestDecrease,
      points
    }
  ];
}

function detectAnomalies(table: DatasetTable): AnomalyResult[] {
  const results: AnomalyResult[] = [];
  const idField = findIdentifierField(table);

  for (const field of numericFields(table)) {
    const values = numbersFor(table, field.name);

    if (values.length < 4) {
      continue;
    }

    const q1 = percentile(values, 0.25);
    const q3 = percentile(values, 0.75);
    const iqr = q3 - q1;
    const low = q1 - 1.5 * iqr;
    const high = q3 + 1.5 * iqr;

    table.rows.forEach((row, index) => {
      const value = toNumber(row[field.name]);

      if (value !== null && (value < low || value > high)) {
        const label = idField ? toDisplay(row[idField]) ?? `Row ${index + 2}` : `Row ${index + 2}`;
        results.push({
          field: field.name,
          rowLabel: label,
          value,
          reason: `Outside IQR range ${round(low)} to ${round(high)}`,
          severity: value < q1 - 3 * iqr || value > q3 + 3 * iqr ? "high" : "medium"
        });
      }
    });
  }

  return results.slice(0, 10);
}

function buildCorrelations(table: DatasetTable, operation: AnalysisOperation): CorrelationResult[] {
  const requested = operation.fields.filter((fieldName) => table.fields.some((field) => field.name === fieldName && field.type === "number"));
  const fields = requested.length >= 2 ? requested : numericFields(table).map((field) => field.name);
  const results: CorrelationResult[] = [];

  for (let xIndex = 0; xIndex < fields.length; xIndex += 1) {
    for (let yIndex = xIndex + 1; yIndex < fields.length; yIndex += 1) {
      const pairs = table.rows
        .map((row) => [toNumber(row[fields[xIndex]]), toNumber(row[fields[yIndex]])] as const)
        .filter((pair): pair is readonly [number, number] => pair[0] !== null && pair[1] !== null);
      const r = pearsonCorrelation(
        pairs.map((pair) => pair[0]),
        pairs.map((pair) => pair[1])
      );

      if (r !== null) {
        results.push({
          x: fields[xIndex],
          y: fields[yIndex],
          r,
          strength: Math.abs(r) >= 0.7 ? "strong" : Math.abs(r) >= 0.4 ? "moderate" : "weak",
          direction: r >= 0 ? "positive" : "negative",
          observations: pairs.length
        });
      }
    }
  }

  const sortedPairwise = results.sort((a, b) => Math.abs(b.r) - Math.abs(a.r));
  const discountMargin = buildDiscountMarginCorrelation(table);

  // The discount-vs-order-level-margin relationship ("do higher discounts associate with lower
  // profit margins?") is a derived per-row ratio, not two raw columns, so the generic pairwise loop
  // above can never produce it — compute it separately and always surface it when askable, rather
  // than letting it get crowded out by the top-5-by-|r| cutoff on the raw-field pairs.
  const combined = discountMargin ? [discountMargin, ...sortedPairwise] : sortedPairwise;

  return combined.slice(0, 6);
}

// Pearson correlation between DiscountPct and each order's own profit margin (Profit/Revenue),
// not raw Profit — "do bigger discounts associate with thinner margins" is a margin question, and
// correlating DiscountPct against raw Profit would conflate margin compression with order size.
// Rows with zero or missing revenue are excluded (a margin isn't defined there) and the exclusion
// count is reported so the evidence is honest about what was left out.
function buildDiscountMarginCorrelation(table: DatasetTable): CorrelationResult | null {
  const fieldNames = table.fields.map((field) => field.name);
  const discountField = findDiscountField(fieldNames);
  const revenueField = findRevenueField(fieldNames);
  const profitField = findProfitField(fieldNames);

  if (!discountField || !revenueField || !profitField) {
    return null;
  }

  const pairs = table.rows
    .map((row) => ({ discount: toNumber(row[discountField]), revenue: toNumber(row[revenueField]), profit: toNumber(row[profitField]) }))
    .filter((entry): entry is { discount: number; revenue: number; profit: number } => entry.discount !== null && entry.revenue !== null && entry.revenue !== 0 && entry.profit !== null)
    .map((entry) => [entry.discount, entry.profit / entry.revenue] as const);

  const r = pearsonCorrelation(
    pairs.map((pair) => pair[0]),
    pairs.map((pair) => pair[1])
  );

  if (r === null) {
    return null;
  }

  const result: CorrelationResult = {
    x: discountField,
    y: "order-level profit margin",
    r,
    strength: Math.abs(r) >= 0.7 ? "strong" : Math.abs(r) >= 0.4 ? "moderate" : "weak",
    direction: r >= 0 ? "positive" : "negative",
    observations: pairs.length
  };

  if (pairs.length >= 5) {
    const marginValues = pairs.map((pair) => pair[1]);
    const q1 = percentile(marginValues.slice().sort((a, b) => a - b), 0.25);
    const q3 = percentile(marginValues.slice().sort((a, b) => a - b), 0.75);
    const iqr = q3 - q1;
    const extremeThreshold = q1 - 3 * iqr;
    const extremeIdx = marginValues.indexOf(Math.min(...marginValues));
    const isExtreme = marginValues[extremeIdx] < extremeThreshold;

    if (isExtreme && pairs.length > 3) {
      const withoutExtreme = pairs.filter((_, i) => i !== extremeIdx);
      const rWithout = pearsonCorrelation(
        withoutExtreme.map((pair) => pair[0]),
        withoutExtreme.map((pair) => pair[1])
      );
      if (rWithout !== null) {
        const idField = findIdentifierField(table);
        const extremeRow = table.rows[extremeIdx];
        const excludedLabel = idField ? toDisplay(extremeRow[idField]) : `Row ${extremeIdx + 2}`;
        result.sensitivityR = rWithout;
        result.sensitivityObservations = withoutExtreme.length;
        result.sensitivityExcluded = excludedLabel;
      }
    }
  }

  return result;
}

const discountBandDefinitions = [
  { label: "0-10%", upperBound: 10 },
  { label: ">10-20%", upperBound: 20 },
  { label: ">20-30%", upperBound: 30 },
  { label: ">30%", upperBound: Infinity }
];

function discountBandLabel(discountPercent: number): string {
  return discountBandDefinitions.find((band) => discountPercent <= band.upperBound)?.label ?? ">30%";
}

// Groups orders into fixed, documented discount bands (0-10%, >10-20%, >20-30%, >30%) and computes
// revenue/profit/cost/margin/negative-profit-order-count per band — lets a "do higher discounts
// hurt profitability" question be answered with an actual banded breakdown instead of only a
// single correlation coefficient. Auto-detects whether DiscountPct is stored as 0-1 or 0-100.
export function buildDiscountBandAnalysis(table: DatasetTable): DiscountBandResult[] {
  const fieldNames = table.fields.map((field) => field.name);
  const discountField = findDiscountField(fieldNames);

  if (!discountField) {
    return [];
  }

  const rawDiscountValues = numbersFor(table, discountField);
  const looksFractional = rawDiscountValues.length > 0 && rawDiscountValues.every((value) => value <= 1);
  const scale = looksFractional ? 100 : 1;

  const revenueField = findRevenueField(fieldNames);
  const profitField = findProfitField(fieldNames);
  const costField = findCostField(fieldNames);
  const quantityField = fieldNames.find((name) => /quantity|units\b/i.test(name)) ?? null;

  const groups = new Map<string, DatasetTable["rows"]>();

  for (const row of table.rows) {
    const raw = toNumber(row[discountField]);

    if (raw === null) {
      continue;
    }

    const label = discountBandLabel(raw * scale);
    groups.set(label, [...(groups.get(label) ?? []), row]);
  }

  // Every defined band is always returned, even with zero orders — a fixed-range question (e.g.
  // "group into 0-10%, 10-20%, ...") must show that a band is empty, not silently omit it as if it
  // didn't exist.
  return discountBandDefinitions.map((band) => {
    const rows = groups.get(band.label) ?? [];
    const discounts = numbersFor(table, discountField, rows).map((value) => value * scale);
    const revenue = revenueField ? sum(numbersFor(table, revenueField, rows)) : 0;
    const profit = profitField ? sum(numbersFor(table, profitField, rows)) : 0;
    const cost = costField ? sum(numbersFor(table, costField, rows)) : 0;
    const quantity = quantityField ? sum(numbersFor(table, quantityField, rows)) : 0;
    const negativeProfitOrderCount = profitField ? numbersFor(table, profitField, rows).filter((value) => value < 0).length : 0;

    return {
      band: band.label,
      orderCount: rows.length,
      averageDiscount: rows.length > 0 ? average(discounts) : null,
      totalRevenue: revenue,
      totalProfit: profit,
      totalCost: cost,
      totalQuantity: quantity,
      weightedMargin: revenueField && revenue !== 0 ? profit / revenue : null,
      negativeProfitOrderCount
    };
  });
}

// Picks a column to cite when naming specific rows in a data-quality issue (e.g. "ORD1035: -10000")
// — an ID-like column if one exists, so flagged records are actionable rather than anonymous.
function findIdentifierField(table: DatasetTable): string | null {
  return table.fields.find((field) => /\bid\b|id$|ref(?:erence)?$|number$|no\.?$/i.test(field.name))?.name ?? table.fields[0]?.name ?? null;
}

function labelRow(table: DatasetTable, idField: string | null, row: DatasetTable["rows"][number], index: number): string {
  return idField ? toDisplay(row[idField]) : `row ${index + 2}`;
}

function checkDataQuality(table: DatasetTable): DataQualityIssue[] {
  const issues: DataQualityIssue[] = [];
  const rowSignatures = table.rows.map((row) => JSON.stringify(row));
  const duplicateRows = rowSignatures.length - new Set(rowSignatures).size;
  const idField = findIdentifierField(table);
  const fieldNames = table.fields.map((field) => field.name);
  const statusField = findStatusField(fieldNames);

  // Returned/cancelled orders are a normal business outcome, not a data error — surface how many
  // there are and their revenue/profit impact as context, rather than letting them get silently
  // counted (or miscounted) among the error-type issues below.
  if (statusField) {
    const flaggedRows = table.rows.filter((row) => isReturnOrCancelStatus(row[statusField]));

    if (flaggedRows.length > 0) {
      const revenueField = findRevenueField(fieldNames);
      const profitField = findProfitField(fieldNames);
      const impactParts: string[] = [];

      if (revenueField) {
        impactParts.push(`${round(sum(numbersFor(table, revenueField, flaggedRows)))} revenue`);
      }

      if (profitField) {
        impactParts.push(`${round(sum(numbersFor(table, profitField, flaggedRows)))} profit`);
      }

      issues.push({
        type: "status_note",
        field: statusField,
        message: `${flaggedRows.length} order${flaggedRows.length === 1 ? "" : "s"} marked returned/cancelled in ${statusField}${impactParts.length > 0 ? `, totaling ${impactParts.join(" and ")} impact` : ""}. These are business exceptions, not data errors — exclude them when the question asks about completed/valid orders only.`,
        severity: "low",
        count: flaggedRows.length
      });
    }
  }

  // Financial reconciliation: when Revenue, Cost, and Profit (or close equivalents) are all
  // present, Profit should equal Revenue - Cost for each row. Flag rows where it doesn't,
  // beyond a small rounding tolerance, as a specific validation finding rather than silence.
  const revenueField = findRevenueField(fieldNames);
  const costField = findCostField(fieldNames);
  const profitField = findProfitField(fieldNames);

  if (revenueField && costField && profitField) {
    const mismatches = table.rows
      .map((row, index) => ({ row, index, revenue: toNumber(row[revenueField]), cost: toNumber(row[costField]), profit: toNumber(row[profitField]) }))
      .filter((entry) => entry.revenue !== null && entry.cost !== null && entry.profit !== null)
      .map((entry) => ({ ...entry, expectedProfit: (entry.revenue as number) - (entry.cost as number) }))
      .filter((entry) => Math.abs((entry.profit as number) - entry.expectedProfit) > Math.max(1, Math.abs(entry.revenue as number) * 0.01));

    if (mismatches.length > 0) {
      const examples = mismatches.slice(0, 3).map((entry) => `${labelRow(table, idField, entry.row, entry.index)}: ${profitField} ${round(entry.profit as number)} vs expected ${round(entry.expectedProfit)} (${revenueField} - ${costField})`);
      issues.push({
        type: "financial_mismatch",
        field: profitField,
        message: `${mismatches.length} order${mismatches.length === 1 ? "" : "s"} where ${profitField} doesn't reconcile with ${revenueField} - ${costField} (e.g. ${examples.join("; ")}).`,
        severity: "medium",
        count: mismatches.length
      });
    }
  }

  if (revenueField && profitField) {
    const zeroRevenueNonzeroProfit = table.rows
      .map((row, index) => ({ row, index, revenue: toNumber(row[revenueField]), profit: toNumber(row[profitField]) }))
      .filter((entry) => entry.revenue === 0 && entry.profit !== null && entry.profit !== 0);

    if (zeroRevenueNonzeroProfit.length > 0) {
      const examples = zeroRevenueNonzeroProfit.slice(0, 3).map((entry) => `${labelRow(table, idField, entry.row, entry.index)}: ${profitField} ${round(entry.profit as number)}`);
      issues.push({
        type: "financial_mismatch",
        field: profitField,
        message: `${zeroRevenueNonzeroProfit.length} order${zeroRevenueNonzeroProfit.length === 1 ? "" : "s"} have zero ${revenueField} but nonzero ${profitField}, which is inconsistent (e.g. ${examples.join(", ")}).`,
        severity: "medium",
        count: zeroRevenueNonzeroProfit.length
      });
    }
  }

  if (duplicateRows > 0) {
    issues.push({ type: "duplicate_rows", field: null, message: `${duplicateRows} duplicate rows found.`, severity: "medium", count: duplicateRows });
  }

  for (const field of table.fields) {
    const values = table.rows.map((row) => row[field.name]);
    const missing = values.filter((value) => value === null || value === "").length;
    const present = values.filter((value) => value !== null && value !== "");
    const uniqueCount = new Set(present.map((value) => String(value))).size;

    if (missing > 0) {
      const missingExamples = table.rows
        .map((row, index) => ({ row, index }))
        .filter(({ row }) => row[field.name] === null || row[field.name] === "")
        .slice(0, 3)
        .map(({ row, index }) => labelRow(table, idField, row, index));
      issues.push({
        type: "missing_values",
        field: field.name,
        message: `${field.name} has ${missing} missing values (e.g. ${missingExamples.join(", ")}).`,
        severity: missing / values.length > 0.1 ? "high" : "low",
        count: missing
      });
    }

    if (present.length > 0 && uniqueCount === 1) {
      issues.push({ type: "constant_column", field: field.name, message: `${field.name} has one constant value.`, severity: "low", count: present.length });
    }

    if (field.type === "number") {
      const numericRows = table.rows.map((row, index) => ({ row, index, value: toNumber(row[field.name]) })).filter((entry) => entry.value !== null) as { row: DatasetTable["rows"][number]; index: number; value: number }[];
      const zeroCount = numericRows.filter((entry) => entry.value === 0).length;

      if (zeroCount > 0 && !/discount|margin/i.test(field.name)) {
        issues.push({ type: "suspicious_zero", field: field.name, message: `${field.name} contains ${zeroCount} zero values.`, severity: "low", count: zeroCount });
      }

      const negativeRows = numericRows.filter((entry) => entry.value < 0);

      if (negativeRows.length > 0) {
        if (/quantity|units\b|count\b/i.test(field.name)) {
          // A negative unit count can't represent a real sale in the usual case — but some
          // datasets record a return/cancellation as a negative quantity, which is a legitimate
          // business record, not a data entry error. Split on that before deciding severity.
          const returnLike = statusField ? negativeRows.filter((entry) => isReturnOrCancelStatus(entry.row[statusField])) : [];
          const trueErrors = negativeRows.filter((entry) => !returnLike.includes(entry));

          if (trueErrors.length > 0) {
            const examples = trueErrors.slice(0, 3).map((entry) => `${labelRow(table, idField, entry.row, entry.index)}: ${round(entry.value)}`);
            issues.push({
              type: "negative_values",
              field: field.name,
              message: `${field.name} has ${trueErrors.length} negative value${trueErrors.length === 1 ? "" : "s"} with no matching return/cancellation status — could represent a reversal, adjustment or data-entry issue; requires source-system investigation (e.g. ${examples.join(", ")}).`,
              severity: "high",
              count: trueErrors.length
            });
          }

          if (returnLike.length > 0) {
            const examples = returnLike.slice(0, 3).map((entry) => `${labelRow(table, idField, entry.row, entry.index)}: ${round(entry.value)}`);
            issues.push({
              type: "negative_values",
              field: field.name,
              message: `${field.name} is negative on ${returnLike.length} order${returnLike.length === 1 ? "" : "s"} marked returned/cancelled in ${statusField} — consistent with how returns are recorded, not a data error (e.g. ${examples.join(", ")}).`,
              severity: "low",
              count: returnLike.length
            });
          }
        } else if (field.name === profitField) {
          const examples = negativeRows.slice(0, 3).map((entry) => `${labelRow(table, idField, entry.row, entry.index)}: ${round(entry.value)}`);
          // Negative profit is a legitimate business outcome (a loss), not inherently a data error —
          // flagged as worth reviewing rather than as a defect.
          issues.push({
            type: "negative_values",
            field: field.name,
            message: `${field.name} is negative on ${negativeRows.length} order${negativeRows.length === 1 ? "" : "s"} — real losses worth reviewing, often tied to steep discounts or high cost (e.g. ${examples.join(", ")}).`,
            severity: "medium",
            count: negativeRows.length
          });
        } else if (field.name === revenueField) {
          // Negative revenue (as opposed to negative profit) is virtually never a legitimate sale —
          // treat it as a likely data error, same severity as a negative quantity with no return status.
          const examples = negativeRows.slice(0, 3).map((entry) => `${labelRow(table, idField, entry.row, entry.index)}: ${round(entry.value)}`);
          issues.push({
            type: "negative_values",
            field: field.name,
            message: `${field.name} has ${negativeRows.length} negative value${negativeRows.length === 1 ? "" : "s"}, which is not a valid revenue figure and likely indicates a data entry error (e.g. ${examples.join(", ")}).`,
            severity: "high",
            count: negativeRows.length
          });
        }
      }

      if (/discount/i.test(field.name)) {
        const nonNullValues = numericRows.map((entry) => entry.value);
        const looksFractional = nonNullValues.length > 0 && nonNullValues.every((value) => value <= 1);
        const scale = looksFractional ? 100 : 1;
        const extremeRows = numericRows.filter((entry) => entry.value * scale >= 50);

        if (extremeRows.length > 0) {
          const examples = extremeRows.slice(0, 3).map((entry) => {
            const financials: string[] = [];

            if (revenueField) financials.push(`${revenueField} ${round(toNumber(entry.row[revenueField]) ?? 0)}`);
            if (profitField) financials.push(`${profitField} ${round(toNumber(entry.row[profitField]) ?? 0)}`);

            return `${labelRow(table, idField, entry.row, entry.index)}: ${round(entry.value * scale)}% discount${financials.length > 0 ? `, ${financials.join(", ")}` : ""}`;
          });
          issues.push({
            type: "extreme_discount",
            field: field.name,
            message: `${extremeRows.length} order${extremeRows.length === 1 ? "" : "s"} carry a ${field.name.toLowerCase()} of 50% or more, worth confirming against cost and profit (e.g. ${examples.join("; ")}).`,
            severity: "high",
            count: extremeRows.length
          });
        }
      }
    }

    if (field.type === "text" && values.length > 0 && uniqueCount / values.length > 0.9 && field.name !== idField) {
      issues.push({ type: "high_cardinality", field: field.name, message: `${field.name} appears to be high-cardinality.`, severity: "low", count: uniqueCount });
    }

    if (/[+\-*/]\s*\w+\s*%|%\s*[+\-*/]|\w+\s*[+*/]\s*\w+\s*%/.test(field.name)) {
      issues.push({ type: "suspicious_derived", field: field.name, message: `${field.name} looks like a derived or formula-generated column — its business meaning should be validated before analysis.`, severity: "medium", count: 0 });
    }

    if (present.length === 0 && values.length > 0) {
      issues.push({ type: "empty_column", field: field.name, message: `${field.name} is entirely blank across all ${values.length} rows — its intended meaning is unknown.`, severity: "low", count: values.length });
    }
  }

  return issues.slice(0, 16);
}

// Ranks transactions by a transparent, explainable PRIORITY TIER (not an opaque blended score):
// tier 1 = confirmed financial loss (negative profit), tier 2 = a likely data-validation issue
// (negative quantity with no matching return/cancellation, or Profit not reconciling with
// Revenue - Cost), tier 3 = an extreme discount (>=50%) with no other issue found, tier 4 = a
// business exception worth reconciling (e.g. a returned/cancelled order that still carries a
// nonzero profit). Within a tier, rows are ordered by the same criterion that put them there
// (most negative profit first, largest discount first, etc.) so the ordering is auditable.
export function buildRiskFindings(table: DatasetTable): RiskFinding[] {
  const fieldNames = table.fields.map((field) => field.name);
  const idField = findIdentifierField(table);
  const revenueField = findRevenueField(fieldNames);
  const profitField = findProfitField(fieldNames);
  const costField = findCostField(fieldNames);
  const discountField = findDiscountField(fieldNames);
  const quantityField = fieldNames.find((name) => /quantity|units\b/i.test(name)) ?? null;
  const statusField = findStatusField(fieldNames);

  interface Candidate {
    row: DatasetTable["rows"][number];
    index: number;
    tier: number;
    severityRank: number;
    reasons: string[];
    impact: number;
    classification: RiskFinding["classification"];
  }

  const candidates: Candidate[] = [];

  table.rows.forEach((row, index) => {
    const profit = profitField ? toNumber(row[profitField]) : null;
    const revenue = revenueField ? toNumber(row[revenueField]) : null;
    const cost = costField ? toNumber(row[costField]) : null;
    const discountRaw = discountField ? toNumber(row[discountField]) : null;
    const discountPercent = discountRaw === null ? null : discountRaw <= 1 ? discountRaw * 100 : discountRaw;
    const quantity = quantityField ? toNumber(row[quantityField]) : null;
    const statusValue = statusField ? row[statusField] : null;
    const isReturnLike = isReturnOrCancelStatus(statusValue);

    const reasons: string[] = [];
    let tier = 5;
    let hasConfirmedLoss = false;
    let hasDataIssue = false;

    const hasNegativeQuantity = quantity !== null && quantity < 0 && !isReturnLike;

    if (profit !== null && profit < 0) {
      if (hasNegativeQuantity) {
        reasons.push(`recorded negative profit of ${round(profit)} (may reflect a reversal, adjustment or data-entry error — requires investigation)`);
      } else {
        reasons.push(`confirmed loss: profit of ${round(profit)}`);
      }
      tier = Math.min(tier, 1);
      hasConfirmedLoss = true;
    }

    if (hasNegativeQuantity) {
      reasons.push(`negative quantity (${quantity}) with no matching return/cancellation status in ${statusField ?? "order status"}`);

      if (tier > 2) {
        tier = 2;
      }

      hasDataIssue = true;
    }

    if (revenue !== null && cost !== null && profit !== null) {
      const expectedProfit = revenue - cost;

      if (Math.abs(profit - expectedProfit) > Math.max(1, Math.abs(revenue) * 0.01)) {
        reasons.push(`profit of ${round(profit)} does not reconcile with ${revenueField} (${round(revenue)}) minus ${costField} (${round(cost)}) = ${round(expectedProfit)}`);

        if (tier > 2) {
          tier = 2;
        }

        hasDataIssue = true;
      }
    }

    // Every applicable reason is always recorded in `reasons` (so a row with both a confirmed
    // loss AND an extreme discount reports both), but `tier` only ever moves to a MORE severe
    // bucket — it reflects the worst thing found about the row, used solely to rank it.
    if (discountPercent !== null && discountPercent >= 50) {
      reasons.push(`unusually high discount of ${round(discountPercent)}%`);

      if (tier > 3) {
        tier = 3;
      }
    }

    if (isReturnLike && profit !== null && profit !== 0) {
      reasons.push(`marked ${toDisplay(statusValue)} but still carries a nonzero profit of ${round(profit)}, which needs reconciliation`);

      if (tier > 4) {
        tier = 4;
      }
    }

    if (reasons.length === 0) {
      return;
    }

    // Classification is a label of WHAT KIND of issue this is, judged independently of tier
    // (which only ranks how concerning the row is). A structural data-integrity red flag (a
    // negative quantity with no return status, or Profit not reconciling with Revenue minus Cost)
    // means the row's own negative profit figure is itself suspect, so "potential data issue"
    // takes priority over "confirmed loss" even when both conditions are true on the same row —
    // e.g. a negative-quantity row with a resulting negative profit is a data-entry problem to
    // investigate, not a confirmed genuine commercial loss.
    const classification: RiskFinding["classification"] = hasDataIssue ? "potential_data_issue" : hasConfirmedLoss ? "confirmed_loss" : "business_exception";

    const severityRank = tier === 1 ? (profit as number) : tier === 3 ? -(discountPercent as number) : -Math.abs(profit ?? 0);

    candidates.push({ row, index, tier, severityRank, reasons, impact: profit ?? 0, classification });
  });

  return candidates
    .sort((a, b) => a.tier - b.tier || a.severityRank - b.severityRank)
    .slice(0, 5)
    .map((candidate) => ({
      orderId: labelRow(table, idField, candidate.row, candidate.index),
      record: candidate.row,
      mainRisk: candidate.reasons[0],
      evidence: candidate.reasons.join("; "),
      financialImpact: candidate.impact,
      classification: candidate.classification
    }));
}

// Aggregates only the negative-profit rows by a requested dimension (Product, Region,
// CustomerSegment, ...) — distinct from a plain profit-by-dimension comparison, which would mix
// profitable and loss-making orders together and not answer "where are the losses concentrated."
// shareOfNegativeProfitExposure is explicitly the group's share of total NEGATIVE profit summed
// across loss-making orders only, never confused with the dataset's overall (possibly positive) profit.
export function buildLossConcentration(table: DatasetTable, dimension: string): LossConcentrationResult | null {
  const fieldNames = table.fields.map((field) => field.name);
  const profitField = findProfitField(fieldNames);

  if (!profitField) {
    return null;
  }

  const revenueField = findRevenueField(fieldNames);
  const costField = findCostField(fieldNames);
  const idField = findIdentifierField(table);

  const negativeEntries = table.rows
    .map((row, index) => ({ row, index, profit: toNumber(row[profitField]) }))
    .filter((entry): entry is { row: DatasetTable["rows"][number]; index: number; profit: number } => entry.profit !== null && entry.profit < 0);

  const totalNegativeProfit = sum(negativeEntries.map((entry) => entry.profit));
  const groups = new Map<string, typeof negativeEntries>();

  for (const entry of negativeEntries) {
    const groupName = toDisplay(entry.row[dimension]);
    groups.set(groupName, [...(groups.get(groupName) ?? []), entry]);
  }

  const items = Array.from(groups.entries())
    .map(([group, entries]) => {
      const groupNegativeProfit = sum(entries.map((entry) => entry.profit));
      const rows = entries.map((entry) => entry.row);

      return {
        group,
        negativeProfitOrderCount: entries.length,
        totalNegativeProfit: groupNegativeProfit,
        totalRevenue: revenueField ? sum(numbersFor(table, revenueField, rows)) : 0,
        totalCost: costField ? sum(numbersFor(table, costField, rows)) : 0,
        shareOfNegativeProfitExposure: totalNegativeProfit !== 0 ? groupNegativeProfit / totalNegativeProfit : null,
        orderIds: entries.map((entry) => labelRow(table, idField, entry.row, entry.index))
      };
    })
    .sort((a, b) => a.totalNegativeProfit - b.totalNegativeProfit);

  return { dimension, items };
}

function buildDrivers(table: DatasetTable, operation: AnalysisOperation): DriverResult[] {
  const metric = getPrimaryMetric(operation, table);
  const dimension = getPrimaryDimension(operation, table);
  const dateField = dateFields(table)[0]?.name;

  if (!metric || !dimension || !dateField) {
    return [];
  }

  const periods = [...new Set(table.rows.map((row) => toDisplay(row[dateField])))].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));

  if (periods.length < 2) {
    return [];
  }

  const firstPeriod = periods[0];
  const latestPeriod = periods[periods.length - 1];
  const groups = [...new Set(table.rows.map((row) => toDisplay(row[dimension])))];
  const contributors = groups.map((group) => {
    const firstRows = table.rows.filter((row) => toDisplay(row[dimension]) === group && toDisplay(row[dateField]) === firstPeriod);
    const latestRows = table.rows.filter((row) => toDisplay(row[dimension]) === group && toDisplay(row[dateField]) === latestPeriod);
    return {
      group,
      contribution: sum(numbersFor(table, metric, latestRows)) - sum(numbersFor(table, metric, firstRows)),
      contributionPercent: null
    };
  });
  const totalChange = sum(contributors.map((item) => item.contribution));

  return [
    {
      metric,
      dimension,
      totalChange,
      contributors: contributors
        .map((item) => ({ ...item, contributionPercent: contributionPercent(item.contribution, totalChange) }))
        .sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution))
    }
  ];
}

function buildCalculatedMetricComparisons(table: DatasetTable, operation: AnalysisOperation): ComparisonResult[] {
  const dimension = getPrimaryDimension(operation, table);

  if (!dimension) {
    return [];
  }

  const fieldNames = table.fields.map((field) => field.name);
  const revenueField = findRevenueField(fieldNames);
  const profitField = findProfitField(fieldNames);

  if (operation.metricName === "profit_margin" && revenueField && profitField) {
    const groups = new Map<string, typeof table.rows>();

    for (const row of table.rows) {
      const groupName = toDisplay(row[dimension]);
      groups.set(groupName, [...(groups.get(groupName) ?? []), row]);
    }

    const items = Array.from(groups.entries())
      .map(([group, rows]) => {
        const revenue = sum(numbersFor(table, revenueField, rows));
        const profit = sum(numbersFor(table, profitField, rows));
        return { group, metrics: { "Profit Margin": revenue === 0 ? 0 : profit / revenue }, rank: 0 };
      })
      .sort((a, b) => b.metrics["Profit Margin"] - a.metrics["Profit Margin"])
      .map((item, index) => ({ ...item, rank: index + 1 }));

    return [{ dimension, filters: operation.filters, items }];
  }

  if ((operation.metricName === "variance" || operation.metricName === "variance_percent") && revenueField) {
    const targetField = findTargetField(fieldNames, revenueField);

    if (!targetField) {
      return [];
    }

    const groups = new Map<string, typeof table.rows>();

    for (const row of table.rows) {
      const groupName = toDisplay(row[dimension]);
      groups.set(groupName, [...(groups.get(groupName) ?? []), row]);
    }

    const metricLabel = operation.metricName === "variance_percent" ? `${revenueField} Variance %` : `${revenueField} Variance`;
    const items = Array.from(groups.entries())
      .map(([group, rows]) => {
        const actual = sum(numbersFor(table, revenueField, rows));
        const target = sum(numbersFor(table, targetField, rows));
        return {
          group,
          metrics: { [metricLabel]: operation.metricName === "variance_percent" ? variancePercent(actual, target) ?? 0 : variance(actual, target) },
          rank: 0
        };
      })
      .sort((a, b) => a.metrics[metricLabel] - b.metrics[metricLabel])
      .map((item, index) => ({ ...item, rank: index + 1 }));

    return [{ dimension, filters: operation.filters, items }];
  }

  return [];
}

// Groups rows by two dimensions at once (e.g. Region x Month) — a date-typed dimension is bucketed
// to a calendar-month label first, since raw per-day periods would make the cross-tab explode into
// one row per day/group pair instead of a readable month/group breakdown.
export function compareByTwoDimensions(table: DatasetTable, dimensionA: string, dimensionB: string, metricNames: string[], limit: number | null): CrossComparisonResult | null {
  const fieldA = table.fields.find((field) => field.name === dimensionA);
  const fieldB = table.fields.find((field) => field.name === dimensionB);

  if (!fieldA || !fieldB || metricNames.length === 0) {
    return null;
  }

  const keyFor = (row: DatasetTable["rows"][number], field: FieldMeta): string => {
    if (field.type === "date") {
      const parsed = parsePeriodDate(toDisplay(row[field.name]));
      return parsed ? parsed.toLocaleString("en-US", { month: "short", year: "numeric" }) : toDisplay(row[field.name]);
    }

    return toDisplay(row[field.name]);
  };

  const groups = new Map<string, { groupA: string; groupB: string; rows: DatasetTable["rows"] }>();

  for (const row of table.rows) {
    const groupA = keyFor(row, fieldA);
    const groupB = keyFor(row, fieldB);
    const key = `${groupA}\u0000${groupB}`;
    const existing = groups.get(key);

    if (existing) {
      existing.rows.push(row);
    } else {
      groups.set(key, { groupA, groupB, rows: [row] });
    }
  }

  const primaryMetric = metricNames[0];
  const idField = findIdentifierField(table);
  const fieldNames = table.fields.map((field) => field.name);
  const revenueField = findRevenueField(fieldNames);
  const profitField = findProfitField(fieldNames);

  let items = Array.from(groups.values()).map(({ groupA, groupB, rows }) => {
    const metrics = metricNames.reduce<Record<string, number>>((result, metric) => {
      result[metric] = sum(numbersFor(table, metric, rows));
      return result;
    }, {});

    const orderCount = idField ? new Set(rows.map((row) => toDisplay(row[idField]))).size : rows.length;
    metrics["Order Count"] = orderCount;

    if (revenueField) {
      const rev = metrics[revenueField] ?? sum(numbersFor(table, revenueField, rows));
      if (orderCount > 0) metrics["Average Order Value"] = rev / orderCount;
      if (profitField) {
        const prof = metrics[profitField] ?? sum(numbersFor(table, profitField, rows));
        metrics["Weighted Margin"] = rev !== 0 ? prof / rev : 0;
      }
    }

    if (orderCount > 0) {
      for (const metric of metricNames) {
        if (metric === revenueField) continue;
        const perEntityKey = `Avg ${metric} per ${idField ? humanLabel(idField) : "Record"}`;
        metrics[perEntityKey] = metrics[metric] / orderCount;
      }
    }

    return { groupA, groupB, metrics };
  });

  items = items.sort((a, b) => b.metrics[primaryMetric] - a.metrics[primaryMetric]).slice(0, limit ?? items.length);

  return { dimensionA, dimensionB, items };
}

function round(value: number): number {
  return Math.round(value * 100) / 100;
}

function formatNumber(value: number, percentage = false): string {
  const scaled = percentage ? value * 100 : value;
  const suffix = percentage ? "%" : "";

  if (!percentage && Math.abs(scaled) >= 1_000_000_000) {
    return `${round(scaled / 1_000_000_000)}B`;
  }

  if (!percentage && Math.abs(scaled) >= 1_000_000) {
    return `${round(scaled / 1_000_000)}M`;
  }

  if (!percentage && Math.abs(scaled) >= 1_000) {
    return `${round(scaled / 1_000)}K`;
  }

  return `${round(scaled)}${suffix}`;
}

function buildInsights(result: Omit<AnalysisResult, "insights">): InsightResult[] {
  const insights: InsightResult[] = [];
  const firstComparison = result.comparisons[0];
  const firstTrend = result.trends[0];
  const firstCorrelation = result.correlations[0];
  const firstDriver = result.drivers[0];

  if (firstComparison?.items[0]) {
    const metric = Object.keys(firstComparison.items[0].metrics)[0];
    const top = firstComparison.items[0];
    insights.push({
      id: "top_group",
      title: `${top.group} leads ${firstComparison.dimension}`,
      evidence: `${top.group} ranks first for ${metric} at ${formatNumber(top.metrics[metric])}${top.contributionPercent !== undefined ? `, contributing ${formatNumber(top.contributionPercent, true)}` : ""}.`,
      importance: "high"
    });
  }

  if (firstTrend) {
    insights.push({
      id: "trend_direction",
      title: `${firstTrend.field} is trending ${firstTrend.direction}`,
      evidence: `${firstTrend.field} changed from ${formatNumber(firstTrend.firstValue)} to ${formatNumber(firstTrend.latestValue)}, a change of ${formatNumber(firstTrend.absoluteChange)}${firstTrend.percentChange !== null ? ` (${formatNumber(firstTrend.percentChange, true)})` : ""}.`,
      importance: "high"
    });
  }

  if (firstDriver?.contributors[0]) {
    insights.push({
      id: "primary_driver",
      title: `${firstDriver.contributors[0].group} is the largest driver`,
      evidence: `${firstDriver.contributors[0].group} contributed ${formatNumber(firstDriver.contributors[0].contribution)} of the ${formatNumber(firstDriver.totalChange)} total change in ${firstDriver.metric}.`,
      importance: "medium"
    });
  }

  if (firstCorrelation) {
    insights.push({
      id: "strongest_relationship",
      title: `${firstCorrelation.x} and ${firstCorrelation.y} have the strongest observed relationship`,
      evidence: `Pearson r is ${round(firstCorrelation.r)} across ${firstCorrelation.observations} observations, a ${firstCorrelation.strength} ${firstCorrelation.direction} relationship.`,
      importance: Math.abs(firstCorrelation.r) >= 0.7 ? "high" : "medium"
    });
  }

  if (result.anomalies[0]) {
    insights.push({
      id: "anomaly",
      title: `Unusual ${result.anomalies[0].field} value detected`,
      evidence: `${result.anomalies[0].rowLabel} has ${result.anomalies[0].field} of ${formatNumber(result.anomalies[0].value)}: ${result.anomalies[0].reason}.`,
      importance: result.anomalies[0].severity
    });
  }

  if (result.qualityIssues[0]) {
    insights.push({
      id: "quality_issue",
      title: "Data quality needs attention",
      evidence: result.qualityIssues[0].message,
      importance: result.qualityIssues[0].severity
    });
  }

  return insights.slice(0, 6);
}

export function executeAnalysisPlan(plan: AnalysisPlan, dataset: SelectedDataset, fieldTypes: Record<string, DataType>): AnalysisResult {
  const table = createTable(dataset, fieldTypes);
  const metrics = buildMetricResults(table);
  const comparisons: ComparisonResult[] = [];
  const crossComparisons: CrossComparisonResult[] = [];
  const trends: TrendResult[] = [];
  const correlations: CorrelationResult[] = [];
  const drivers: DriverResult[] = [];
  const discountBands: DiscountBandResult[] = [];
  const lossConcentration: LossConcentrationResult[] = [];
  let anomalies: AnomalyResult[] = [];
  let qualityIssues: DataQualityIssue[] = [];
  let riskFindings: RiskFinding[] = [];

  for (const operation of plan.operations) {
    const scopedTable = applyFilters(table, operation.filters);
    const dimension = getPrimaryDimension(operation, scopedTable);
    const metric = getPrimaryMetric(operation, scopedTable);

    if ((operation.type === "compare" || operation.type === "rank" || operation.type === "group") && dimension) {
      const metricNames = operation.metrics.length > 0 ? operation.metrics : metric ? [metric] : [];
      const comparison = compareByDimension(scopedTable, dimension, metricNames, operation.sort, operation.limit, operation.filters);

      if (comparison) {
        comparisons.push(comparison);
      }
    }

    if (operation.type === "compare_cross" && operation.dimensions.length >= 2) {
      const metricNames = operation.metrics.length > 0 ? operation.metrics : metric ? [metric] : [];
      const cross = compareByTwoDimensions(scopedTable, operation.dimensions[0], operation.dimensions[1], metricNames, operation.limit ?? 20);

      if (cross) {
        crossComparisons.push(cross);
      }
    }

    if (operation.type === "trend") {
      trends.push(...buildTrends(scopedTable, operation));
    }

    if (operation.type === "correlate") {
      correlations.push(...buildCorrelations(scopedTable, operation));
    }

    if (operation.type === "detect_outliers") {
      anomalies = detectAnomalies(scopedTable);
    }

    if (operation.type === "check_quality") {
      qualityIssues = checkDataQuality(scopedTable);
    }

    if (operation.type === "contribution_analysis") {
      drivers.push(...buildDrivers(scopedTable, operation));
    }

    if (operation.type === "calculate_metric") {
      comparisons.push(...buildCalculatedMetricComparisons(scopedTable, operation));
    }

    if (operation.type === "discount_band_analysis") {
      discountBands.push(...buildDiscountBandAnalysis(scopedTable));
    }

    if (operation.type === "risk_investigation") {
      riskFindings = buildRiskFindings(scopedTable);
    }

    if (operation.type === "loss_concentration" && dimension) {
      const result = buildLossConcentration(scopedTable, dimension);

      if (result) {
        lossConcentration.push(result);
      }
    }
  }

  const overallIdField = findIdentifierField(table);
  // Distinct-ID order count at the dataset level, independent of any grouping — so "how many
  // orders are there" never depends on a dimension having been named in the question, and the
  // engine never has to claim this is unavailable when an ID-like column exists.
  const overallOrderCount = overallIdField ? new Set(table.rows.map((row) => toDisplay(row[overallIdField]))).size : null;

  const partial = {
    intent: plan.intent,
    objective: plan.objective,
    rowCount: dataset.values.length > 0 ? Math.max(dataset.values.length - 1, 0) : 0,
    columnCount: dataset.columnCount,
    overallOrderCount,
    metrics,
    comparisons,
    crossComparisons,
    trends,
    anomalies,
    correlations,
    drivers,
    qualityIssues,
    discountBands,
    riskFindings,
    lossConcentration
  };

  return {
    ...partial,
    insights: buildInsights(partial)
  };
}
