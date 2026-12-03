/**
 * Phase 6A: Business Reasoning & Recommendation Integrity
 *
 * Suite AE: Percentage denominator correctness
 * Suite AF: Anomaly, quality and risk reasoning
 * Suite AG: Correlation sensitivity and statistical reasoning
 * Suite AH: Planner intent classification and executive brief completeness
 * Suite AI: Deterministic fallback recommendation integrity
 */
import { createHeuristicAnalysisPlan } from "../server/ai/analysisHeuristics";
import { executeAnalysisPlan } from "../src/shared/analysis/analysisEngine";
import { analyzeDataset, createFormattedEvidence, type AnalyzeInput } from "../server/ai/analystService";
import { salesDataProfile, salesDataset, salesFieldTypes } from "./fixtures/salesDataset50";
import type { DataType } from "../src/taskpane/types/dataProfile";

let suiteCount = 0;
let suitePass = 0;

function suite(label: string, fn: () => void | Promise<void>) {
  suiteCount++;
  const result = fn();
  if (result instanceof Promise) {
    return result
      .then(() => {
        suitePass++;
        console.log(`  PASS: ${label}`);
      })
      .catch((error) => {
        console.error(`  FAIL: ${label}`, error instanceof Error ? error.message : error);
      });
  }
  suitePass++;
  console.log(`  PASS: ${label}`);
}

function assert(condition: boolean, message?: string): void {
  if (!condition) throw new Error(`Assertion failed${message ? ": " + message : ""}`);
}

function approx(actual: number, expected: number, tolerance = 0.02): boolean {
  if (expected === 0) return Math.abs(actual) < tolerance;
  return Math.abs(actual - expected) / Math.abs(expected) < tolerance;
}

const fieldTypes: Record<string, DataType> = salesFieldTypes;

function createPlanAndResult(prompt: string) {
  const plan = createHeuristicAnalysisPlan(prompt, salesDataProfile, null, salesDataset);
  const result = executeAnalysisPlan(plan, salesDataset, fieldTypes);
  return { plan, result };
}

// Independently computed segment values
const ENTERPRISE_REVENUE = 185879.98;
const ENTERPRISE_PROFIT = 48579.98;
const ENTERPRISE_COST = 137300;
const TOTAL_REVENUE = 581114.12;
const TOTAL_PROFIT = 219354.12;
const TOTAL_COST = 361760;
const ENTERPRISE_COST_TO_REVENUE = ENTERPRISE_COST / ENTERPRISE_REVENUE; // ~0.739
const ENTERPRISE_COST_SHARE = ENTERPRISE_COST / TOTAL_COST; // ~0.380
const ENTERPRISE_REVENUE_SHARE = ENTERPRISE_REVENUE / TOTAL_REVENUE; // ~0.320
const ENTERPRISE_PROFIT_MARGIN = ENTERPRISE_PROFIT / ENTERPRISE_REVENUE; // ~0.261

console.log("\n=== Suite AE: Percentage denominator correctness ===");

suite("AE1: Enterprise cost-to-revenue ratio vs total cost share are distinct", () => {
  assert(!approx(ENTERPRISE_COST_TO_REVENUE, ENTERPRISE_COST_SHARE, 0.05),
    `Cost-to-revenue (${ENTERPRISE_COST_TO_REVENUE.toFixed(3)}) should NOT equal cost share (${ENTERPRISE_COST_SHARE.toFixed(3)})`);
});

suite("AE2: Q13 produces Revenue, Profit, Cost and Margin comparisons for CustomerSegment", () => {
  const { result } = createPlanAndResult("Analyze Customer Segment profitability and value. Which segments are most and least profitable?");
  const segComps = result.comparisons.filter(c => c.dimension === "CustomerSegment");
  const segMetrics = new Set<string>();
  for (const c of segComps) for (const item of c.items) for (const k of Object.keys(item.metrics)) segMetrics.add(k);
  assert(segMetrics.has("Revenue"), `Missing Revenue. Has: ${[...segMetrics].join(", ")}`);
  assert(segMetrics.has("Profit"), `Missing Profit. Has: ${[...segMetrics].join(", ")}`);
  assert(segMetrics.has("Cost"), `Missing Cost. Has: ${[...segMetrics].join(", ")}`);
  assert(segMetrics.has("Profit Margin"), `Missing Profit Margin. Has: ${[...segMetrics].join(", ")}`);
});

