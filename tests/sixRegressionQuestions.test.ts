// Regression tests for the six mandatory test questions against the real 50-order dataset.
// Each assertion is checked against values independently computed from the fixture itself (see
// the reference table in the task), not invented, and against the actual deterministic planner +
// engine — the same code path the live product uses when the LLM planner is unavailable.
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

// --- TEST 1: Executive summary must not create an Excel column, and must compute real totals ---

const test1Prompt =
  "Give me an executive summary of this dataset. Calculate total revenue, total profit, total cost, overall profit margin, total orders, and total quantity sold. Identify the top-performing product and region by revenue, and highlight any important observations.";

assert.equal(inferSpreadsheetAction(test1Prompt, salesDataset, salesDataProfile), null, "an executive-summary question must never be routed to a spreadsheet edit action");

const test1Plan = createHeuristicAnalysisPlan(test1Prompt, salesDataProfile, null, salesDataset);
const test1Result = executeAnalysisPlan(test1Plan, salesDataset, salesFieldTypes);

almostEqual(test1Result.metrics.find((m) => m.id === "sum_Revenue")?.value ?? NaN, 581114.12, "total revenue");
almostEqual(test1Result.metrics.find((m) => m.id === "sum_Profit")?.value ?? NaN, 219354.12, "total profit");
almostEqual(test1Result.metrics.find((m) => m.id === "sum_Cost")?.value ?? NaN, 361760, "total cost");
almostEqual(test1Result.metrics.find((m) => m.id === "sum_Quantity")?.value ?? NaN, 232, "total quantity");
assert.equal(test1Result.rowCount, 50, "total orders (row count)");

const test1ByProduct = findComparison(test1Result.comparisons, "Product", "Revenue");
assert.equal(test1ByProduct?.items[0].group, "27-inch Monitor", "top product by revenue");
almostEqual(test1ByProduct?.items[0].metrics.Revenue ?? NaN, 74555.34, "top product revenue");

const test1ByRegion = findComparison(test1Result.comparisons, "Region", "Revenue");
assert.equal(test1ByRegion?.items[0].group, "Central", "top region by revenue");
almostEqual(test1ByRegion?.items[0].metrics.Revenue ?? NaN, 133375.54, "top region revenue");

// --- TEST 2: Top 5 products by PROFIT (not margin), with revenue/profit/quantity/margin/contribution ---

const test2Prompt =
  "Show the top five products by total profit. Include total revenue, total profit, quantity sold, weighted profit margin, and contribution to overall profit. Also identify the product with the highest revenue and explain whether it is also the most profitable.";

assert.equal(inferSpreadsheetAction(test2Prompt, salesDataset, salesDataProfile), null);

const test2Plan = createHeuristicAnalysisPlan(test2Prompt, salesDataProfile, null, salesDataset);
const test2Result = executeAnalysisPlan(test2Plan, salesDataset, salesFieldTypes);

const test2ByProfit = findComparison(test2Result.comparisons, "Product", "Profit");
assert.ok(test2ByProfit, "a Product x Profit comparison must exist");
assert.equal(test2ByProfit!.items[0].group, "Standing Desk", "ranked by absolute profit, not margin — Standing Desk leads profit despite not leading revenue");
almostEqual(test2ByProfit!.items[0].metrics.Profit, 18997.2, "Standing Desk total profit");
almostEqual(test2ByProfit!.items[0].contributionPercent ?? NaN, 18997.2 / 219354.12, "profit contribution denominator is overall profit");

const test2ByRevenue = findComparison(test2Result.comparisons, "Product", "Revenue");
assert.equal(test2ByRevenue?.items[0].group, "27-inch Monitor", "highest-revenue product is independently identified");
assert.notEqual(test2ByRevenue?.items[0].group, test2ByProfit!.items[0].group, "highest revenue and highest profit are different products — must not be conflated");

const test2Margin = test2Result.comparisons.find((c) => c.items[0] && "Profit Margin" in c.items[0].metrics);
assert.ok(test2Margin, "weighted profit margin by product must be calculated");

// --- TEST 3: Region AND CustomerSegment independently, with revenue/profit/margin/AOV/order count ---

const test3Prompt =
  "Compare business performance across all regions and customer segments. Identify which region and customer segment generate the highest revenue, highest absolute profit, and highest weighted profit margin. Also compare their order volumes and average order values. Explain any differences between revenue leadership and profitability leadership.";

