// Comprehensive analytical engine regression tests (8 suites A-H) covering the full
// "Vizora AI — Comprehensive Analytical Engine Reliability Overhaul" specification.
// Every assertion is derived from the verified ground-truth tables in the spec and
// independently checked against the real 50-order fixture — not hardcoded into production.
import assert from "node:assert/strict";
import { createHeuristicAnalysisPlan } from "../server/ai/analysisHeuristics";
import { createFormattedEvidence } from "../server/ai/analystService";
import { executeAnalysisPlan } from "../src/shared/analysis/analysisEngine";
import { inferSpreadsheetAction } from "../src/taskpane/utils/spreadsheetActionHeuristics";
import { salesDataProfile, salesDataset, salesFieldTypes } from "./fixtures/salesDataset50";

function almostEqual(actual: number, expected: number, message: string, tolerance = 0.02) {
  assert.ok(Math.abs(actual - expected) < tolerance, `${message}: expected ${expected}, received ${actual}`);
}

function findComparison(comparisons: ReturnType<typeof executeAnalysisPlan>["comparisons"], dimension: string, metric: string) {
  return comparisons.find((c) => c.dimension === dimension && c.items[0] && metric in c.items[0].metrics);
}

function run(prompt: string) {
  const plan = createHeuristicAnalysisPlan(prompt, salesDataProfile, null, salesDataset);
  const result = executeAnalysisPlan(plan, salesDataset, salesFieldTypes);
  return { plan, result, evidence: createFormattedEvidence(result) };
}

// ============================================================================
// SUITE A — Overall performance
// ============================================================================

const suiteA = run("Give me an overview of the business performance. Calculate total revenue, total profit, total cost, total quantity sold, number of orders, and overall weighted profit margin. Also identify the top five products by revenue and their respective revenue contributions.");

almostEqual(suiteA.result.metrics.find((m) => m.id === "sum_Revenue")!.value, 581114.12, "A: total revenue");
almostEqual(suiteA.result.metrics.find((m) => m.id === "sum_Profit")!.value, 219354.12, "A: total profit");
almostEqual(suiteA.result.metrics.find((m) => m.id === "sum_Cost")!.value, 361760, "A: total cost");
almostEqual(suiteA.result.metrics.find((m) => m.id === "sum_Quantity")!.value, 232, "A: total quantity");
assert.equal(suiteA.result.overallOrderCount, 50, "A: distinct orders = 50");
assert.ok(suiteA.evidence.some((l) => /Total Orders.*: 50\./.test(l)), "A: order count in evidence");

const overallMarginEvidence = suiteA.evidence.find((l) => l.includes("Profit Margin, computed exactly"));
assert.ok(overallMarginEvidence?.includes("37.7%"), "A: overall weighted margin ~37.75%");

const topRevenueProducts = findComparison(suiteA.result.comparisons, "Product", "Revenue");
assert.ok(topRevenueProducts, "A: Product revenue comparison exists");
assert.deepEqual(
  topRevenueProducts!.items.slice(0, 5).map((i) => i.group),
  ["27-inch Monitor", "Standing Desk", "Ergonomic Chair", "Portable SSD 1TB", "Noise-Cancelling Headphones"],
  "A: top 5 products by revenue, correct order"
);
almostEqual(topRevenueProducts!.items[0].metrics.Revenue, 74555.34, "A: 27-inch Monitor revenue");
assert.ok(topRevenueProducts!.items[0].contributionPercent !== undefined, "A: revenue contributions computed");

const categoryByRevenue = findComparison(suiteA.result.comparisons, "Category", "Revenue") ?? findComparison(suiteA.result.comparisons, "Product", "Revenue");
assert.ok(categoryByRevenue, "A: category or product revenue ranking exists");

assert.equal(inferSpreadsheetAction(suiteA.plan.objective.includes("Answer:") ? "Give me an overview of the business performance." : "", salesDataset, salesDataProfile), null, "A: no spreadsheet action");

// ============================================================================
// SUITE B — Product and category profitability
// ============================================================================

const suiteB = run("Compare all product categories based on total revenue, total profit, total cost, quantity sold, order count, and weighted profit margin. Identify the highest and lowest performing categories. Show the top five and bottom five products by total profit. Identify products with high revenue but comparatively low profit margins.");

const catRevB = findComparison(suiteB.result.comparisons, "Category", "Revenue");
const catProfB = findComparison(suiteB.result.comparisons, "Category", "Profit");
const catCostB = findComparison(suiteB.result.comparisons, "Category", "Cost");
assert.ok(catRevB && catProfB && catCostB, "B: category has revenue, profit, and cost comparisons");