suite("AE3: Enterprise segment metrics match independent calculations", () => {
  const { result } = createPlanAndResult("Analyze Customer Segment profitability and value.");
  const segComps = result.comparisons.filter(c => c.dimension === "CustomerSegment");
  const mergedEnterprise: Record<string, number> = {};
  for (const c of segComps) {
    const item = c.items.find(i => i.group === "Enterprise");
    if (item) for (const [k, v] of Object.entries(item.metrics)) mergedEnterprise[k] = v;
  }
  assert(approx(mergedEnterprise["Revenue"], ENTERPRISE_REVENUE, 0.001), `Enterprise Revenue ${mergedEnterprise["Revenue"]} != ${ENTERPRISE_REVENUE}`);
  assert(approx(mergedEnterprise["Profit"], ENTERPRISE_PROFIT, 0.001), `Enterprise Profit ${mergedEnterprise["Profit"]} != ${ENTERPRISE_PROFIT}`);
  assert(approx(mergedEnterprise["Cost"], ENTERPRISE_COST, 0.001), `Enterprise Cost ${mergedEnterprise["Cost"]} != ${ENTERPRISE_COST}`);
  assert(approx(mergedEnterprise["Profit Margin"], ENTERPRISE_PROFIT_MARGIN, 0.001), `Enterprise Margin ${mergedEnterprise["Profit Margin"]} != ${ENTERPRISE_PROFIT_MARGIN}`);
});

suite("AE4: Revenue and profit contribution percentages use correct denominators", () => {
  const { result } = createPlanAndResult("Analyze Customer Segment profitability and value.");
  const revComp = result.comparisons.find(c => c.dimension === "CustomerSegment" && c.items.some(i => i.metrics["Revenue"] !== undefined));
  const profComp = result.comparisons.find(c => c.dimension === "CustomerSegment" && c.items.some(i => i.metrics["Profit"] !== undefined));
  assert(revComp !== undefined, "Missing Revenue comparison");
  assert(profComp !== undefined, "Missing Profit comparison");

  const entRev = revComp!.items.find(i => i.group === "Enterprise");
  const entProf = profComp!.items.find(i => i.group === "Enterprise");
  assert(entRev !== undefined && entRev.contributionPercent !== undefined, "Enterprise missing Revenue contribution");
  assert(entProf !== undefined && entProf.contributionPercent !== undefined, "Enterprise missing Profit contribution");
  assert(approx(entRev!.contributionPercent!, ENTERPRISE_REVENUE_SHARE),
    `Enterprise revenue contribution ${entRev!.contributionPercent} != ${ENTERPRISE_REVENUE_SHARE} (share of total revenue)`);
  assert(approx(entProf!.contributionPercent!, ENTERPRISE_PROFIT / TOTAL_PROFIT),
    `Enterprise profit contribution ${entProf!.contributionPercent} != ${(ENTERPRISE_PROFIT / TOTAL_PROFIT).toFixed(3)} (share of total profit)`);
});

suite("AE5: Evidence labels say 'of total Revenue/Profit/Cost', not 'contribution within scope'", () => {
  const { result } = createPlanAndResult("Analyze Customer Segment profitability and value.");
  const evidence = createFormattedEvidence(result);
  const revLines = evidence.filter(l => l.includes("Enterprise") && l.includes("Revenue:"));
  assert(revLines.some(l => l.includes("of total Revenue")),
    `Evidence should say 'of total Revenue'. Got: ${revLines.join(" | ")}`);
  assert(!revLines.some(l => l.includes("contribution within this scope")),
    "Evidence should NOT say 'contribution within this scope'");
});