const test3Plan = createHeuristicAnalysisPlan(test3Prompt, salesDataProfile, null, salesDataset);
const test3Result = executeAnalysisPlan(test3Plan, salesDataset, salesFieldTypes);

const test3Region = findComparison(test3Result.comparisons, "Region", "Revenue");
const test3Segment = findComparison(test3Result.comparisons, "CustomerSegment", "Revenue");
assert.ok(test3Region, "Region must be analyzed");
assert.ok(test3Segment, "CustomerSegment must be independently resolved and analyzed — not silently dropped");

almostEqual(test3Region!.items[0].metrics.Revenue, 133375.54, "Central leads region revenue");
assert.equal(test3Region!.items[0].group, "Central");
assert.ok("Order Count" in test3Region!.items[0].metrics, "order volume is included generically");
assert.ok("Average Order Value" in test3Region!.items[0].metrics, "average order value is included generically");

const regionMargin = test3Result.comparisons.find((c) => c.dimension === "Region" && c.items[0] && "Profit Margin" in c.items[0].metrics);
const centralMargin = regionMargin?.items.find((item) => item.group === "Central")?.metrics["Profit Margin"];
almostEqual(centralMargin ?? NaN, 0.4099, "Central weighted margin matches the reference 40.99%");
const eastMargin = regionMargin?.items.find((item) => item.group === "East")?.metrics["Profit Margin"];
almostEqual(eastMargin ?? NaN, 0.418, "East weighted margin matches the reference 41.80%, confirming East (not Central) leads on margin despite Central leading revenue");

// --- TEST 4: Monthly trend + discount bands + discount-vs-margin correlation ---

const test4Prompt =
  "Analyze monthly revenue and profit performance across the available dates. Calculate month-over-month growth for both metrics. Also compare profitability across discount levels and determine whether higher discounts are associated with lower profit margins. Identify unusual high-discount transactions and explain the limitations of the analysis.";

const test4Plan = createHeuristicAnalysisPlan(test4Prompt, salesDataProfile, null, salesDataset);
const test4Result = executeAnalysisPlan(test4Plan, salesDataset, salesFieldTypes);

assert.ok(test4Result.trends.length >= 1, "monthly revenue trend must be computed");
const revenueTrend = test4Result.trends.find((t) => t.field === "Revenue");
assert.equal(revenueTrend?.points.length, 5, "five months, Jan-May 2026");
almostEqual(revenueTrend?.points[0].value ?? NaN, 90844.42, "January revenue");

assert.ok(test4Result.discountBands.length > 0, "discount bands must be computed");
const extremeBand = test4Result.discountBands.find((b) => b.band === ">30%");
assert.equal(extremeBand?.orderCount, 1, "exactly one order (ORD1035) falls in the >30% discount band");
almostEqual(extremeBand?.totalProfit ?? NaN, -10000.05, ">30% band profit is the ORD1035 loss");

const discountMarginCorrelation = test4Result.correlations.find((c) => c.y === "order-level profit margin");
assert.ok(discountMarginCorrelation, "discount-vs-order-level-margin correlation must be computed, not just raw-field pairs");
assert.equal(discountMarginCorrelation!.direction, "negative", "higher discounts are associated with lower margins in this fixture");
assert.equal(discountMarginCorrelation!.observations, 50);

assert.ok(test4Result.qualityIssues.some((issue) => issue.type === "extreme_discount" && /ORD1035/.test(issue.message)), "the actual high-discount transaction is identified by OrderID, not hardcoded");

// --- TEST 5: Multi-dimensional profitability investigation (Category/Region/CustomerSegment/SalesChannel + cross combos) ---

const test5Prompt =
  "Conduct a profitability driver investigation. Determine which combinations of product category, region, customer segment, and sales channel generate the strongest and weakest financial performance. Calculate revenue, profit, cost, weighted margin, order count, and profit contribution for each relevant grouping. Investigate whether discounts, quantity, or cost patterns are associated with profitability differences. Identify the three most important profitability opportunities and support each with quantitative evidence.";

assert.equal(inferSpreadsheetAction(test5Prompt, salesDataset, salesDataProfile), null, "a profitability investigation question must never be routed to a spreadsheet edit action");