almostEqual(catRevB!.items.find((i) => i.group === "Electronics")!.metrics.Revenue, 250247.28, "B: Electronics revenue");
almostEqual(catProfB!.items.find((i) => i.group === "Electronics")!.metrics.Profit, 76507.28, "B: Electronics profit");
almostEqual(catCostB!.items.find((i) => i.group === "Electronics")!.metrics.Cost, 173740, "B: Electronics cost");
almostEqual(catRevB!.items.find((i) => i.group === "Home & Lifestyle")!.metrics.Revenue, 127391.42, "B: H&L revenue");

for (const item of catRevB!.items) {
  assert.ok(item.metrics["Order Count"] !== undefined, `B: ${item.group} has order count`);
}

const catMarginB = suiteB.result.comparisons.find((c) => c.dimension === "Category" && c.items[0] && "Profit Margin" in c.items[0].metrics);
assert.ok(catMarginB, "B: category margin comparison");

const topProductsProfit = findComparison(suiteB.result.comparisons, "Product", "Profit");
assert.ok(topProductsProfit, "B: product-level profit ranking must exist");
assert.deepEqual(
  topProductsProfit!.items.map((i) => i.group),
  ["Standing Desk", "Noise-Cancelling Headphones", "Ergonomic Chair", "Portable SSD 1TB", "Air Purifier"],
  "B: top 5 products by profit"
);
almostEqual(topProductsProfit!.items[0].metrics.Profit, 18997.2, "B: Standing Desk profit");
almostEqual(topProductsProfit!.items[4].metrics.Profit, 12177.16, "B: Air Purifier profit");

const bottomProducts = suiteB.result.comparisons.find((c) => c.dimension === "Product" && c.items[0] && "Profit" in c.items[0].metrics && c.items[0].rank === 1 && c.items[0].metrics.Profit < c.items[c.items.length - 1].metrics.Profit);
assert.ok(bottomProducts, "B: bottom-5 products by profit ranking (ascending sort)");

assert.equal(inferSpreadsheetAction("Show the top five and bottom five products by total profit.", salesDataset, salesDataProfile), null, "B: no spreadsheet action");

// ============================================================================
// SUITE C — Region and customer segment
// ============================================================================

const suiteC = run("Compare all five regions and four customer segments based on revenue, profit, cost, order count, average order value, weighted profit margin, revenue contribution and profit contribution. Analyze Region by CustomerSegment combinations to identify the strongest and weakest combinations.");

const regionTable: Record<string, { revenue: number; profit: number; cost: number; margin: number }> = {
  Central: { revenue: 133375.54, profit: 54675.54, cost: 78700, margin: 0.4099 },
  South: { revenue: 131166.6, profit: 48106.6, cost: 83060, margin: 0.3668 },
  North: { revenue: 115723.25, profit: 33853.25, cost: 81870, margin: 0.2925 },
  East: { revenue: 101640.26, profit: 42490.26, cost: 59150, margin: 0.418 },
  West: { revenue: 99208.47, profit: 40228.47, cost: 58980, margin: 0.4055 }
};

const regionRevC = findComparison(suiteC.result.comparisons, "Region", "Revenue");
const regionProfC = findComparison(suiteC.result.comparisons, "Region", "Profit");
const regionCostC = findComparison(suiteC.result.comparisons, "Region", "Cost");
assert.ok(regionRevC && regionProfC && regionCostC, "C: region has revenue, profit, cost");
assert.equal(regionRevC!.items.length, 5, "C: all 5 regions");

for (const [region, expected] of Object.entries(regionTable)) {
  const item = regionRevC!.items.find((i) => i.group === region);
  assert.ok(item, `C: ${region} in revenue comparison`);
  almostEqual(item!.metrics.Revenue, expected.revenue, `C: ${region} revenue`);
  assert.ok(item!.metrics["Order Count"] !== undefined, `C: ${region} order count`);
  assert.ok(item!.metrics["Average Order Value"] !== undefined, `C: ${region} AOV`);
  assert.ok(item!.contributionPercent !== undefined, `C: ${region} contribution`);
}

const segRevC = findComparison(suiteC.result.comparisons, "CustomerSegment", "Revenue");
const segProfC = findComparison(suiteC.result.comparisons, "CustomerSegment", "Profit");
assert.ok(segRevC && segProfC, "C: CustomerSegment independently analyzed");
assert.equal(segRevC!.items.length, 4, "C: all 4 customer segments");