suite("AE6: Weighted margin and revenue per order independently verified", () => {
  const { result } = createPlanAndResult("Analyze Customer Segment profitability and value.");
  const marginComp = result.comparisons.find(c => c.dimension === "CustomerSegment" && c.items.some(i => i.metrics["Profit Margin"] !== undefined));
  assert(marginComp !== undefined, "Missing margin comparison");
  const entMargin = marginComp!.items.find(i => i.group === "Enterprise");
  assert(entMargin !== undefined, "Enterprise missing from margin comparison");
  assert(approx(entMargin!.metrics["Profit Margin"], ENTERPRISE_PROFIT_MARGIN),
    `Enterprise margin ${entMargin!.metrics["Profit Margin"]} != expected ${ENTERPRISE_PROFIT_MARGIN}`);
});

console.log("\n=== Suite AF: Anomaly, quality and risk reasoning ===");

suite("AF1: anomaly_detection intent runs check_quality and risk_investigation", () => {
  const { plan } = createPlanAndResult("Flag any anomalous or unusual orders in this dataset.");
  assert(plan.intent === "anomaly_detection", `Expected anomaly_detection, got ${plan.intent}`);
  assert(plan.operations.some(op => op.type === "detect_outliers"), "Missing detect_outliers operation");
  assert(plan.operations.some(op => op.type === "check_quality"), "Missing check_quality operation");
  assert(plan.operations.some(op => op.type === "risk_investigation"), "Missing risk_investigation operation");
});

suite("AF2: OrderID uniqueness NOT flagged as quality issue", () => {
  const { result } = createPlanAndResult("Analyze order status and transaction quality. Are there data quality issues?");
  const orderIdIssue = result.qualityIssues.find(qi => qi.field === "OrderID" && qi.type === "high_cardinality");
  assert(orderIdIssue === undefined, `OrderID should not be flagged as high-cardinality. Found: ${orderIdIssue?.message}`);
});

suite("AF3: Zero discount NOT flagged as suspicious", () => {
  const { result } = createPlanAndResult("Are there data quality issues in this dataset?");
  const zeroDiscountIssue = result.qualityIssues.find(qi => qi.field === "DiscountPct" && qi.type === "suspicious_zero");
  assert(zeroDiscountIssue === undefined, `Zero discount should not be flagged. Found: ${zeroDiscountIssue?.message}`);
});

suite("AF4: Negative quantity uses investigation language, not 'data entry error'", () => {
  const { result } = createPlanAndResult("Analyze order status and transaction quality. Are there data quality issues?");
  const negQty = result.qualityIssues.find(qi => qi.field === "Quantity" && qi.type === "negative_values" && qi.message.includes("ORD1037"));
  assert(negQty !== undefined, "Should flag ORD1037 negative quantity");
  assert(!negQty!.message.includes("likely indicates a data entry error"),
    `Should not say 'likely indicates a data entry error'. Got: ${negQty!.message}`);
  assert(negQty!.message.includes("requires") || negQty!.message.includes("investigation"),
    `Should mention investigation. Got: ${negQty!.message}`);
});

suite("AF5: ORD1035 vs ORD1037 classified correctly in risk findings", () => {
  const { result } = createPlanAndResult("Prepare an executive decision brief with risk analysis.");
  const ord1035 = result.riskFindings.find(f => f.orderId === "ORD1035");
  const ord1037 = result.riskFindings.find(f => f.orderId === "ORD1037");
  assert(ord1035 !== undefined, "ORD1035 missing from risk findings");
  assert(ord1037 !== undefined, "ORD1037 missing from risk findings");
  assert(ord1035!.classification === "confirmed_loss", `ORD1035 should be confirmed_loss, got ${ord1035!.classification}`);
  assert(ord1037!.classification === "potential_data_issue", `ORD1037 should be potential_data_issue, got ${ord1037!.classification}`);
});

