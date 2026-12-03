// Regression tests for "Vizora AI — Deep Analysis Engine Reliability Overhaul": the six failures
// (A-F) documented against the real 50-order dataset, each with an actual-broken-response and a
// verified-ground-truth table. These are additional to tests/sixRegressionQuestions.test.ts (an
// earlier round of fixes against a differently-worded set of six questions over the same
// fixture) — this file targets bugs that earlier round did not touch: an operation-count cap that
// silently dropped a second/third/fourth named dimension's comparison bundle from evidence, a
// discount band disappearing entirely when it has zero orders, a missing explicit overall order
// count, a missing secondary "top N products" ranking alongside an unrelated primary comparison,
// and a risk-finding classification that mislabeled a data-integrity issue as a confirmed loss.
import assert from "node:assert/strict";
import { createHeuristicAnalysisPlan } from "../server/ai/analysisHeuristics";
import { createFormattedEvidence } from "../server/ai/analystService";
import { executeAnalysisPlan } from "../src/shared/analysis/analysisEngine";
import { inferSpreadsheetAction } from "../src/taskpane/utils/spreadsheetActionHeuristics";
import { salesDataProfile, salesDataset, salesFieldTypes } from "./fixtures/salesDataset50";

function almostEqual(actual: number, expected: number, message: string) {
  assert.ok(Math.abs(actual - expected) < 0.01, `${message}: expected ${expected}, received ${actual}`);
}

function findComparison(comparisons: ReturnType<typeof executeAnalysisPlan>["comparisons"], dimension: string, metric: string) {
  return comparisons.find((comparison) => comparison.dimension === dimension && comparison.items[0] && metric in comparison.items[0].metrics);
}

function plan(prompt: string) {
  return createHeuristicAnalysisPlan(prompt, salesDataProfile, null, salesDataset);
}

function run(prompt: string) {
  const analysisPlan = plan(prompt);
  const result = executeAnalysisPlan(analysisPlan, salesDataset, salesFieldTypes);
  return { plan: analysisPlan, result, evidence: createFormattedEvidence(result) };
}

// --- FAILURE A: overall order count must never be reported as unavailable ---

const promptA =
  "Give me an overview of the business performance. Calculate total revenue, total profit, total cost, total quantity sold, number of orders, and overall weighted profit margin. Also identify the top three products by revenue and their respective revenue contributions.";

assert.equal(inferSpreadsheetAction(promptA, salesDataset, salesDataProfile), null, "a business-overview question must never be routed to a spreadsheet edit action");

const resultA = run(promptA);

assert.equal(resultA.result.overallOrderCount, 50, "distinct OrderID count must be 50 for this fixture");
assert.ok(resultA.evidence.some((line) => /Total Orders.*: 50\./.test(line)), "evidence must explicitly state the total order count, not leave it to be inferred from row count");

const topProductsByRevenueA = findComparison(resultA.result.comparisons, "Product", "Revenue");
assert.equal(topProductsByRevenueA?.items[0].group, "27-inch Monitor", "top product by revenue");
almostEqual(topProductsByRevenueA?.items[0].metrics.Revenue ?? NaN, 74555.34, "top product revenue");

// --- FAILURE B: a category comparison must not swallow a separately-asked-for product ranking ---

const promptB =
  "Compare all product categories based on total revenue, total profit, total quantity sold, and weighted profit margin. Identify the highest-performing and lowest-performing categories. Also show the top five products by absolute profit.";

const resultB = run(promptB);

const categoryByRevenueB = findComparison(resultB.result.comparisons, "Category", "Revenue");
assert.equal(categoryByRevenueB?.items[0].group, "Electronics", "top category by revenue");
almostEqual(categoryByRevenueB?.items[0].metrics.Revenue ?? NaN, 250247.28, "Electronics category revenue");

const categoryByProfitB = findComparison(resultB.result.comparisons, "Category", "Profit");
almostEqual(categoryByProfitB?.items[0].metrics.Profit ?? NaN, 76507.28, "Electronics category profit");

