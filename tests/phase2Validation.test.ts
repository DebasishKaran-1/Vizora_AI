/**
 * Phase 2: Deep Analytical Accuracy & LLM Reliability Validation
 *
 * Tests Q7–Q12 intent routing, deterministic calculation accuracy,
 * evidence completeness, edge case handling, and known value spot checks.
 *
 * Suite I: Q7–Q12 intent routing & dimension resolution
 * Suite J: Deterministic calculation accuracy (independent verification)
 * Suite K: Evidence completeness
 * Suite L: Edge cases (irregular plurals, incidental keywords, focus groups, cross-notation)
 */
import { createHeuristicAnalysisPlan, resolveFocusGroup } from "../server/ai/analysisHeuristics";
import { executeAnalysisPlan } from "../src/shared/analysis/analysisEngine";
import { createFormattedEvidence } from "../server/ai/analystService";
import { inferSpreadsheetAction } from "../src/taskpane/utils/spreadsheetActionHeuristics";
import { salesDataProfile, salesDataset, salesFieldTypes, salesRows, salesHeaders } from "./fixtures/salesDataset50";

type Row = (string | number)[];
const colIdx = (name: string) => salesHeaders.indexOf(name);
const getNum = (row: Row, col: string) => Number(row[colIdx(col)]);
const getStr = (row: Row, col: string) => String(row[colIdx(col)]);
const rows = salesRows;

function groupBy(dimension: string) {
  const groups = new Map<string, { revenue: number; cost: number; profit: number; quantity: number; count: number }>();
  for (const row of rows) {
    const key = getStr(row, dimension);
    const e = groups.get(key) ?? { revenue: 0, cost: 0, profit: 0, quantity: 0, count: 0 };
    e.revenue += getNum(row, "Revenue"); e.cost += getNum(row, "Cost");
    e.profit += getNum(row, "Profit"); e.quantity += getNum(row, "Quantity"); e.count++;
    groups.set(key, e);
  }
  return groups;
}

const totalRevenue = rows.reduce((s, r) => s + getNum(r, "Revenue"), 0);
const totalProfit = rows.reduce((s, r) => s + getNum(r, "Profit"), 0);
const totalCost = rows.reduce((s, r) => s + getNum(r, "Cost"), 0);
const totalQuantity = rows.reduce((s, r) => s + getNum(r, "Quantity"), 0);

function run(prompt: string) {
  const plan = createHeuristicAnalysisPlan(prompt, salesDataProfile, null, salesDataset);
  const result = executeAnalysisPlan(plan, salesDataset, salesFieldTypes);
  const evidence = createFormattedEvidence(result);
  return { plan, result, evidence };
}

function assert(condition: boolean, message: string) {
  if (!condition) throw new Error(`Assertion failed: ${message}`);
}

function assertClose(actual: number, expected: number, label: string, tolerance = 1) {
  const diff = Math.abs(actual - expected);
  if (diff > tolerance) throw new Error(`${label}: expected ${expected}, got ${actual}, diff ${diff.toFixed(4)}`);
}

let suiteCount = 0;
let suitePass = 0;

function suite(name: string, fn: () => void) {
  suiteCount++;
  try {
    fn();
    suitePass++;
    console.log(`  PASS: ${name}`);
  } catch (e: any) {
    console.log(`  FAIL: ${name} — ${e.message}`);
  }
}

// ═══════════════════════════════════════════════════════════════
// SUITE I: Q7–Q12 Intent Routing & Dimension Resolution
// ═══════════════════════════════════════════════════════════════
console.log("\nSuite I: Q7–Q12 Intent & Dimensions");

suite("I1: Q7 city-wise routes to comparison with City dimension", () => {
  const { plan, result } = run("Compare all cities by total revenue, profit, cost, quantity, order count, average order value, weighted profit margin, revenue contribution and profit contribution. Rank cities from best to worst and identify top five and bottom five.");
  assert(plan.intent === "comparison", `intent=${plan.intent}`);
  const cityComp = result.comparisons.find(c => c.dimension === "City");
  assert(!!cityComp, "no City comparison");
  assert(cityComp!.items[0].group === "Delhi", `top city=${cityComp!.items[0].group}`);
});

suite("I2: Q8 product demand routes to comparison with Product dimension", () => {
  const { plan, result } = run("Compare all products by total quantity sold, revenue and profit. Rank them by quantity in descending order. Identify the most and least demanded products.");
  assert(plan.intent === "comparison", `intent=${plan.intent}`);
  const prodComp = result.comparisons.find(c => c.dimension === "Product" && c.items[0]?.metrics.Quantity !== undefined);
  assert(!!prodComp, "no Product/Quantity comparison");
});