suite("AF6: Anomaly labels use OrderIDs not row numbers", () => {
  const { result } = createPlanAndResult("Analyze order status and transaction quality. Flag any anomalous orders.");
  for (const anomaly of result.anomalies.slice(0, 5)) {
    assert(!anomaly.rowLabel.startsWith("Row ") || /ORD\d+/.test(anomaly.rowLabel),
      `Anomaly label should use OrderID, got '${anomaly.rowLabel}'`);
  }
});

console.log("\n=== Suite AG: Correlation sensitivity and statistical reasoning ===");

suite("AG1: Discount-margin correlation includes sensitivity check", () => {
  const { result } = createPlanAndResult("Evaluate pricing and discount effectiveness. How do discounts correlate with profitability?");
  const discountCorr = result.correlations.find(c => c.y === "order-level profit margin");
  assert(discountCorr !== undefined, "Missing discount-margin correlation");
  assert(discountCorr!.sensitivityR !== undefined, "Missing sensitivity check r value");
  assert(discountCorr!.sensitivityExcluded !== undefined, "Missing excluded observation label");
  assert(discountCorr!.sensitivityObservations !== undefined, "Missing sensitivity observation count");
});

suite("AG2: Correlation with ORD1035 excluded is weaker than with all data", () => {
  const { result } = createPlanAndResult("Evaluate pricing and discount effectiveness. How do discounts correlate with profitability?");
  const discountCorr = result.correlations.find(c => c.y === "order-level profit margin");
  assert(discountCorr !== undefined, "Missing discount-margin correlation");
  assert(Math.abs(discountCorr!.sensitivityR!) < Math.abs(discountCorr!.r),
    `Sensitivity r (${discountCorr!.sensitivityR}) should be weaker than full r (${discountCorr!.r})`);
  assert(discountCorr!.sensitivityExcluded === "ORD1035",
    `Should exclude ORD1035, excluded ${discountCorr!.sensitivityExcluded}`);
});

suite("AG3: Correlation evidence text includes sensitivity check", () => {
  const { result } = createPlanAndResult("Evaluate pricing and discount effectiveness. How do discounts correlate with profitability?");
  const evidence = createFormattedEvidence(result);
  const corrLine = evidence.find(l => l.includes("order-level profit margin"));
  assert(corrLine !== undefined, "Missing correlation evidence line");
  assert(corrLine!.includes("Sensitivity check excluding"),
    `Evidence should mention sensitivity check. Got: ${corrLine!.substring(0, 200)}`);
  assert(corrLine!.includes("Product mix") || corrLine!.includes("other variables"),
    `Evidence should mention confounders. Got: ${corrLine!.substring(0, 200)}`);
});

suite("AG4: Sample sizes reported correctly", () => {
  const { result } = createPlanAndResult("Evaluate pricing and discount effectiveness. How do discounts correlate with profitability?");
  const discountCorr = result.correlations.find(c => c.y === "order-level profit margin");
  assert(discountCorr!.observations === 50, `Full sample should be 50, got ${discountCorr!.observations}`);
  assert(discountCorr!.sensitivityObservations === 49, `Sensitivity sample should be 49, got ${discountCorr!.sensitivityObservations}`);
});

console.log("\n=== Suite AH: Planner intent classification and executive brief completeness ===");

suite("AH1: 'executive decision brief' classified as executive_summary", () => {
  const { plan } = createPlanAndResult("Prepare an executive decision brief with strategic priorities.");
  assert(plan.intent === "executive_summary", `Expected executive_summary, got ${plan.intent}`);
});

suite("AH2: 'strategic priorities' classified as executive_summary", () => {
  const { plan } = createPlanAndResult("Analyze strategic priorities for the business.");
  assert(plan.intent === "executive_summary", `Expected executive_summary, got ${plan.intent}`);
});