const productsByProfitB = findComparison(resultB.result.comparisons, "Product", "Profit");
assert.ok(productsByProfitB, "a separate Product x Profit ranking must exist alongside the Category comparison");
assert.equal(productsByProfitB!.items.length, 5, "exactly the top five products requested");
assert.deepEqual(
  productsByProfitB!.items.map((item) => item.group),
  ["Standing Desk", "Noise-Cancelling Headphones", "Ergonomic Chair", "Portable SSD 1TB", "Air Purifier"],
  "top five products by absolute profit, verified order"
);
almostEqual(productsByProfitB!.items[0].metrics.Profit, 18997.2, "Standing Desk profit");
almostEqual(productsByProfitB!.items[4].metrics.Profit, 12177.16, "Air Purifier profit");

// Make sure this evidence line actually survives into the formatted evidence sent to the LLM
// (not just the raw comparisons array) — this is exactly what a 4-operation evidence cap used to drop.
assert.ok(resultB.evidence.some((line) => line.includes("Product Standing Desk ranks #1: Profit")), "top-product-by-profit evidence line must be present");

// --- FAILURE C: both named dimensions (Region AND CustomerSegment) must be fully covered ---

const promptC =
  "Compare all five regions and four customer segments based on revenue, profit, cost, order count, average order value, and weighted profit margin. Identify the leaders for revenue, absolute profit, and profitability. Explain why the highest-revenue group may not necessarily have the highest profit margin.";

const resultC = run(promptC);

const regionTable: Record<string, { revenue: number; profit: number; cost: number; margin: number }> = {
  Central: { revenue: 133375.54, profit: 54675.54, cost: 78700, margin: 0.4099 },
  South: { revenue: 131166.6, profit: 48106.6, cost: 83060, margin: 0.3668 },
  North: { revenue: 115723.25, profit: 33853.25, cost: 81870, margin: 0.2925 },
  East: { revenue: 101640.26, profit: 42490.26, cost: 59150, margin: 0.418 },
  West: { revenue: 99208.47, profit: 40228.47, cost: 58980, margin: 0.4055 }
};

const regionByRevenueC = findComparison(resultC.result.comparisons, "Region", "Revenue");
const regionByProfitC = findComparison(resultC.result.comparisons, "Region", "Profit");
const regionByCostC = findComparison(resultC.result.comparisons, "Region", "Cost");

assert.ok(regionByRevenueC && regionByProfitC && regionByCostC, "Region must be compared on revenue, profit, and cost");

for (const [region, expected] of Object.entries(regionTable)) {
  const revenueItem = regionByRevenueC!.items.find((item) => item.group === region);
  const profitItem = regionByProfitC!.items.find((item) => item.group === region);
  almostEqual(revenueItem?.metrics.Revenue ?? NaN, expected.revenue, `${region} revenue`);
  almostEqual(profitItem?.metrics.Profit ?? NaN, expected.profit, `${region} profit`);
  assert.ok(revenueItem?.metrics["Order Count"] !== undefined, `${region} must include order count`);
  assert.ok(revenueItem?.metrics["Average Order Value"] !== undefined, `${region} must include average order value`);
}

const segmentByRevenueC = findComparison(resultC.result.comparisons, "CustomerSegment", "Revenue");
const segmentByProfitC = findComparison(resultC.result.comparisons, "CustomerSegment", "Profit");

assert.ok(segmentByRevenueC && segmentByProfitC, "CustomerSegment comparisons must not be dropped when Region is also being compared in the same question");
assert.equal(segmentByRevenueC!.items.length, 4, "all four customer segments must be present, not truncated by an evidence-operation cap");

const consumerSegment = segmentByProfitC!.items.find((item) => item.group === "Consumer");
assert.ok(consumerSegment, "Consumer segment must be present");

// The region bundle alone (revenue/profit/cost/margin) already uses 4 "comparison" slots — this
// assertion is what the old slice(0, 4) evidence cap would have failed: it only shows the FIRST
// dimension's bundle and drops CustomerSegment's entirely.
assert.ok(resultC.evidence.some((line) => line.startsWith("CustomerSegment ") && line.includes("Revenue")), "CustomerSegment revenue evidence line must survive into formatted evidence");
assert.ok(resultC.evidence.some((line) => line.startsWith("CustomerSegment ") && line.includes("Profit Margin")), "CustomerSegment margin evidence line must survive into formatted evidence");