const crossRC = suiteC.result.crossComparisons.find((c) => c.dimensionA === "Region" && c.dimensionB === "CustomerSegment");
assert.ok(crossRC, "C: Region × CustomerSegment cross-comparison");
assert.ok(crossRC!.items.length > 0, "C: cross-comparison has items");

assert.ok(suiteC.evidence.some((l) => l.startsWith("CustomerSegment ") && l.includes("Revenue")), "C: segment evidence in output");
assert.ok(suiteC.evidence.some((l) => l.startsWith("Region ") && l.includes("Profit Margin")), "C: region margin in evidence");

// ============================================================================
// SUITE D — Monthly and discount analysis
// ============================================================================

const suiteD = run("Analyze monthly revenue and profit from January to May 2026. Calculate month-over-month revenue growth and profit growth separately. Then group orders into discount bands and compare their order count, total revenue, total profit, and weighted profit margin. Identify unusual high-discount transactions and explain correlation versus causation.");

const revTrendD = suiteD.result.trends.find((t) => t.field === "Revenue");
const profTrendD = suiteD.result.trends.find((t) => t.field === "Profit");
assert.ok(revTrendD && profTrendD, "D: separate Revenue and Profit trends");
assert.equal(revTrendD!.points.length, 5, "D: 5 monthly revenue points");
assert.equal(profTrendD!.points.length, 5, "D: 5 monthly profit points");

const monthlyExpected: { revenue: number; profit: number }[] = [
  { revenue: 90844.42, profit: 34034.42 },
  { revenue: 103996.61, profit: 40076.61 },
  { revenue: 144754.26, profit: 53784.26 },
  { revenue: 117414.58, profit: 35774.58 },
  { revenue: 124104.25, profit: 55684.25 }
];

for (let i = 0; i < 5; i++) {
  almostEqual(revTrendD!.points[i].value, monthlyExpected[i].revenue, `D: month ${i + 1} revenue`, 1);
  almostEqual(profTrendD!.points[i].value, monthlyExpected[i].profit, `D: month ${i + 1} profit`, 1);
}

const revGrowthD = revTrendD!.points.slice(1).map((p, i) => (p.value - revTrendD!.points[i].value) / revTrendD!.points[i].value);
const profGrowthD = profTrendD!.points.slice(1).map((p, i) => (p.value - profTrendD!.points[i].value) / profTrendD!.points[i].value);

almostEqual(revGrowthD[0], 0.1448, "D: Feb revenue growth 14.48%");
almostEqual(profGrowthD[0], 0.1775, "D: Feb profit growth 17.75%");
almostEqual(revGrowthD[1], 0.3919, "D: Mar revenue growth");
almostEqual(profGrowthD[1], 0.342, "D: Mar profit growth");
almostEqual(revGrowthD[2], -0.1889, "D: Apr revenue growth");
almostEqual(revGrowthD[3], 0.057, "D: May revenue growth");
almostEqual(profGrowthD[3], 0.5565, "D: May profit growth");

const revLine = suiteD.evidence.find((l) => l.startsWith("Revenue by period"));
const profLine = suiteD.evidence.find((l) => l.startsWith("Profit by period"));
assert.ok(revLine?.includes("14.5%"), "D: Revenue evidence has correct Feb growth");
assert.ok(profLine?.includes("17.8%"), "D: Profit evidence has correct Feb growth");
assert.notEqual(revLine, profLine, "D: Revenue and Profit on separate lines");

assert.equal(suiteD.result.discountBands.length, 4, "D: 4 discount bands");

const band0_10 = suiteD.result.discountBands.find((b) => b.band === "0-10%");
const band10_20 = suiteD.result.discountBands.find((b) => b.band === ">10-20%");
const band20_30 = suiteD.result.discountBands.find((b) => b.band === ">20-30%");
const band30 = suiteD.result.discountBands.find((b) => b.band === ">30%");

assert.equal(band0_10!.orderCount, 40, "D: 0-10% band 40 orders");
almostEqual(band0_10!.totalRevenue, 441034.89, "D: 0-10% revenue", 1);
almostEqual(band0_10!.totalProfit, 181984.89, "D: 0-10% profit", 1);
assert.equal(band10_20!.orderCount, 9, "D: >10-20% band 9 orders");
almostEqual(band10_20!.totalRevenue, 139279.28, "D: >10-20% revenue", 1);
almostEqual(band10_20!.totalProfit, 47369.28, "D: >10-20% profit", 1);
assert.equal(band20_30!.orderCount, 0, "D: >20-30% band empty");
assert.equal(band20_30!.averageDiscount, null, "D: empty band avg discount is null");
assert.equal(band20_30!.weightedMargin, null, "D: empty band margin is null");
assert.equal(band30!.orderCount, 1, "D: >30% band 1 order (ORD1035)");
almostEqual(band30!.totalProfit, -10000.05, "D: >30% profit");

