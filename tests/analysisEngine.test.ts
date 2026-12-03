import assert from "node:assert/strict";
import { createHeuristicAnalysisPlan, resolveFocusGroup } from "../server/ai/analysisHeuristics";
import { executeAnalysisPlan } from "../src/shared/analysis/analysisEngine";
import type { AnalysisPlan, SelectedDataset } from "../src/shared/analysis/analysisPlan";
import { average, cagr, contributionPercent, growthPercent, median, pearsonCorrelation, standardDeviation, sum, variance, variancePercent } from "../src/shared/analysis/statistics";
import type { DataType } from "../src/taskpane/types/dataProfile";

function almostEqual(actual: number | null, expected: number, message: string) {
  assert.notEqual(actual, null, message);
  assert.ok(Math.abs((actual as number) - expected) < 0.000001, `${message}: expected ${expected}, received ${actual}`);
}

const dataset: SelectedDataset = {
  worksheetName: "Sheet1",
  rangeAddress: "A1:F5",
  rowCount: 5,
  columnCount: 6,
  values: [
    ["Date", "Region", "Product", "Revenue", "Profit", "Target Revenue"],
    ["Jan", "North", "A", 100, 20, 120],
    ["Feb", "North", "B", 140, 42, 130],
    ["Jan", "South", "A", 80, 16, 100],
    ["Feb", "South", "C", 60, 6, 120]
  ],
  text: [
    ["Date", "Region", "Product", "Revenue", "Profit", "Target Revenue"],
    ["Jan", "North", "A", "100", "20", "120"],
    ["Feb", "North", "B", "140", "42", "130"],
    ["Jan", "South", "A", "80", "16", "100"],
    ["Feb", "South", "C", "60", "6", "120"]
  ]
};

const fieldTypes: Record<string, DataType> = {
  Date: "date",
  Region: "text",
  Product: "text",
  Revenue: "number",
  Profit: "number",
  "Target Revenue": "number"
};

const dataProfile = {
  worksheetName: "Sheet1",
  rangeAddress: "A1:F5",
  rowCount: 5,
  columnCount: 6,
  columns: [
    { name: "Date", type: "date" as const },
    { name: "Region", type: "text" as const },
    { name: "Product", type: "text" as const },
    { name: "Revenue", type: "number" as const },
    { name: "Profit", type: "number" as const },
    { name: "Target Revenue", type: "number" as const }
  ]
};

function plan(operations: AnalysisPlan["operations"]): AnalysisPlan {
  return {
    intent: "key_insights",
    objective: "test",
    operations
  };
}

assert.equal(sum([1, 2, 3]), 6);
assert.equal(average([2, 4, 6]), 4);
assert.equal(median([3, 1, 2, 4]), 2.5);
almostEqual(standardDeviation([2, 4, 4, 4, 5, 5, 7, 9]), 2, "standard deviation");
almostEqual(growthPercent(100, 125), 0.25, "growth percent");
assert.equal(variance(90, 100), -10);
almostEqual(variancePercent(90, 100), -0.1, "variance percent");
almostEqual(contributionPercent(25, 100), 0.25, "contribution percent");
almostEqual(cagr(100, 121, 2), 0.1, "cagr");
almostEqual(pearsonCorrelation([1, 2, 3], [2, 4, 6]), 1, "pearson correlation");

const comparison = executeAnalysisPlan(
  plan([
    {
      id: "compare_region",
      type: "compare",
      fields: [],
      dimensions: ["Region"],
      metrics: ["Revenue"],
      aggregation: "sum",
      filters: [],
      sort: "descending",
      limit: null,
      metricName: null
    }
  ]),
  dataset,
  fieldTypes
).comparisons[0];

assert.equal(comparison.items[0].group, "North");
assert.equal(comparison.items[0].metrics.Revenue, 240);
assert.equal(comparison.items[1].group, "South");
assert.equal(comparison.items[1].metrics.Revenue, 140);

const margin = executeAnalysisPlan(
  plan([
    {
      id: "margin_region",
      type: "calculate_metric",
      fields: [],
      dimensions: ["Region"],
      metrics: [],
      aggregation: null,
      filters: [],
      sort: "descending",
      limit: null,
      metricName: "profit_margin"
    }
  ]),
  dataset,
  fieldTypes
).comparisons[0];

almostEqual(margin.items.find((item) => item.group === "North")?.metrics["Profit Margin"] ?? null, 62 / 240, "weighted margin");