// --- FAILURE D: discount bands must never silently drop an empty band, and MoM growth per metric must stay correctly labeled ---

const promptD =
  "Analyze revenue, profit, and profit margin from January to May 2026. Calculate month-over-month revenue and profit growth. Then group orders into discount ranges and compare their order count, total revenue, total profit, and weighted profit margin. Identify whether higher discounts are associated with lower profitability and highlight unusual high-discount transactions.";

const resultD = run(promptD);

assert.equal(resultD.result.discountBands.length, 4, "all four fixed discount bands must be returned, including the empty one");

const emptyBand = resultD.result.discountBands.find((band) => band.band === ">20-30%");
assert.ok(emptyBand, "the >20-30% band must be present even though it has zero orders");
assert.equal(emptyBand!.orderCount, 0);
assert.equal(emptyBand!.averageDiscount, null, "an empty band's average discount must be null (reported as not available), not 0");
assert.equal(emptyBand!.weightedMargin, null, "an empty band's weighted margin must be null (not available), never 0%");

const lowBand = resultD.result.discountBands.find((band) => band.band === "0-10%");
const midBand = resultD.result.discountBands.find((band) => band.band === ">10-20%");
const highBand = resultD.result.discountBands.find((band) => band.band === ">30%");
assert.equal(lowBand?.orderCount, 40);
almostEqual(lowBand?.totalRevenue ?? NaN, 441034.89, "0-10% band revenue");
almostEqual(lowBand?.totalProfit ?? NaN, 181984.89, "0-10% band profit");
assert.equal(midBand?.orderCount, 9);
almostEqual(midBand?.totalRevenue ?? NaN, 139279.28, ">10-20% band revenue");
assert.equal(highBand?.orderCount, 1);
almostEqual(highBand?.totalProfit ?? NaN, -10000.05, ">30% band profit (ORD1035)");

// Verified MoM growth, independently per metric (Section 4 of the spec) — Revenue and Profit
// growth must never be swapped between each other's evidence lines.
const revenueTrendD = resultD.result.trends.find((trend) => trend.field === "Revenue");
const profitTrendD = resultD.result.trends.find((trend) => trend.field === "Profit");
assert.ok(revenueTrendD && profitTrendD, "both a Revenue trend and a Profit trend must be produced for this prompt");

const revenueGrowth = revenueTrendD!.points.slice(1).map((point, index) => (point.value - revenueTrendD!.points[index].value) / revenueTrendD!.points[index].value);
const profitGrowth = profitTrendD!.points.slice(1).map((point, index) => (point.value - profitTrendD!.points[index].value) / profitTrendD!.points[index].value);

almostEqual(revenueGrowth[0], 0.1448, "February revenue growth");
almostEqual(revenueGrowth[1], 0.3919, "March revenue growth");
almostEqual(revenueGrowth[2], -0.1889, "April revenue growth");
almostEqual(revenueGrowth[3], 0.057, "May revenue growth");
almostEqual(profitGrowth[0], 0.1775, "February profit growth");
almostEqual(profitGrowth[1], 0.342, "March profit growth");

// The evidence text must label each metric's own growth figure on its own line — this is what
// would catch a metric-key swap (e.g. February "revenue growth" showing profit's 17.8% figure).
const revenueLine = resultD.evidence.find((line) => line.startsWith("Revenue by period"));
const profitLine = resultD.evidence.find((line) => line.startsWith("Profit by period"));
assert.ok(revenueLine?.includes("Feb 2026") && revenueLine.includes("14.5%"), "Revenue's own Feb growth figure must appear on the Revenue evidence line");
assert.ok(profitLine?.includes("Feb 2026") && profitLine.includes("17.8%"), "Profit's own Feb growth figure must appear on the Profit evidence line, not the Revenue line");
assert.notEqual(revenueLine, profitLine, "Revenue and Profit per-period evidence must be reported on separate, independently-labeled lines");

