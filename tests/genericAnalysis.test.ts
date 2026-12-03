// Regression tests for the generic (dataset-agnostic) analytical fixes: multi-metric aggregation,
// executive summaries, cross-dimension comparisons, status-aware data quality, and concentration.
// Deliberately uses column names ("Sales", "NetIncome", "COGS", "Area", "Tier", "Status") that are
// NOT the literal "Revenue"/"Profit"/"Region" names the rest of the test suite uses, so these tests
// fail if a fix only works by coincidentally matching the sample dataset's exact column names.
import assert from "node:assert/strict";
import { createHeuristicAnalysisPlan } from "../server/ai/analysisHeuristics";
import { createFormattedEvidence } from "../server/ai/analystService";
import { executeAnalysisPlan } from "../src/shared/analysis/analysisEngine";
import type { SelectedDataset } from "../src/shared/analysis/analysisPlan";
import type { DataType } from "../src/taskpane/types/dataProfile";

const headers = ["Date", "Area", "SKU", "Tier", "Status", "OrderRef", "Sales", "COGS", "NetIncome", "TargetSales", "Units", "DiscountRate"];

const coreRows: (string | number)[][] = [
  ["2026-01-05", "East", "X", "Retail", "Completed", "A1", 1000, 600, 400, 900, 10, 0.05],
  ["2026-01-10", "East", "Y", "Wholesale", "Completed", "A2", 500, 300, 200, 600, 5, 0.1],
  ["2026-02-03", "East", "X", "Retail", "Completed", "A3", 1200, 700, 500, 1000, 12, 0.02],
  ["2026-02-15", "West", "Z", "Retail", "Completed", "A4", 800, 500, 300, 850, 8, 0],
  ["2026-03-01", "West", "Y", "Wholesale", "Completed", "A5", 600, 400, 200, 650, 6, 0],
  ["2026-03-20", "West", "Z", "Retail", "Completed", "A6", 900, 600, 300, 950, 9, 0]
];

const coreDataset: SelectedDataset = {
  worksheetName: "Sheet1",
  rangeAddress: `A1:L${coreRows.length + 1}`,
  rowCount: coreRows.length + 1,
  columnCount: headers.length,
  values: [headers, ...coreRows]
};

const fieldTypes: Record<string, DataType> = {
  Date: "date",
  Area: "text",
  SKU: "text",
  Tier: "text",
  Status: "text",
  OrderRef: "text",
  Sales: "number",
  COGS: "number",
  NetIncome: "number",
  TargetSales: "number",
  Units: "number",
  DiscountRate: "number"
};

const dataProfile = {
  worksheetName: "Sheet1",
  rangeAddress: coreDataset.rangeAddress,
  rowCount: coreDataset.rowCount,
  columnCount: coreDataset.columnCount,
  columns: headers.map((name) => ({ name, type: fieldTypes[name] }))
};

function almostEqual(actual: number, expected: number, message: string) {
  assert.ok(Math.abs(actual - expected) < 0.000001, `${message}: expected ${expected}, received ${actual}`);
}

// --- Multi-metric aggregation is generic (not tied to literal "Revenue"/"Profit" column names) ---

const marginPrompt = "Compare the areas based on total sales, total net income, and profit margin. Rank them from highest to lowest sales.";
const marginPlan = createHeuristicAnalysisPlan(marginPrompt, dataProfile, null, coreDataset);
assert.ok(marginPlan.operations.some((op) => op.metrics.includes("Sales")), "should compare Sales");
assert.ok(marginPlan.operations.some((op) => op.metrics.includes("NetIncome")), "should compare NetIncome (generic profit-like field)");
assert.ok(marginPlan.operations.some((op) => op.metricName === "profit_margin"), "should calculate profit margin generically");