const trend = executeAnalysisPlan(
  plan([
    {
      id: "trend_revenue",
      type: "trend",
      fields: ["Date", "Revenue"],
      dimensions: [],
      metrics: ["Revenue"],
      aggregation: "sum",
      filters: [],
      sort: "none",
      limit: null,
      metricName: null
    }
  ]),
  dataset,
  fieldTypes
).trends[0];

assert.equal(trend.firstValue, 180);
assert.equal(trend.latestValue, 200);
almostEqual(trend.percentChange, 20 / 180, "trend percent change");

const qualityDataset: SelectedDataset = {
  ...dataset,
  values: [...dataset.values, ["Feb", "South", "C", 60, 6, 120], ["Mar", "West", "", null, 0, 80]],
  text: [...(dataset.text ?? []), ["Feb", "South", "C", "60", "6", "120"], ["Mar", "West", "", "", "0", "80"]],
  rowCount: 7
};
const quality = executeAnalysisPlan(
  plan([
    {
      id: "quality",
      type: "check_quality",
      fields: ["Date", "Region", "Product", "Revenue", "Profit", "Target Revenue"],
      dimensions: [],
      metrics: [],
      aggregation: null,
      filters: [],
      sort: "none",
      limit: null,
      metricName: null
    }
  ]),
  qualityDataset,
  fieldTypes
);

assert.ok(quality.qualityIssues.some((issue) => issue.type === "duplicate_rows"));
assert.ok(quality.qualityIssues.some((issue) => issue.type === "missing_values" && issue.field === "Revenue"));

const anomalies = executeAnalysisPlan(
  plan([
    {
      id: "anomalies",
      type: "detect_outliers",
      fields: ["Revenue"],
      dimensions: [],
      metrics: [],
      aggregation: null,
      filters: [],
      sort: "none",
      limit: null,
      metricName: null
    }
  ]),
  {
    ...dataset,
    values: [
      ["Date", "Region", "Product", "Revenue", "Profit", "Target Revenue"],
      ["Jan", "North", "A", 100, 20, 120],
      ["Feb", "North", "B", 105, 21, 130],
      ["Mar", "South", "A", 98, 16, 100],
      ["Apr", "South", "C", 102, 6, 120],
      ["May", "West", "C", 1000, 6, 120]
    ],
    rowCount: 6
  },
  fieldTypes
).anomalies;

assert.ok(anomalies.some((anomaly) => anomaly.field === "Revenue" && anomaly.value === 1000));

const missingFieldPlan = createHeuristicAnalysisPlan("Compare revenue by country.", dataProfile, null, dataset);
assert.equal(missingFieldPlan.operations.length, 0);
assert.match(missingFieldPlan.objective, /Country is not present/);

const noDatePlan = createHeuristicAnalysisPlan(
  "How is revenue trending?",
  {
    ...dataProfile,
    columns: dataProfile.columns.filter((column) => column.name !== "Date")
  },
  null,
  dataset
);
assert.equal(noDatePlan.operations.length, 0);
assert.match(noDatePlan.objective, /requires a date or time field/);

const noNumericPlan = createHeuristicAnalysisPlan(
  "What metrics are correlated?",
  {
    ...dataProfile,
    columns: dataProfile.columns.filter((column) => column.type !== "number")
  },
  null,
  dataset
);
assert.equal(noNumericPlan.operations.length, 0);
assert.match(noNumericPlan.objective, /requires at least two suitable numeric fields/);

const richComparisonPlan = createHeuristicAnalysisPlan("Compare regions.", dataProfile, null, dataset);
assert.ok(richComparisonPlan.operations.some((operation) => operation.metrics.includes("Revenue")));
assert.ok(richComparisonPlan.operations.some((operation) => operation.metrics.includes("Profit")));
assert.ok(richComparisonPlan.operations.some((operation) => operation.metricName === "profit_margin"));

// resolveFocusGroup: matches an actual data VALUE named in the prompt (not just a column name).
assert.deepEqual(resolveFocusGroup("Why is South underperforming?", dataset, dataProfile), { dimension: "Region", value: "South" });
assert.equal(resolveFocusGroup("Why is everything slow?", dataset, dataProfile), null);

