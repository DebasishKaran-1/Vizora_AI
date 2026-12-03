import type { DataProfile, DataType } from "../../taskpane/types/dataProfile";
import type { AnalysisOperation, SelectedDataset } from "./analysisPlan";
import { buildTrends, categoricalFields, compareByDimension, createTable, dateFields, numericFields } from "./analysisEngine";

export interface AutoChartBlock {
  title: string;
  headers: [string, string];
  rows: [string, number][];
  kind: "trend" | "comparison";
}

const maxTotalCharts = 8;
const maxTrendMetrics = 2;
const maxDimensions = 6;
const maxMetricsPerDimension = 2;

function metricPriority(name: string): number {
  if (/revenue|sales|amount|total\s*value/i.test(name)) return 0;
  if (/profit|margin/i.test(name)) return 1;
  if (/quantity|units\b|count\b/i.test(name)) return 2;
  return 3;
}

function distinctCount(values: (string | number | boolean | null)[]): number {
  return new Set(values.map((value) => (value === null ? "" : String(value)))).size;
}

// Deterministically picks a small, meaningful set of comparisons and trends straight from the
// dataset itself — no LLM involved — so a generic "make charts" request produces several real
// breakdowns instead of whatever single comparison an LLM plan happened to pick (which, for a
// vague prompt, can land on a near-unique id column and produce a chart nobody can use). Columns
// that are effectively identifiers (too many distinct values to group meaningfully) are excluded.
export function buildAutoChartPlan(dataset: SelectedDataset, dataProfile: DataProfile): AutoChartBlock[] {
  const fieldTypes: Record<string, DataType> = Object.fromEntries(dataProfile.columns.map((column) => [column.name, column.type]));
  const table = createTable(dataset, fieldTypes);
  const rowCount = table.rows.length;

  if (rowCount === 0) {
    return [];
  }

  const metrics = numericFields(table)
    .map((field) => field.name)
    .sort((a, b) => metricPriority(a) - metricPriority(b));

  const maxCardinality = Math.max(2, Math.min(12, Math.round(rowCount * 0.6)));
  const dimensions = categoricalFields(table)
    .map((field) => field.name)
    .filter((name) => {
      const distinct = distinctCount(table.rows.map((row) => row[name]));
      return distinct >= 2 && distinct <= maxCardinality;
    })
    .slice(0, maxDimensions);

  const blocks: AutoChartBlock[] = [];
  const dateField = dateFields(table)[0]?.name ?? null;

  if (dateField) {
    for (const metric of metrics.slice(0, maxTrendMetrics)) {
      if (blocks.length >= maxTotalCharts) break;

      const operation: AnalysisOperation = {
        id: "auto-trend",
        type: "trend",
        fields: [],
        dimensions: [],
        metrics: [metric],
        aggregation: "sum",
        filters: [],
        sort: "none",
        limit: null,
        metricName: null
      };

      const trend = buildTrends(table, operation)[0];

      if (trend && trend.points.length >= 2) {
        blocks.push({
          title: `${metric} over time`,
          headers: ["Period", metric],
          rows: trend.points.map((point) => [point.period, point.value]),
          kind: "trend"
        });
      }
    }
  }

  dimensionLoop: for (const dimension of dimensions) {
    for (const metric of metrics.slice(0, maxMetricsPerDimension)) {
      if (blocks.length >= maxTotalCharts) break dimensionLoop;

      const comparison = compareByDimension(table, dimension, [metric], "descending", 10, []);

      if (comparison && comparison.items.length >= 2) {
        blocks.push({
          title: `${metric} by ${dimension}`,
          headers: [dimension, metric],
          rows: comparison.items.map((item) => [item.group, item.metrics[metric] ?? 0]),
          kind: "comparison"
        });
      }
    }
  }

  return blocks;
}