const marginResult = executeAnalysisPlan(marginPlan, coreDataset, fieldTypes);
const salesComparison = marginResult.comparisons.find((c) => c.items[0] && "Sales" in c.items[0].metrics);
assert.ok(salesComparison, "Sales comparison present");
assert.equal(salesComparison!.items[0].group, "East");
assert.equal(salesComparison!.items[0].metrics.Sales, 2700);
assert.equal(salesComparison!.items[1].metrics.Sales, 2300);

const marginComparison = marginResult.comparisons.find((c) => c.items[0] && "Profit Margin" in c.items[0].metrics);
assert.ok(marginComparison, "weighted margin comparison present");
const eastMargin = marginComparison!.items.find((item) => item.group === "East")!.metrics["Profit Margin"];
const westMargin = marginComparison!.items.find((item) => item.group === "West")!.metrics["Profit Margin"];
almostEqual(eastMargin, 1100 / 2700, "East weighted margin = SUM(NetIncome)/SUM(Sales), not average of row margins");
almostEqual(westMargin, 800 / 2300, "West weighted margin");

// A plain "compare X and Y by A and B" prompt (no "margin" keyword) must still expand to every
// explicitly named metric generically, via name OR humanized-name matching — not a hardcoded pair.
const multiMetricPlan = createHeuristicAnalysisPlan("Compare East and West by sales and net income.", dataProfile, null, coreDataset);
assert.ok(multiMetricPlan.operations.some((op) => op.metrics.includes("Sales")), "names Sales");
assert.ok(multiMetricPlan.operations.some((op) => op.metrics.includes("NetIncome")), "names NetIncome via humanized match");

// --- Executive summary covers several real dimensions generically, not one arbitrary column ---

const summaryPlan = createHeuristicAnalysisPlan("Give me an executive summary of this data.", dataProfile, null, coreDataset);
const summaryDimensions = new Set(summaryPlan.operations.filter((op) => op.type === "compare").flatMap((op) => op.dimensions));
assert.ok(summaryDimensions.has("Area"), "executive summary breaks down by Area");
assert.ok(summaryDimensions.size >= 2, "executive summary covers more than one dimension generically");
assert.ok(summaryPlan.operations.some((op) => op.type === "check_quality"), "executive summary includes data quality");

const summaryResult = executeAnalysisPlan(summaryPlan, coreDataset, fieldTypes);
const summaryEvidence = createFormattedEvidence(summaryResult);
assert.ok(summaryEvidence.some((line) => /Overall NetIncome Margin/.test(line)), `overall margin evidence should name the generically-detected fields: ${summaryEvidence.join(" | ")}`);

// --- Cross-dimension analysis: "Sales by month and area" ---

const crossPlan = createHeuristicAnalysisPlan("Sales by month and area.", dataProfile, null, coreDataset);
assert.ok(crossPlan.operations.some((op) => op.type === "compare_cross"), "detects a two-dimension (time x category) breakdown request");

const crossResult = executeAnalysisPlan(crossPlan, coreDataset, fieldTypes);
assert.ok(crossResult.crossComparisons.length > 0, "cross comparison computed");
const crossItems = crossResult.crossComparisons[0].items;
const janEast = crossItems.find((item) => item.groupA === "Jan 2026" && item.groupB === "East");
const marWest = crossItems.find((item) => item.groupA === "Mar 2026" && item.groupB === "West");
assert.ok(janEast && marWest, "finds both expected month/area buckets");
assert.equal(janEast!.metrics.Sales, 1500);
assert.equal(marWest!.metrics.Sales, 1500);

const crossEvidence = createFormattedEvidence(crossResult);
assert.ok(crossEvidence.some((line) => line.includes("Area East") || line.includes("Area West") || /Area \w/.test(line)), "cross comparison surfaced in evidence");

// --- Status-aware, generic data quality: returns aren't data errors, "NetIncome" is recognized ---
// as a profit-like field even though it doesn't literally contain "profit".