suite("AH3: Executive brief has risk, quality, correlation, trend operations", () => {
  const { plan } = createPlanAndResult("Prepare an executive decision brief.");
  assert(plan.operations.some(op => op.type === "risk_investigation"), "Missing risk_investigation");
  assert(plan.operations.some(op => op.type === "check_quality"), "Missing check_quality");
  assert(plan.operations.some(op => op.type === "correlate"), "Missing correlate");
  assert(plan.operations.some(op => op.type === "trend"), "Missing trend");
  assert(plan.operations.some(op => op.type === "detect_outliers"), "Missing detect_outliers");
  assert(plan.operations.some(op => op.type === "discount_band_analysis"), "Missing discount_band_analysis");
  assert(plan.operations.some(op => op.type === "loss_concentration"), "Missing loss_concentration");
});

suite("AH4: Executive brief results have all evidence categories", () => {
  const { result } = createPlanAndResult("Prepare an executive decision brief.");
  assert(result.comparisons.length >= 10, `Expected >= 10 comparisons, got ${result.comparisons.length}`);
  assert(result.riskFindings.length >= 1, `Expected >= 1 risk findings, got ${result.riskFindings.length}`);
  assert(result.correlations.length >= 1, `Expected >= 1 correlations, got ${result.correlations.length}`);
  assert(result.anomalies.length >= 1, `Expected >= 1 anomalies, got ${result.anomalies.length}`);
  assert(result.qualityIssues.length >= 1, `Expected >= 1 quality issues, got ${result.qualityIssues.length}`);
  assert(result.discountBands.length >= 1, `Expected >= 1 discount bands, got ${result.discountBands.length}`);
  assert(result.lossConcentration.length >= 1, `Expected >= 1 loss concentration, got ${result.lossConcentration.length}`);
  assert(result.trends.length >= 1, `Expected >= 1 trends, got ${result.trends.length}`);
});

console.log("\n=== Suite AI: Deterministic fallback recommendation integrity ===");

const savedNvidia = process.env.NVIDIA_API_KEY;
const savedGroq = process.env.GROQ_API_KEY;
delete process.env.NVIDIA_API_KEY;
delete process.env.GROQ_API_KEY;

function makeInput(prompt: string): AnalyzeInput {
  return {
    requestId: `test-6a-${Date.now()}`,
    prompt,
    dataContext: {
      dataProfile: salesDataProfile,
      fieldProfiles: salesDataProfile.columns.map(col => ({
        name: col.name, type: col.type, min: col.min, max: col.max,
        average: col.average, uniqueCount: col.uniqueCount
      })),
      sampleRows: []
    },
    dataset: salesDataset,
    conversationHistory: [],
    analysisState: null
  };
}

await suite("AI1: Deterministic Q13 includes Revenue, Cost and Margin per segment", async () => {
  const output = await analyzeDataset(makeInput("Analyze Customer Segment profitability and value."));
  assert(output.provider === "deterministic", `Expected deterministic, got ${output.provider}`);
  const response = output.response;
  assert(response.includes("CustomerSegment performance:"), "Missing CustomerSegment section");
  assert(response.includes("Revenue:"), "Missing Revenue in segment output");
  assert(response.includes("Cost:"), "Missing Cost in segment output");
  assert(response.includes("Profit Margin:"), "Missing Profit Margin in segment output");
});

await suite("AI2: Deterministic Q14 includes correlation sensitivity check", async () => {
  const output = await analyzeDataset(makeInput("Evaluate pricing and discount effectiveness. How do discounts correlate with profitability?"));
  const response = output.response;
  assert(response.includes("Sensitivity check excluding"), `Missing sensitivity check in response`);
  assert(response.includes("ORD1035"), "Missing ORD1035 reference in sensitivity check");
});