assert.ok(suiteD.result.correlations.length > 0, "D: correlations computed");

// ============================================================================
// SUITE E — Multidimensional profitability
// ============================================================================

const suiteE = run("Conduct a comprehensive profitability investigation across Product, Category, Region, CustomerSegment, SalesChannel, and MarketingSource. For every dimension calculate revenue, profit, cost, quantity, order count, weighted profit margin, revenue contribution and profit contribution. Analyze these cross-dimensional combinations: Category by Region, Category by SalesChannel, Region by CustomerSegment, CustomerSegment by SalesChannel. Identify the top and bottom combinations. Provide three prioritized evidence-backed recommendations.");

for (const dim of ["Product", "Category", "Region", "CustomerSegment", "SalesChannel", "MarketingSource"]) {
  const revComp = findComparison(suiteE.result.comparisons, dim, "Revenue");
  const profComp = findComparison(suiteE.result.comparisons, dim, "Profit");
  assert.ok(revComp, `E: ${dim} Revenue comparison`);
  assert.ok(profComp, `E: ${dim} Profit comparison`);
  assert.ok(revComp!.items[0].metrics["Order Count"] !== undefined, `E: ${dim} has order count`);
  assert.ok(suiteE.evidence.some((l) => l.startsWith(`${dim} `) && l.includes("Revenue")), `E: ${dim} in evidence`);
}

const marginDims = suiteE.result.comparisons.filter((c) => c.items[0] && "Profit Margin" in c.items[0].metrics);
assert.ok(marginDims.length >= 6, "E: margin computed for all 6 dimensions");

const crossPairs = suiteE.result.crossComparisons.map((c) => `${c.dimensionA}/${c.dimensionB}`);
assert.ok(crossPairs.includes("Category/Region"), "E: Category×Region cross");
assert.ok(crossPairs.includes("Category/SalesChannel"), "E: Category×SalesChannel cross");
assert.ok(crossPairs.includes("Region/CustomerSegment"), "E: Region×CustomerSegment cross");
assert.ok(crossPairs.includes("CustomerSegment/SalesChannel"), "E: CustomerSegment×SalesChannel cross");

assert.equal(inferSpreadsheetAction("Conduct a comprehensive profitability investigation across Product, Category, Region.", salesDataset, salesDataProfile), null, "E: no spreadsheet action");

// ============================================================================
// SUITE F — Financial risk and data-quality audit
// ============================================================================

const suiteF = run("Act as a senior financial analyst and conduct a complete transaction-level risk audit. Identify the five most concerning orders using discount percentage, quantity, revenue, cost, profit, and order status. Investigate negative-profit transactions, unusually high discounts, negative quantities, returned and cancelled orders, and suspicious financial relationships. Then identify which products, regions, and customer segments contribute most to financial losses. Quantify the impact and recommend five prioritized corrective actions. Clearly distinguish genuine financial losses from potential data-quality issues.");

assert.ok(suiteF.result.riskFindings.length > 0 && suiteF.result.riskFindings.length <= 5, "F: 1-5 risk findings");

const ord1035 = suiteF.result.riskFindings.find((f) => f.orderId === "ORD1035");
const ord1037 = suiteF.result.riskFindings.find((f) => f.orderId === "ORD1037");
assert.ok(ord1035, "F: ORD1035 identified");
assert.ok(ord1037, "F: ORD1037 identified");
assert.equal(ord1035!.classification, "confirmed_loss", "F: ORD1035 is confirmed loss");
assert.equal(ord1037!.classification, "potential_data_issue", "F: ORD1037 is data issue");
assert.notEqual(ord1035!.classification, ord1037!.classification, "F: different classifications");
almostEqual(ord1035!.financialImpact, -10000.05, "F: ORD1035 impact");
almostEqual(ord1037!.financialImpact, -2898, "F: ORD1037 impact");
almostEqual(Math.abs(ord1035!.financialImpact) + Math.abs(ord1037!.financialImpact), 12898.05, "F: combined negative profit");

for (const dim of ["Product", "Region", "CustomerSegment"]) {
  assert.ok(suiteF.result.lossConcentration.find((l) => l.dimension === dim), `F: loss concentration by ${dim}`);
}