const qualityHeaders = headers;
const qualityRows: (string | number)[][] = [
  ["2026-01-01", "East", "X", "Retail", "Completed", "B1", 100, 60, 40, 100, 2, 0],
  ["2026-01-02", "East", "X", "Retail", "Returned", "B2", 50, 30, 20, 100, -3, 0],
  ["2026-01-03", "East", "X", "Retail", "Completed", "B3", 80, 50, 30, 100, -2, 0],
  ["2026-01-04", "East", "X", "Retail", "Completed", "B4", 200, 100, 150, 100, 4, 0],
  ["2026-01-05", "East", "X", "Retail", "Cancelled", "B5", 0, 0, 25, 100, 1, 0]
];

const qualityDataset: SelectedDataset = {
  worksheetName: "Sheet1",
  rangeAddress: `A1:L${qualityRows.length + 1}`,
  rowCount: qualityRows.length + 1,
  columnCount: qualityHeaders.length,
  values: [qualityHeaders, ...qualityRows]
};

const qualityPlan = createHeuristicAnalysisPlan("Check this data for quality issues.", dataProfile, null, qualityDataset);
const qualityResult = executeAnalysisPlan(qualityPlan, qualityDataset, fieldTypes);

const returnedQuantityIssue = qualityResult.qualityIssues.find((issue) => issue.type === "negative_values" && issue.field === "Units" && issue.severity === "low");
assert.ok(returnedQuantityIssue, "negative Units on a Returned order is a low-severity note, not an error");
assert.match(returnedQuantityIssue!.message, /B2/);

const trueErrorQuantityIssue = qualityResult.qualityIssues.find((issue) => issue.type === "negative_values" && issue.field === "Units" && issue.severity === "high");
assert.ok(trueErrorQuantityIssue, "negative Units on a Completed order (no return) is still flagged as a likely error");
assert.match(trueErrorQuantityIssue!.message, /B3/);

assert.ok(qualityResult.qualityIssues.some((issue) => issue.type === "financial_mismatch"), "NetIncome not reconciling with Sales - COGS is flagged generically");
assert.ok(qualityResult.qualityIssues.some((issue) => issue.type === "status_note" && /[Rr]eturned|[Cc]ancelled/.test(issue.message)), "returned/cancelled orders surfaced as a business note, not an error");

// --- Concentration / HHI only appears when the question actually asks about dependence ---

const concentrationDataset: SelectedDataset = {
  ...coreDataset,
  values: [
    headers,
    ...coreRows,
    ["2026-03-25", "West", "X", "Retail", "Completed", "A7", 50, 30, 10, 60, 1, 0],
    ["2026-03-26", "West", "Y", "Wholesale", "Completed", "A8", 40, 25, 8, 50, 1, 0]
  ]
};
const concentrationPlan = createHeuristicAnalysisPlan("Are we too dependent on a few SKUs for sales?", dataProfile, null, concentrationDataset);
const concentrationResult = executeAnalysisPlan(concentrationPlan, concentrationDataset, fieldTypes);
const concentrationEvidence = createFormattedEvidence(concentrationResult);
assert.ok(concentrationEvidence.some((line) => /Herfindahl-Hirschman/.test(line)), "concentration/HHI evidence appears when the question asks about dependence");

// Same dataset, same 3-group SKU comparison, but no concentration/dependence language in the
// question — the gate must suppress HHI here even though there's a qualifying 3+ item comparison.
const plainSkuPlan = createHeuristicAnalysisPlan("Compare SKUs by sales.", dataProfile, null, concentrationDataset);
const plainSkuResult = executeAnalysisPlan(plainSkuPlan, concentrationDataset, fieldTypes);
const plainSkuEvidence = createFormattedEvidence(plainSkuResult);
assert.ok(plainSkuResult.comparisons.some((c) => c.items.length >= 3), "sanity check: a qualifying 3+ group comparison does exist here");
assert.ok(!plainSkuEvidence.some((line) => /Herfindahl-Hirschman/.test(line)), "HHI is not injected into unrelated comparison questions");

console.log("genericAnalysis tests passed");