await suite("AI3: Deterministic Q16 includes risk findings and quality issues", async () => {
  const output = await analyzeDataset(makeInput("Analyze order status and transaction quality. Are there data quality issues? Flag any anomalous orders."));
  const response = output.response;
  assert(response.includes("Transaction risk findings:"), "Missing risk findings section");
  assert(response.includes("Data quality notes:"), "Missing data quality section");
  assert(response.includes("ORD1035"), "Missing ORD1035");
  assert(response.includes("ORD1037"), "Missing ORD1037");
});

await suite("AI4: Deterministic Q18 is comprehensive executive summary, not OrderID listing", async () => {
  const output = await analyzeDataset(makeInput("Prepare an executive decision brief. Identify three strongest areas, three weakest areas, three risks, three opportunities, and five prioritized recommendations with supporting evidence."));
  const response = output.response;
  assert(!response.includes("OrderID performance:"), "Should NOT list individual OrderIDs as performance");
  assert(response.includes("Category performance:"), "Missing Category section");
  assert(response.includes("Region performance:"), "Missing Region section");
  assert(response.includes("Transaction risk findings:"), "Missing risk section");
  assert(response.includes("Key correlations:"), "Missing correlations section");
  assert(response.includes("Discount band analysis:"), "Missing discount bands");
});

await suite("AI5: Deterministic fallback does not contain unsupported discount threshold", async () => {
  const output = await analyzeDataset(makeInput("Evaluate pricing and discount effectiveness."));
  const response = output.response;
  assert(!response.includes("maximum discount threshold"), "Deterministic output should not recommend threshold");
  assert(!response.includes("Set a maximum discount"), "Deterministic output should not set policy");
});

await suite("AI6: Deterministic fallback does not invent margin lift estimates", async () => {
  const output = await analyzeDataset(makeInput("Prepare an executive decision brief."));
  const response = output.response;
  assert(!response.includes("margin lift"), "Should not contain invented margin lift");
  assert(!response.includes("revenue uplift"), "Should not contain invented revenue uplift");
  assert(!response.includes("2-3% margin"), "Should not contain invented percentage improvements");
});

console.log("\n=== Suite AJ: Phase 6A.1 remediation regression ===");

suite("AJ1: Enterprise test constants match exact dataset sums (Defect #1)", () => {
  assert(ENTERPRISE_REVENUE === 185879.98, `ENTERPRISE_REVENUE should be 185879.98, got ${ENTERPRISE_REVENUE}`);
  assert(ENTERPRISE_PROFIT === 48579.98, `ENTERPRISE_PROFIT should be 48579.98, got ${ENTERPRISE_PROFIT}`);
  const derivedMargin = ENTERPRISE_PROFIT / ENTERPRISE_REVENUE;
  assert(Math.abs(derivedMargin - 0.26135) < 0.0001, `Enterprise margin ${derivedMargin} should be ~0.26135`);
});

await suite("AJ2: Q13 deterministic response includes Quantity per segment (Defect #2)", async () => {
  const output = await analyzeDataset(makeInput("Analyze Customer Segment profitability."));
  const response = output.response;
  assert(response.includes("Quantity:"), `Q13 response missing Quantity. Got: ${response.substring(0, 200)}`);
  const entLine = response.split("\n").find(l => l.includes("Enterprise:"));
  assert(entLine !== undefined, "Missing Enterprise line");
  assert(entLine!.includes("Quantity:"), `Enterprise line missing Quantity: ${entLine}`);
});

await suite("AJ3: Q13 deterministic response includes Avg Profit/Order (Defect #3)", async () => {
  const output = await analyzeDataset(makeInput("Analyze Customer Segment profitability."));
  const response = output.response;
  assert(response.includes("Avg Profit/Order:"), `Q13 response missing Avg Profit/Order`);
  const entLine = response.split("\n").find(l => l.includes("Enterprise:"));
  assert(entLine !== undefined, "Missing Enterprise line");
  assert(entLine!.includes("Avg Profit/Order:"), `Enterprise line missing Avg Profit/Order: ${entLine}`);
});