const followUpPlan = createHeuristicAnalysisPlan("What about profit?", dataProfile, {
  lastIntent: "comparison",
  lastMetric: "Revenue",
  lastDimension: "Product",
  lastFilters: [{ field: "Region", operator: "equals", value: "North" }],
  lastComparedGroups: ["North", "South"],
  lastAnalysisSummary: "North leads revenue.",
  lastFocusGroup: { dimension: "Region", value: "North" }
}, dataset);
assert.ok(followUpPlan.operations.some((operation) => operation.dimensions.includes("Product") && operation.metrics.includes("Profit")));
assert.ok(followUpPlan.operations.some((operation) => operation.filters.some((filter) => filter.field === "Region" && filter.value === "North")));

const whyPlan = createHeuristicAnalysisPlan("Why?", dataProfile, {
  lastIntent: "comparison",
  lastMetric: "Revenue",
  lastDimension: "Region",
  lastFilters: [],
  lastComparedGroups: ["North", "South"],
  lastAnalysisSummary: "North leads revenue.",
  lastFocusGroup: { dimension: "Region", value: "North" }
}, dataset);
assert.ok(whyPlan.operations.some((operation) => operation.dimensions.includes("Product") && operation.filters.some((filter) => filter.field === "Region" && filter.value === "North")));

const filteredBreakdown = executeAnalysisPlan(whyPlan, dataset, fieldTypes).comparisons[0];
assert.equal(filteredBreakdown.dimension, "Product");
assert.equal(filteredBreakdown.items[0].group, "B");
assert.equal(filteredBreakdown.items[0].metrics.Revenue, 140);

const productDriverPlan = createHeuristicAnalysisPlan("Which product is driving that?", dataProfile, {
  lastIntent: "follow_up",
  lastMetric: "Profit",
  lastDimension: "Product",
  lastFilters: [{ field: "Region", operator: "equals", value: "North" }],
  lastComparedGroups: ["B", "A"],
  lastAnalysisSummary: "Product B leads profit within North.",
  lastFocusGroup: { dimension: "Region", value: "North" }
}, dataset);
assert.ok(productDriverPlan.operations.some((operation) => operation.type === "compare" && operation.dimensions.includes("Product") && operation.metrics.includes("Profit")));
assert.ok(productDriverPlan.operations.every((operation) => operation.filters.some((filter) => filter.field === "Region" && filter.value === "North")));
assert.ok(productDriverPlan.operations.every((operation) => operation.type !== "contribution_analysis"));

// Regression: the bug this replaced picked lastComparedGroups[0] (the TOP-ranked group) as "the
// group being discussed," which breaks as soon as the user is actually asking about a group that
// isn't ranked first. Here the conversation is about South (lastFocusGroup), even though South is
// NOT first in lastComparedGroups (North is) -- the plan must still filter to South, not North.
const nonTopRankedFocusPlan = createHeuristicAnalysisPlan("Which product is driving that?", dataProfile, {
  lastIntent: "driver_analysis",
  lastMetric: "Revenue",
  lastDimension: "Region",
  lastFilters: [],
  lastComparedGroups: ["North", "South"],
  lastAnalysisSummary: "South is underperforming.",
  lastFocusGroup: { dimension: "Region", value: "South" }
}, dataset);
assert.ok(nonTopRankedFocusPlan.operations.some((operation) => operation.dimensions.includes("Product")));
assert.ok(nonTopRankedFocusPlan.operations.every((operation) => operation.filters.some((filter) => filter.field === "Region" && filter.value === "South")));
assert.ok(nonTopRankedFocusPlan.operations.every((operation) => !operation.filters.some((filter) => filter.value === "North")));

// Regression: "What about profit?" infers dimension="Region" (the last-used dimension, carried
// over from an unrelated prior turn) which happens to equal the focus dimension itself. Comparing
// "by Region" unfiltered would silently drop the South scope; it must break down by a different
// field (Product) and keep the Region=South filter instead.
const sameDimensionFollowUpPlan = createHeuristicAnalysisPlan("What about profit?", dataProfile, {
  lastIntent: "comparison",
  lastMetric: "Revenue",
  lastDimension: "Region",
  lastFilters: [],
  lastComparedGroups: ["North", "South"],
  lastAnalysisSummary: "South is underperforming.",
  lastFocusGroup: { dimension: "Region", value: "South" }
}, dataset);
assert.ok(sameDimensionFollowUpPlan.operations.some((operation) => operation.metrics.includes("Profit")));
assert.ok(sameDimensionFollowUpPlan.operations.every((operation) => !operation.dimensions.includes("Region")));
assert.ok(sameDimensionFollowUpPlan.operations.every((operation) => operation.filters.some((filter) => filter.field === "Region" && filter.value === "South")));

console.log("analysisEngine tests passed");