// --- FAILURE E: a 4-dimension driver investigation must cover every named dimension, not just the first ---

const promptE =
  "Conduct a detailed profitability analysis across product categories, regions, customer segments, and sales channels. Identify the strongest and weakest combinations of these dimensions. Calculate revenue, profit, cost, quantity, order count, weighted profit margin, and profit contribution. Investigate how discounts and cost patterns relate to profitability. Based on the evidence, identify three actionable opportunities to improve business profitability.";

const resultE = run(promptE);

for (const dimension of ["Category", "Region", "CustomerSegment", "SalesChannel"]) {
  const revenueComparison = findComparison(resultE.result.comparisons, dimension, "Revenue");
  const profitComparison = findComparison(resultE.result.comparisons, dimension, "Profit");
  assert.ok(revenueComparison, `${dimension} must have a Revenue comparison`);
  assert.ok(profitComparison, `${dimension} must have a Profit comparison`);
  assert.ok(
    resultE.evidence.some((line) => line.startsWith(`${dimension} `) && line.includes("Profit Margin")),
    `${dimension}'s weighted margin must survive into formatted evidence (this is what a too-small evidence cap drops for every dimension after the first)`
  );
}

assert.ok(resultE.result.crossComparisons.length >= 3, "at least 3 consecutive cross-dimension pairs for 4 named dimensions");
const crossDimensionPairs = resultE.result.crossComparisons.map((cross) => `${cross.dimensionA}/${cross.dimensionB}`);
assert.ok(crossDimensionPairs.includes("Category/Region"));
assert.ok(crossDimensionPairs.includes("Region/CustomerSegment"));
assert.ok(crossDimensionPairs.includes("CustomerSegment/SalesChannel"), "the third consecutive pair must not be dropped by a too-small cross-comparison cap");

assert.equal(inferSpreadsheetAction(promptE, salesDataset, salesDataProfile), null, "a profitability driver investigation must never be routed to a spreadsheet edit action");

// --- FAILURE F: ORD1035 (genuine commercial loss) and ORD1037 (data-integrity issue) must be classified differently ---

const promptF =
  "Act as a senior financial analyst and conduct a complete transaction-level risk audit. Identify the five most concerning orders using discount percentage, quantity, revenue, cost, profit, and order status. Investigate negative-profit transactions, unusually high discounts, negative quantities, returned and cancelled orders, and suspicious financial relationships. Then identify which products, regions, and customer segments contribute most to financial losses. Quantify the impact and recommend five prioritized corrective actions. Clearly distinguish genuine financial losses from potential data-quality issues.";

const resultF = run(promptF);

assert.ok(resultF.result.riskFindings.length > 0 && resultF.result.riskFindings.length <= 5, "at most 5 risk findings");

const ord1035 = resultF.result.riskFindings.find((finding) => finding.orderId === "ORD1035");
const ord1037 = resultF.result.riskFindings.find((finding) => finding.orderId === "ORD1037");

assert.ok(ord1035, "ORD1035 (95% discount, -10000.05 profit) must be identified");
assert.ok(ord1037, "ORD1037 (negative quantity, -2898 profit) must be identified");
assert.equal(ord1035!.classification, "confirmed_loss", "ORD1035 has no data-integrity red flag — it is a genuine commercial loss");
assert.equal(ord1037!.classification, "potential_data_issue", "ORD1037's negative quantity is a data-integrity red flag, so it must not be labeled a confirmed loss like ORD1035");
assert.notEqual(ord1035!.classification, ord1037!.classification, "the two must be classified differently, per the spec");

almostEqual(ord1035!.financialImpact, -10000.05, "ORD1035 financial impact");
almostEqual(ord1037!.financialImpact, -2898, "ORD1037 financial impact");

for (const dimension of ["Product", "Region", "CustomerSegment"]) {
  const concentration = resultF.result.lossConcentration.find((item) => item.dimension === dimension);
  assert.ok(concentration, `loss concentration by ${dimension} must be computed`);
}

console.log("deepReliabilityOverhaul tests passed");