assert.ok(suiteF.result.qualityIssues.length > 0, "F: data quality issues reported");

const returnedInQuality = suiteF.result.qualityIssues.find((q) => q.type === "status_note" || q.message.toLowerCase().includes("return"));
assert.ok(returnedInQuality, "F: returned orders noted in quality issues");

assert.ok(suiteF.evidence.some((l) => l.includes("ORD1035")), "F: ORD1035 in evidence");
assert.ok(suiteF.evidence.some((l) => l.includes("ORD1037")), "F: ORD1037 in evidence");
assert.ok(suiteF.evidence.some((l) => l.includes("confirmed loss")), "F: confirmed loss label in evidence");
assert.ok(suiteF.evidence.some((l) => l.includes("potential data issue")), "F: data issue label in evidence");

assert.equal(inferSpreadsheetAction("Conduct a complete transaction-level risk audit. Identify the five most concerning orders.", salesDataset, salesDataProfile), null, "F: no spreadsheet action triggered");

// ============================================================================
// SUITE G — Intent routing
// ============================================================================

assert.equal(
  inferSpreadsheetAction("Analyze all returned orders and explain their financial impact.", salesDataset, salesDataProfile),
  null,
  "G: analytical question about returns must NOT filter"
);

const filterAction = inferSpreadsheetAction("Filter the spreadsheet to show only returned orders.", salesDataset, salesDataProfile);
assert.ok(filterAction !== null, "G: explicit filter request triggers spreadsheet action");

assert.equal(
  inferSpreadsheetAction("Compare profit by region.", salesDataset, salesDataProfile),
  null,
  "G: comparison must not modify workbook"
);

const sortAction = inferSpreadsheetAction("Sort products by revenue in descending order.", salesDataset, salesDataProfile);
assert.ok(sortAction !== null && sortAction.type === "sort", "G: explicit sort triggers sort action");

assert.equal(
  inferSpreadsheetAction("What is the overall profit margin?", salesDataset, salesDataProfile),
  null,
  "G: asking for a metric calculation must not modify workbook"
);

assert.equal(
  inferSpreadsheetAction("Conduct a profitability driver investigation.", salesDataset, salesDataProfile),
  null,
  "G: driver analysis must not modify workbook"
);

assert.equal(
  inferSpreadsheetAction("Show the top five products by revenue and explain which is most profitable.", salesDataset, salesDataProfile),
  null,
  "G: top-N ranking is analytical, not a sort"
);

const addColAction = inferSpreadsheetAction("Add a profit margin column to this sheet.", salesDataset, salesDataProfile);
assert.ok(addColAction !== null && addColAction.type === "add_calculated_column", "G: explicit column addition triggers edit");

// ============================================================================
// SUITE H — Response completeness
// ============================================================================

const suiteH_1 = run("Compare all five regions by revenue, profit, cost, order count, AOV, and weighted margin.");
const regionH = findComparison(suiteH_1.result.comparisons, "Region", "Revenue");
assert.ok(regionH, "H: region comparison exists");
assert.equal(regionH!.items.length, 5, "H: all 5 regions present");
for (const item of regionH!.items) {
  assert.ok(item.metrics.Revenue !== undefined, `H: ${item.group} has revenue`);
  assert.ok(item.metrics["Order Count"] !== undefined, `H: ${item.group} has order count`);
  assert.ok(item.metrics["Average Order Value"] !== undefined, `H: ${item.group} has AOV`);
}
const marginH = suiteH_1.result.comparisons.find((c) => c.dimension === "Region" && c.items[0] && "Profit Margin" in c.items[0].metrics);
assert.ok(marginH, "H: margin computed for regions");

const suiteH_2 = run("Show revenue trend by month.");
assert.ok(suiteH_2.result.trends.length > 0, "H: trend produced");
assert.ok(suiteH_2.result.trends[0].field === "Revenue", "H: trend is on Revenue");

const suiteH_3 = run("Compare products by quantity and cost.");
const prodQuantH = findComparison(suiteH_3.result.comparisons, "Product", "Quantity");
const prodCostH = findComparison(suiteH_3.result.comparisons, "Product", "Cost");
assert.ok(prodQuantH, "H: product quantity comparison");
assert.ok(prodCostH, "H: product cost comparison");

const suiteH_metrics = suiteH_1.result.metrics.filter((m) => m.id.startsWith("sum_"));
assert.ok(suiteH_metrics.length >= 4, "H: at least 4 aggregate metrics computed");

console.log("comprehensiveOverhaul tests passed (8 suites, A through H)");