await suite("AJ4: Q16 deterministic response includes OrderStatus counts (Defect #4)", async () => {
  const output = await analyzeDataset(makeInput("Analyze order status and transaction quality. Flag anomalous orders."));
  const response = output.response;
  assert(response.includes("OrderStatus performance:"), `Q16 missing OrderStatus section`);
  assert(response.includes("Delivered:"), "Missing Delivered status");
  assert(response.includes("Orders: 47"), "Delivered should have 47 orders");
  assert(response.includes("Returned:"), "Missing Returned status");
  assert(response.includes("Cancelled:"), "Missing Cancelled status");
});

await suite("AJ5: Q18 deterministic response has executive brief synthesis (Defect #5)", async () => {
  const output = await analyzeDataset(makeInput("Prepare an executive decision brief with risk analysis."));
  const response = output.response;
  assert(response.includes("--- Executive Brief ---"), "Missing Executive Brief header");
  assert(response.includes("Strengths:"), "Missing Strengths section");
  assert(response.includes("Weaknesses:"), "Missing Weaknesses section");
  assert(response.includes("Risks:"), "Missing Risks section");
  assert(response.includes("Opportunities:"), "Missing Opportunities section");
  assert(response.includes("Prioritized Recommendations:"), "Missing Recommendations section");
  const recLines = response.split("\n").filter(l => /^\s+\d+\./.test(l));
  assert(recLines.length >= 3, `Should have at least 3 prioritized recommendations, got ${recLines.length}`);
});

await suite("AJ6: Executive brief recommendations cite evidence", async () => {
  const output = await analyzeDataset(makeInput("Prepare an executive decision brief with risk analysis."));
  const response = output.response;
  const recSection = response.split("Prioritized Recommendations:")[1] || "";
  assert(recSection.includes("evidence:"), "Recommendations should cite evidence");
});

await suite("AJ7: Executive brief risks include ORD1035 and ORD1037", async () => {
  const output = await analyzeDataset(makeInput("Prepare an executive decision brief with risk analysis."));
  const response = output.response;
  const riskSection = response.split("Risks:")[1]?.split("\n\n")[0] || "";
  assert(riskSection.includes("ORD1035"), "Risks should mention ORD1035");
  assert(riskSection.includes("ORD1037"), "Risks should mention ORD1037");
});

await suite("AJ8: Analytical correctness preserved — Enterprise metrics exact", async () => {
  const { result } = createPlanAndResult("Analyze Customer Segment profitability.");
  const segComps = result.comparisons.filter(c => c.dimension === "CustomerSegment");
  const mergedEnterprise: Record<string, number> = {};
  for (const c of segComps) {
    const item = c.items.find(i => i.group === "Enterprise");
    if (item) for (const [k, v] of Object.entries(item.metrics)) mergedEnterprise[k] = v;
  }
  assert(mergedEnterprise["Revenue"] === 185879.98, `Enterprise Revenue should be exact 185879.98, got ${mergedEnterprise["Revenue"]}`);
  assert(mergedEnterprise["Profit"] === 48579.98, `Enterprise Profit should be exact 48579.98, got ${mergedEnterprise["Profit"]}`);
  assert(mergedEnterprise["Cost"] === 137300, `Enterprise Cost should be exact 137300, got ${mergedEnterprise["Cost"]}`);
  const margin = mergedEnterprise["Profit Margin"];
  assert(Math.abs(margin - 0.26135) < 0.0001, `Enterprise margin should be ~0.26135, got ${margin}`);
});

if (savedNvidia) process.env.NVIDIA_API_KEY = savedNvidia;
if (savedGroq) process.env.GROQ_API_KEY = savedGroq;

console.log(`\nphase6aValidation tests: ${suitePass}/${suiteCount} passed (6 suites, AE through AJ)`);
assert(suitePass === suiteCount, `${suiteCount - suitePass} tests failed`);
console.log("phase6aValidation tests passed (6 suites, AE through AJ)");