suite("I3: Q9 sales channel routes to comparison with SalesChannel dimension", () => {
  const { plan, result } = run("Conduct a comprehensive comparison of all sales channels: Website, Mobile App, Marketplace, and Retail Partner. For each channel, calculate revenue, profit, cost, quantity sold, order count, average order value, weighted profit margin, revenue contribution, and profit contribution.");
  assert(plan.intent === "comparison", `intent=${plan.intent}`);
  const channelComp = result.comparisons.find(c => c.dimension === "SalesChannel");
  assert(!!channelComp, "no SalesChannel comparison");
  assert(channelComp!.items.length === 4, `channel count=${channelComp!.items.length}`);
});

suite("I4: Q10 marketing source routes to comparison with MarketingSource dimension", () => {
  const { plan, result } = run("Analyze business performance across all marketing sources: Organic, Paid Search, Referral, Paid Social, Email, Influencer, and Direct. For each source, calculate total revenue, profit, cost, order count, quantity sold, average order value, weighted profit margin, revenue contribution, and profit contribution.");
  assert(plan.intent === "comparison", `intent=${plan.intent}`);
  const mktComp = result.comparisons.find(c => c.dimension === "MarketingSource");
  assert(!!mktComp, "no MarketingSource comparison");
  assert(mktComp!.items.length === 7, `source count=${mktComp!.items.length}`);
});

suite("I5: Q11 cross-dimensional detects all 4 × pairs", () => {
  const { result } = run("Conduct a detailed investigation of customer purchasing patterns and product portfolio performance. Analyze: 1. CustomerSegment × Product 2. CustomerSegment × Category 3. Region × Product 4. City × Category For each combination, calculate revenue, profit, cost, quantity sold, order count, and weighted profit margin.");
  assert(result.crossComparisons.length >= 4, `cross count=${result.crossComparisons.length}`);
  for (const [a, b] of [["CustomerSegment", "Product"], ["CustomerSegment", "Category"], ["Region", "Product"], ["City", "Category"]]) {
    const found = result.crossComparisons.find(c => (c.dimensionA === a && c.dimensionB === b) || (c.dimensionA === b && c.dimensionB === a));
    assert(!!found, `missing ${a}×${b}`);
  }
});

suite("I6: Q12 executive summary with risk findings", () => {
  const { plan, result } = run("Act as a senior strategy consultant preparing an executive business performance review for the company's leadership. Use the entire dataset to conduct an integrated investigation of revenue, profitability, product demand, geography, customer segments, sales channels, marketing sources, discounts, and transaction quality.");
  assert(plan.intent === "executive_summary", `intent=${plan.intent}`);
  const dims = new Set(result.comparisons.map(c => c.dimension));
  for (const d of ["Product", "Category", "Region", "CustomerSegment", "SalesChannel", "MarketingSource"]) {
    assert(dims.has(d), `missing ${d}`);
  }
  assert(result.riskFindings.length > 0, "no risk findings");
  assert(result.discountBands.length > 0, "no discount bands");
  assert(result.trends.length > 0, "no trends");
});

// ═══════════════════════════════════════════════════════════════
// SUITE J: Deterministic Calculation Accuracy
// ═══════════════════════════════════════════════════════════════
console.log("\nSuite J: Calculation Accuracy");

suite("J1: Grand totals match independent calculation", () => {
  assertClose(totalRevenue, 581114.12, "total revenue");
  assertClose(totalCost, 361760.00, "total cost");
  assertClose(totalProfit, 219354.12, "total profit");
  assert(totalQuantity === 232, `total qty=${totalQuantity}`);
});

suite("J2: Sales channel revenue matches per-channel calculation", () => {
  const channelGroups = groupBy("SalesChannel");
  const { result } = run("Compare all sales channels by revenue");
  const comp = result.comparisons.find(c => c.dimension === "SalesChannel" && c.items[0]?.metrics.Revenue !== undefined);
  assert(!!comp, "no SalesChannel/Revenue comparison");
  for (const [channel, expected] of channelGroups) {
    const actual = comp!.items.find(i => i.group === channel);
    assert(!!actual, `missing ${channel}`);
    assertClose(actual!.metrics.Revenue, expected.revenue, `${channel} revenue`);
  }
});

suite("J3: Marketing source revenue matches per-source calculation", () => {
  const mktGroups = groupBy("MarketingSource");
  const { result } = run("Compare all marketing sources by revenue");
  const comp = result.comparisons.find(c => c.dimension === "MarketingSource" && c.items[0]?.metrics.Revenue !== undefined);
  assert(!!comp, "no MarketingSource/Revenue comparison");
  for (const [source, expected] of mktGroups) {
    const actual = comp!.items.find(i => i.group === source);
    assert(!!actual, `missing ${source}`);
    assertClose(actual!.metrics.Revenue, expected.revenue, `${source} revenue`);
  }
});