const test5Plan = createHeuristicAnalysisPlan(test5Prompt, salesDataProfile, null, salesDataset);
const test5Dimensions = new Set(test5Plan.operations.filter((op) => op.type === "compare" || op.type === "calculate_metric").flatMap((op) => op.dimensions));
assert.ok(test5Dimensions.has("Category"), "'product category' resolves to the Category column, not a literal Product dimension");
assert.ok(test5Dimensions.has("Region") && test5Dimensions.has("CustomerSegment") && test5Dimensions.has("SalesChannel"), "all four named dimensions are analyzed independently");

const crossOps = test5Plan.operations.filter((op) => op.type === "compare_cross");
assert.ok(crossOps.length >= 2, "at least two cross-dimension combinations are computed, not a single breakdown");
assert.ok(test5Plan.operations.some((op) => op.type === "correlate"), "discount/quantity/cost association with profitability is investigated via correlation");

const test5Result = executeAnalysisPlan(test5Plan, salesDataset, salesFieldTypes);
const test5CategoryMargin = test5Result.comparisons.find((c) => c.dimension === "Category" && c.items[0] && "Profit Margin" in c.items[0].metrics);
assert.ok(test5CategoryMargin, "weighted margin by category is calculated");
assert.ok(test5Result.crossComparisons.length >= 2, "cross-dimension results are actually computed, not just planned");

// --- TEST 6: Transaction-level financial risk investigation ---

const test6Prompt =
  "Act as a senior business intelligence analyst and conduct a complete financial risk investigation. Identify the five most concerning transactions using discount percentage, quantity, revenue, cost, profit, and order status. Investigate negative-profit orders, unusually high discounts, negative quantities, suspicious financial relationships, and returned or cancelled orders. Then determine which products, regions, and customer segments account for the greatest concentration of financial losses. Quantify the impact, distinguish genuine losses from potential data-quality issues, and recommend five prioritized corrective actions. Every finding must include supporting transaction-level or aggregated evidence. Do not make causal claims without sufficient evidence.";

assert.equal(inferSpreadsheetAction(test6Prompt, salesDataset, salesDataProfile), null);

const test6Plan = createHeuristicAnalysisPlan(test6Prompt, salesDataProfile, null, salesDataset);
assert.ok(test6Plan.operations.some((op) => op.type === "risk_investigation"), "risk investigation operation must be planned");
assert.ok(test6Plan.operations.some((op) => op.type === "loss_concentration"), "loss concentration must be planned");

const test6Result = executeAnalysisPlan(test6Plan, salesDataset, salesFieldTypes);

// ORD1035 and ORD1037 must be discoverable through GENERAL detection rules — never hardcoded IDs.
const riskOrderIds = test6Result.riskFindings.map((finding) => finding.orderId);
assert.ok(riskOrderIds.includes("ORD1035"), "ORD1035 (95% discount, -10000.05 loss) is found generically");
assert.ok(riskOrderIds.includes("ORD1037"), "ORD1037 (negative quantity, negative revenue) is found generically");
assert.ok(test6Result.riskFindings.length <= 5, "returns at most five; fewer than five is acceptable when fewer genuinely qualify");
assert.ok(test6Result.riskFindings.every((finding) => finding.classification === "confirmed_loss" || finding.classification === "potential_data_issue" || finding.classification === "business_exception"));

const ord1035 = test6Result.riskFindings.find((f) => f.orderId === "ORD1035");
assert.match(ord1035!.evidence, /discount/i, "ORD1035's extreme discount is cited alongside its loss, not replaced by it");

const productLossConcentration = test6Result.lossConcentration.find((c) => c.dimension === "Product");
assert.ok(productLossConcentration, "loss concentration by Product is computed");
const monitorLoss = productLossConcentration!.items.find((item) => item.group === "27-inch Monitor");
almostEqual(monitorLoss?.totalNegativeProfit ?? NaN, -10000.05, "27-inch Monitor's negative-profit exposure matches ORD1035's loss exactly");

const test6Evidence = createFormattedEvidence(test6Result);
assert.ok(test6Evidence.some((line) => line.includes("ORD1035")), "risk findings are surfaced as traceable evidence with OrderIDs, not just summary statistics");

console.log("sixRegressionQuestions tests passed");