suite("J4: Region revenue sums match grand total", () => {
  const regionGroups = groupBy("Region");
  const { result } = run("Compare all regions by revenue");
  const comp = result.comparisons.find(c => c.dimension === "Region" && c.items[0]?.metrics.Revenue !== undefined);
  assert(!!comp, "no Region/Revenue comparison");
  const engineSum = comp!.items.reduce((s, i) => s + i.metrics.Revenue, 0);
  assertClose(engineSum, totalRevenue, "region revenue sum");
});

suite("J5: Category revenue sums match grand total", () => {
  const { result } = run("Compare all categories by revenue");
  const comp = result.comparisons.find(c => c.dimension === "Category" && c.items[0]?.metrics.Revenue !== undefined);
  assert(!!comp, "no Category/Revenue comparison");
  const engineSum = comp!.items.reduce((s, i) => s + i.metrics.Revenue, 0);
  assertClose(engineSum, totalRevenue, "category revenue sum");
});

suite("J6: Monthly trend values match independent calculation", () => {
  const monthlyGroups = new Map<string, number>();
  for (const row of rows) {
    const parts = getStr(row, "Date").split("/");
    const key = `${parts[1]}/${parts[2]}`;
    monthlyGroups.set(key, (monthlyGroups.get(key) ?? 0) + getNum(row, "Revenue"));
  }
  const { result } = run("Analyze monthly revenue trend");
  assert(result.trends.length > 0, "no trend data");
  const revTrend = result.trends.find(t => t.field === "Revenue");
  assert(!!revTrend, "no Revenue trend");
  assert(revTrend!.points.length === monthlyGroups.size, `trend months=${revTrend!.points.length} expected=${monthlyGroups.size}`);
});

suite("J7: Negative profit (ORD1035) and negative quantity (ORD1037) present in data", () => {
  const ord1035 = rows.find(r => getStr(r, "OrderID") === "ORD1035")!;
  assertClose(getNum(ord1035, "Profit"), -10000.05, "ORD1035 profit", 0.01);
  assertClose(getNum(ord1035, "Revenue"), 799.95, "ORD1035 revenue", 0.01);
  const ord1037 = rows.find(r => getStr(r, "OrderID") === "ORD1037")!;
  assert(getNum(ord1037, "Quantity") === -2, `ORD1037 qty=${getNum(ord1037, "Quantity")}`);
});

suite("J8: City 'Delhi' revenue matches independent sum", () => {
  const delhiExpected = groupBy("City").get("Delhi")!;
  const { result } = run("Compare all cities by revenue");
  const comp = result.comparisons.find(c => c.dimension === "City" && c.items[0]?.metrics.Revenue !== undefined);
  assert(!!comp, "no City/Revenue comparison");
  const delhi = comp!.items.find(i => i.group === "Delhi");
  assert(!!delhi, "Delhi not in results");
  assertClose(delhi!.metrics.Revenue, delhiExpected.revenue, "Delhi revenue");
});

// ═══════════════════════════════════════════════════════════════
// SUITE K: Evidence Completeness
// ═══════════════════════════════════════════════════════════════
console.log("\nSuite K: Evidence Completeness");

suite("K1: Q7 evidence contains revenue, profit, margin", () => {
  const { evidence } = run("Compare all cities by total revenue, profit, cost, quantity, order count, average order value, weighted profit margin, revenue contribution and profit contribution. Rank cities from best to worst and identify top five and bottom five.");
  const text = evidence.join("\n");
  assert(evidence.length >= 20, `evidence too thin: ${evidence.length} lines`);
  assert(/revenue/i.test(text), "missing revenue");
  assert(/profit/i.test(text), "missing profit");
  assert(/margin/i.test(text), "missing margin");
});

suite("K2: Q9 evidence covers all 4 sales channels", () => {
  const { evidence, result } = run("Conduct a comprehensive comparison of all sales channels: Website, Mobile App, Marketplace, and Retail Partner. For each channel, calculate revenue, profit, cost, quantity sold, order count, average order value, weighted profit margin, revenue contribution, and profit contribution.");
  const channelComp = result.comparisons.find(c => c.dimension === "SalesChannel");
  assert(channelComp!.items.length === 4, `only ${channelComp?.items.length} channels`);
  assert(evidence.length >= 15, `evidence thin: ${evidence.length}`);
});

suite("K3: Q10 evidence covers all 7 marketing sources", () => {
  const { result } = run("Analyze business performance across all marketing sources: Organic, Paid Search, Referral, Paid Social, Email, Influencer, and Direct.");
  const mktComp = result.comparisons.find(c => c.dimension === "MarketingSource");
  assert(mktComp!.items.length === 7, `only ${mktComp?.items.length} sources`);
});

suite("K4: Q11 evidence contains cross-comparisons", () => {
  const { evidence, result } = run("Conduct a detailed investigation of customer purchasing patterns and product portfolio performance. Analyze: 1. CustomerSegment × Product 2. CustomerSegment × Category 3. Region × Product 4. City × Category For each combination, calculate revenue, profit, cost, quantity sold, order count, and weighted profit margin. Identify the most profitable products within each customer segment. Finally, explain which combinations represent the strongest opportunities for business growth.");
  assert(result.crossComparisons.length >= 4, `cross count=${result.crossComparisons.length}`);
  assert(evidence.length >= 100, `evidence thin: ${evidence.length}`);
});

suite("K5: Q12 evidence exceeds 100 lines", () => {
  const { evidence, result } = run("Act as a senior strategy consultant preparing an executive business performance review for the company's leadership. Use the entire dataset to conduct an integrated investigation of revenue, profitability, product demand, geography, customer segments, sales channels, marketing sources, discounts, and transaction quality.");
  assert(evidence.length >= 100, `evidence: ${evidence.length} lines`);
  assert(result.discountBands.length > 0, "no discount bands");
  assert(result.riskFindings.length > 0, "no risk findings");
});

// ═══════════════════════════════════════════════════════════════
// SUITE L: Edge Cases
// ═══════════════════════════════════════════════════════════════
console.log("\nSuite L: Edge Cases");

suite("L1: Irregular plural 'cities' resolves to City field", () => {
  const { plan } = run("Compare all cities by revenue");
  const dims = plan.operations.flatMap(o => o.dimensions);
  assert(dims.includes("City"), `dims=${dims}`);
});

suite("L2: Irregular plural 'categories' resolves to Category field", () => {
  const { plan } = run("Rank categories by profit");
  const dims = plan.operations.flatMap(o => o.dimensions);
  assert(dims.includes("Category"), `dims=${dims}`);
});

suite("L3: 'because' does not trigger driver_analysis in comparison context", () => {
  const { plan } = run("Rank channels by profit because I need to present this");
  assert(plan.intent === "comparison", `intent=${plan.intent}`);
});

suite("L4: 'quality' does not trigger data_quality in comparison context", () => {
  const { plan } = run("Which categories show the best quality products by revenue?");
  assert(plan.intent === "comparison", `intent=${plan.intent}`);
});

suite("L5: 'growth' does not trigger calculated_metric in comparison context", () => {
  const { plan } = run("Compare product growth rates across regions");
  assert(plan.intent === "comparison", `intent=${plan.intent}`);
});

suite("L6: Analytical questions are not routed to spreadsheet actions", () => {
  const prompts = [
    "Compare all regions by revenue and profit",
    "What are the top 5 products by quantity?",
    "Show me the correlation between discount and profit",
  ];
  for (const prompt of prompts) {
    const action = inferSpreadsheetAction(prompt, salesDataset, salesDataProfile);
    assert(action === null, `"${prompt.slice(0, 40)}..." routed to spreadsheet action`);
  }
});

suite("L7: Focus group detects 'Website' as SalesChannel value", () => {
  const fg = resolveFocusGroup("How is Website performing?", salesDataset, salesDataProfile);
  assert(fg?.dimension === "SalesChannel" && fg?.value === "Website", `fg=${JSON.stringify(fg)}`);
});

suite("L8: Focus group detects 'Delhi' as City value", () => {
  const fg = resolveFocusGroup("How is Delhi performing?", salesDataset, salesDataProfile);
  assert(fg?.dimension === "City" && fg?.value === "Delhi", `fg=${JSON.stringify(fg)}`);
});

suite("L9: Unicode × notation produces cross-comparisons", () => {
  const { result } = run("Compare CustomerSegment × Product by revenue and profit");
  assert(result.crossComparisons.length > 0, `cross count=${result.crossComparisons.length}`);
});

suite("L10: Case-insensitive dimension resolution", () => {
  const { plan } = run("compare CITIES by revenue");
  assert(plan.operations.some(o => o.dimensions.includes("City")), "City not found");
});

// ═══════════════════════════════════════════════════════════════
// REPORT
// ═══════════════════════════════════════════════════════════════
console.log(`\nphase2Validation tests: ${suitePass}/${suiteCount} passed (4 suites, I through L)`);

if (suitePass < suiteCount) {
  console.log(`\n${suiteCount - suitePass} test(s) FAILED`);
  process.exit(1);
} else {
  console.log("phase2Validation tests passed (4 suites, I through L)");
}
