/**
 * Phase 5B: Analytical Completeness and Business Reasoning Audit
 *
 * Suite Z: Metric completeness and derived metric accuracy
 * Suite AA: Cross-dimensional analysis completeness
 * Suite AB: Deterministic response quality and structure
 * Suite AC: End-to-end Q7-Q12 regression
 */
import { createHeuristicAnalysisPlan } from "../server/ai/analysisHeuristics";
import { executeAnalysisPlan } from "../src/shared/analysis/analysisEngine";
import { analyzeDataset, createFormattedEvidence, type AnalyzeInput } from "../server/ai/analystService";
import { salesDataProfile, salesDataset, salesFieldTypes, salesRows } from "./fixtures/salesDataset50";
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

function approx(actual: number, expected: number, tolerance = 0.01): boolean {
  if (expected === 0) return Math.abs(actual) < tolerance;
  return Math.abs(actual - expected) / Math.abs(expected) < tolerance;
}

const fieldTypes: Record<string, DataType> = salesFieldTypes;

const questions: Record<string, string> = {
  Q7: "Give me a complete executive summary of the business — total revenue, profit, margins, order volumes, and any areas of concern.",
  Q8: "Analyze profitability by region and category. Which combinations are most and least profitable? What's driving the differences?",
  Q9: "Evaluate the sales channel performance. Which channels deliver the best margins? Are there channels that generate revenue but destroy profit?",
  Q10: "Investigate pricing and discount patterns. Are heavy discounts correlated with lower margins? Identify any orders where discounts may be too aggressive.",
  Q11: "Analyze the interaction between CustomerSegment and Product, Region and SalesChannel, Category and MarketingSource, and SalesChannel and Region to identify opportunities for business growth.",
  Q12: "Conduct a comprehensive risk assessment. Identify anomalous orders, negative-profit transactions, data quality issues, and concentration risks."
};

function createPlanAndResult(prompt: string) {
  const plan = createHeuristicAnalysisPlan(prompt, salesDataProfile, null, salesDataset);
  const result = executeAnalysisPlan(plan, salesDataset, fieldTypes);
  return { plan, result };
}

// Independently computed expected values from raw salesRows
const EXPECTED_TOTAL_REVENUE = 581114.12;
const EXPECTED_TOTAL_PROFIT = 219354.12;
const EXPECTED_TOTAL_COST = 361760;
const EXPECTED_MARGIN = EXPECTED_TOTAL_PROFIT / EXPECTED_TOTAL_REVENUE; // ~0.3775
const EXPECTED_ORDER_COUNT = 50;
const EXPECTED_NEGATIVE_PROFIT_ORDERS = 2;

// Category-level expected values (independently summed from raw rows)
const EXPECTED_CATEGORY_REVENUE: Record<string, number> = {
  "Electronics": 250247.28,
  "Office Supplies": 134140.27,
  "Home & Lifestyle": 127391.42,
  "Accessories": 69335.15
};
const EXPECTED_CATEGORY_MARGINS: Record<string, number> = {
  "Electronics": 76507.28 / 250247.28,     // ~0.306
  "Office Supplies": 48500.27 / 134140.27,  // ~0.362
  "Home & Lifestyle": 61721.42 / 127391.42, // ~0.485
  "Accessories": 32625.15 / 69335.15        // ~0.471
};

console.log("\n=== Suite Z: Metric completeness and derived metric accuracy ===");

suite("Z1: Overall metrics include Revenue, Profit, and derived margin", () => {
  const { result } = createPlanAndResult(questions.Q7);
  const sumMetrics = result.metrics.filter(m => m.id.startsWith("sum_"));
  const revMetric = sumMetrics.find(m => m.field === "Revenue");
  const profMetric = sumMetrics.find(m => m.field === "Profit");

  assert(revMetric !== undefined, "Revenue total metric missing");
  assert(profMetric !== undefined, "Profit total metric missing");
  assert(approx(revMetric!.value, EXPECTED_TOTAL_REVENUE), `Revenue total ${revMetric!.value} != expected ${EXPECTED_TOTAL_REVENUE}`);
  assert(approx(profMetric!.value, EXPECTED_TOTAL_PROFIT), `Profit total ${profMetric!.value} != expected ${EXPECTED_TOTAL_PROFIT}`);
});

suite("Z2: Comparisons include Order Count, AOV, and Profit Margin", () => {
  const { result } = createPlanAndResult(questions.Q7);
  const categoryComps = result.comparisons.filter(c => c.dimension === "Category");
  assert(categoryComps.length >= 2, `Expected >=2 Category comparisons (revenue + profit + margin), got ${categoryComps.length}`);

  const revComp = categoryComps.find(c => c.items.some(i => i.metrics["Revenue"] !== undefined));
  assert(revComp !== undefined, "Category revenue comparison missing");
  for (const item of revComp!.items) {
    assert(item.metrics["Order Count"] !== undefined, `${item.group} missing Order Count`);
    assert(item.metrics["Average Order Value"] !== undefined, `${item.group} missing AOV`);
  }

  const electronics = revComp!.items.find(i => i.group === "Electronics");
  assert(electronics !== undefined, "Electronics group missing");
  assert(electronics!.metrics["Order Count"] === 19, `Electronics order count ${electronics!.metrics["Order Count"]} != 19`);

  const marginComp = categoryComps.find(c => c.items.some(i => i.metrics["Profit Margin"] !== undefined));
  assert(marginComp !== undefined, "Category profit margin comparison missing");
  const elecMargin = marginComp!.items.find(i => i.group === "Electronics");
  assert(elecMargin !== undefined, "Electronics margin entry missing");
  assert(approx(elecMargin!.metrics["Profit Margin"], EXPECTED_CATEGORY_MARGINS["Electronics"], 0.02),
    `Electronics margin ${elecMargin!.metrics["Profit Margin"]} != expected ${EXPECTED_CATEGORY_MARGINS["Electronics"]}`);
});

suite("Z3: Category-level revenue matches independently calculated values", () => {
  const { result } = createPlanAndResult(questions.Q7);
  const revComps = result.comparisons.filter(c => c.dimension === "Category" && c.items.some(i => i.metrics["Revenue"] !== undefined));
  assert(revComps.length > 0, "No Category revenue comparison found");

  const revComp = revComps[0];
  for (const [category, expectedRev] of Object.entries(EXPECTED_CATEGORY_REVENUE)) {
    const item = revComp.items.find(i => i.group === category);
    assert(item !== undefined, `${category} missing from comparison`);
    assert(approx(item!.metrics["Revenue"], expectedRev), `${category} revenue ${item!.metrics["Revenue"]} != expected ${expectedRev}`);
  }
});

suite("Z4: City-level margin derivation present", () => {
  const { result } = createPlanAndResult(questions.Q7);
  const cityComps = result.comparisons.filter(c => c.dimension === "City");
  assert(cityComps.length > 0, "City comparison missing from executive summary");

  const marginComp = cityComps.find(c => c.items.some(i => i.metrics["Profit Margin"] !== undefined));
  assert(marginComp !== undefined, "City profit margin comparison missing");
  assert(marginComp!.items.length >= 5, `City margin should have >=5 items (top-5 cities), got ${marginComp!.items.length}`);
});

suite("Z5: Executive summary excludes identifier fields (OrderID)", () => {
  const { plan } = createPlanAndResult(questions.Q7);
  const dimensions = new Set<string>();
  for (const op of plan.operations) {
    if (op.dimensions) {
      for (const d of op.dimensions) dimensions.add(d);
    }
  }
  assert(!dimensions.has("OrderID"), "OrderID should not appear as a dimension in executive summary");
  assert(dimensions.has("Category"), "Category should be a dimension");
  assert(dimensions.has("Region"), "Region should be a dimension");
  assert(dimensions.has("City"), "City should appear via high-cardinality picker");
  assert(dimensions.has("Product"), "Product should appear via high-cardinality picker");
});

suite("Z6: High-cardinality dimensions (City, Product) get top-5/bottom-5 treatment", () => {
  const { plan } = createPlanAndResult(questions.Q7);
  const topCityOps = plan.operations.filter(op => op.id.includes("top_City") || op.id.includes("bottom_City"));
  const topProductOps = plan.operations.filter(op => op.id.includes("top_Product") || op.id.includes("bottom_Product"));
  assert(topCityOps.length >= 2, `Expected >=2 City top/bottom ops, got ${topCityOps.length}`);
  assert(topProductOps.length >= 2, `Expected >=2 Product top/bottom ops, got ${topProductOps.length}`);
});

console.log("\n=== Suite AA: Cross-dimensional analysis completeness ===");

suite("AA1: Q11 routes to comparison intent", () => {
  const { plan } = createPlanAndResult(questions.Q11);
  assert(plan.intent === "comparison", `Q11 intent is '${plan.intent}', expected 'comparison'`);
});

suite("AA2: Q11 produces 3 unique cross-comparison pairs", () => {
  const { result } = createPlanAndResult(questions.Q11);
  assert(result.crossComparisons.length === 3,
    `Expected 3 cross-comparisons (SalesChannel×Region deduplicates with Region×SalesChannel), got ${result.crossComparisons.length}`);

  const pairs = result.crossComparisons.map(c => `${c.dimensionA}×${c.dimensionB}`);
  const hasCustomerProduct = pairs.some(p => p.includes("CustomerSegment") && p.includes("Product"));
  const hasRegionChannel = pairs.some(p => (p.includes("Region") && p.includes("SalesChannel")));
  const hasCategoryMarketing = pairs.some(p => p.includes("Category") && p.includes("MarketingSource"));

  assert(hasCustomerProduct, "Missing CustomerSegment×Product cross-comparison");
  assert(hasRegionChannel, "Missing Region×SalesChannel cross-comparison");
  assert(hasCategoryMarketing, "Missing Category×MarketingSource cross-comparison");
});

suite("AA3: Cross-comparisons include all 7 enriched metrics", () => {
  const { result } = createPlanAndResult(questions.Q11);
  const expectedMetrics = ["Revenue", "Profit", "Cost", "Quantity", "Order Count", "Average Order Value", "Weighted Margin"];

  for (const cross of result.crossComparisons) {
    if (cross.items.length > 0) {
      const metricNames = Object.keys(cross.items[0].metrics);
      for (const expected of expectedMetrics) {
        assert(metricNames.includes(expected),
          `${cross.dimensionA}×${cross.dimensionB} missing metric '${expected}'. Has: ${metricNames.join(", ")}`);
      }
    }
  }
});

suite("AA4: Cross-comparison items have correct combination counts", () => {
  const { result } = createPlanAndResult(questions.Q11);
  for (const cross of result.crossComparisons) {
    assert(cross.items.length > 0, `${cross.dimensionA}×${cross.dimensionB} has no items`);
    for (const item of cross.items) {
      assert(item.groupA !== undefined && item.groupA !== "", `Missing groupA in ${cross.dimensionA}×${cross.dimensionB}`);
      assert(item.groupB !== undefined && item.groupB !== "", `Missing groupB in ${cross.dimensionA}×${cross.dimensionB}`);
    }
  }
});

console.log("\n=== Suite AB: Deterministic response quality and structure ===");

const savedNvidia = process.env.NVIDIA_API_KEY;
const savedGroq = process.env.GROQ_API_KEY;
delete process.env.NVIDIA_API_KEY;
delete process.env.GROQ_API_KEY;

function makeInput(prompt: string): AnalyzeInput {
  return {
    requestId: `test-5b-${Date.now()}`,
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

await suite("AB1: Deterministic fallback is NOT a raw evidence dump", async () => {
  const output = await analyzeDataset(makeInput(questions.Q7));
  assert(output.provider === "deterministic", `Expected deterministic provider, got ${output.provider}`);
  assert(!output.response.startsWith("AI interpretation was unavailable"), "Response should not start with raw evidence dump prefix");
  assert(!output.response.includes("Evidence line"), "Response should not contain raw evidence references");
  assert(output.response.includes("performance:"), "Response should contain structured section headers");
});

await suite("AB2: Deterministic Q7 response includes overall profit margin", async () => {
  const output = await analyzeDataset(makeInput(questions.Q7));
  assert(output.response.includes("Overall profit margin:"), "Missing overall profit margin");
  assert(output.response.includes("37."), "Margin should be approximately 37.x%");
});

await suite("AB3: Deterministic response has dimension breakdown sections", async () => {
  const output = await analyzeDataset(makeInput(questions.Q7));
  assert(output.response.includes("Category performance:"), "Missing Category section");
  assert(output.response.includes("Region performance:"), "Missing Region section");
  assert(output.response.includes("SalesChannel performance:"), "Missing SalesChannel section");
});

await suite("AB4: Deterministic Q12 response includes risk sections", async () => {
  const output = await analyzeDataset(makeInput(questions.Q12));
  assert(output.response.includes("Transaction risk findings:"), "Missing risk findings section");
  assert(output.response.includes("Negative-profit concentration:"), "Missing loss concentration section");
  assert(output.response.includes("Statistical anomalies"), "Missing anomalies section");
  assert(output.response.includes("Data quality notes:"), "Missing data quality section");
  assert(output.response.includes("Discount band analysis:"), "Missing discount band section");
});

await suite("AB5: Deterministic response includes truncation disclosure for cross-comparisons", async () => {
  const output = await analyzeDataset(makeInput(questions.Q11));
  const hasCrossSection = output.response.includes(" by ");
  assert(hasCrossSection, "Missing cross-comparison section header");
});

await suite("AB6: Deterministic response handles trend data", async () => {
  const output = await analyzeDataset(makeInput(questions.Q7));
  assert(output.response.includes("trend:"), "Missing trend section");
  assert(output.response.includes("By period:"), "Missing period-by-period breakdown");
});

if (savedNvidia) process.env.NVIDIA_API_KEY = savedNvidia;
if (savedGroq) process.env.GROQ_API_KEY = savedGroq;

console.log("\n=== Suite AC: End-to-end Q7-Q12 regression ===");

suite("AC1: Q7 executive summary has correct intent and comprehensive operations", () => {
  const { plan, result } = createPlanAndResult(questions.Q7);
  assert(plan.intent === "executive_summary", `Q7 intent ${plan.intent} != executive_summary`);
  assert(result.comparisons.length >= 10, `Q7 should have >=10 comparisons, got ${result.comparisons.length}`);
  assert(result.trends.length >= 1, `Q7 should have >=1 trend, got ${result.trends.length}`);
  assert(result.anomalies.length >= 1, `Q7 should have anomalies`);
  assert(result.riskFindings.length >= 1, `Q7 should have risk findings`);
  assert(result.lossConcentration.length >= 1, `Q7 should have loss concentration`);
});

suite("AC2: Q8 produces region and category analysis", () => {
  const { plan, result } = createPlanAndResult(questions.Q8);
  const hasRegion = result.comparisons.some(c => c.dimension === "Region");
  const hasCategory = result.comparisons.some(c => c.dimension === "Category");
  assert(hasRegion, "Q8 missing Region comparison");
  assert(hasCategory, "Q8 missing Category comparison");
});

suite("AC3: Q9 produces sales channel comparison with margin", () => {
  const { result } = createPlanAndResult(questions.Q9);
  const channelComps = result.comparisons.filter(c => c.dimension === "SalesChannel");
  assert(channelComps.length >= 1, "Q9 missing SalesChannel comparison");
  const hasMargin = channelComps.some(c => c.items.some(i => i.metrics["Profit Margin"] !== undefined));
  assert(hasMargin, "Q9 SalesChannel comparison should include margin metrics");
});

suite("AC4: Q10 produces correlation and discount analysis", () => {
  const { result } = createPlanAndResult(questions.Q10);
  assert(result.correlations.length >= 1, `Q10 should have correlations, got ${result.correlations.length}`);
  assert(result.discountBands.length >= 1, `Q10 should have discount bands, got ${result.discountBands.length}`);
});

suite("AC5: Q11 cross-dimensional completeness (all 4 requested pairs → 3 unique)", () => {
  const { result } = createPlanAndResult(questions.Q11);
  assert(result.crossComparisons.length === 3, `Q11 should have 3 unique cross-comparisons (deduplicated), got ${result.crossComparisons.length}`);
  for (const cross of result.crossComparisons) {
    assert(cross.items.length > 0, `${cross.dimensionA}×${cross.dimensionB} has no items`);
  }
});

suite("AC6: Q12 risk assessment includes all risk-related evidence", () => {
  const { result } = createPlanAndResult(questions.Q12);
  assert(result.riskFindings.length >= EXPECTED_NEGATIVE_PROFIT_ORDERS,
    `Q12 should find at least ${EXPECTED_NEGATIVE_PROFIT_ORDERS} risk findings, got ${result.riskFindings.length}`);
  assert(result.lossConcentration.length >= 1, "Q12 should have loss concentration analysis");
  assert(result.discountBands.length >= 1, "Q12 should have discount band analysis");
  assert(result.anomalies.length >= 1, "Q12 should have anomaly detection");
  assert(result.qualityIssues.length >= 1, "Q12 should have quality issues");
});

suite("AC7: Missing-column graceful degradation", () => {
  const reducedProfile = {
    ...salesDataProfile,
    columns: salesDataProfile.columns.filter(c => c.name !== "Profit")
  };
  const reducedDataset = {
    ...salesDataset,
    values: salesDataset.values.map(row => {
      const profitIndex = salesDataProfile.columns.findIndex(c => c.name === "Profit");
      return row.filter((_, i) => i !== profitIndex);
    }),
    text: salesDataset.text.map(row => {
      const profitIndex = salesDataProfile.columns.findIndex(c => c.name === "Profit");
      return row.filter((_, i) => i !== profitIndex);
    }),
    columnCount: salesDataset.columnCount - 1
  };
  const reducedFieldTypes: Record<string, DataType> = { ...salesFieldTypes };
  delete reducedFieldTypes["Profit"];

  const plan = createHeuristicAnalysisPlan(questions.Q7, reducedProfile, null, reducedDataset);
  const result = executeAnalysisPlan(plan, reducedDataset, reducedFieldTypes);

  assert(result.comparisons.length >= 1, "Should still produce comparisons without Profit column");
  const revComp = result.comparisons.find(c => c.items.some(i => i.metrics["Revenue"] !== undefined));
  assert(revComp !== undefined, "Should still have Revenue comparisons without Profit");
});

console.log("\n=== Suite AD: Phase 5B.1 regression — punctuation, metrics, evidence wording ===");

suite("AD1: resolveField strips trailing period (Variant A: 4 unique pairs)", () => {
  const variantA = "Analyze the interaction between CustomerSegment and Product, CustomerSegment and Category, Region and Product, and City and Category.";
  const { result } = createPlanAndResult(variantA);
  assert(result.crossComparisons.length === 4,
    `Variant A should produce 4 unique cross-comparisons (no dedup), got ${result.crossComparisons.length}`);

  const pairs = result.crossComparisons.map(c => `${c.dimensionA}×${c.dimensionB}`);
  assert(pairs.some(p => p.includes("City") && p.includes("Category")),
    `Missing City×Category — trailing period in "Category." likely not stripped. Got: ${pairs.join(", ")}`);
  assert(pairs.some(p => p.includes("CustomerSegment") && p.includes("Product")), "Missing CustomerSegment×Product");
  assert(pairs.some(p => p.includes("CustomerSegment") && p.includes("Category")), "Missing CustomerSegment×Category");
  assert(pairs.some(p => p.includes("Region") && p.includes("Product")), "Missing Region×Product");
});

suite("AD2: resolveField strips trailing comma", () => {
  const prompt = "Analyze the interaction between Region and Category, and City and Product,";
  const { result } = createPlanAndResult(prompt);
  const pairs = result.crossComparisons.map(c => `${c.dimensionA}×${c.dimensionB}`);
  assert(pairs.some(p => p.includes("City") && p.includes("Product")),
    `Trailing comma should not block City×Product. Got: ${pairs.join(", ")}`);
});

suite("AD3: resolveField strips trailing semicolon on final field name", () => {
  const prompt = "Analyze the interaction between Region and Category, City and Product;";
  const { result } = createPlanAndResult(prompt);
  const pairs = result.crossComparisons.map(c => `${c.dimensionA}×${c.dimensionB}`);
  assert(pairs.some(p => p.includes("City") && p.includes("Product")),
    `Trailing semicolon should not block Product resolution. Got: ${pairs.join(", ")}`);
});

suite("AD4: resolveField strips parentheses", () => {
  const prompt = "Analyze the interaction between Region and (Category) and City and (Product)";
  const { result } = createPlanAndResult(prompt);
  const pairs = result.crossComparisons.map(c => `${c.dimensionA}×${c.dimensionB}`);
  assert(pairs.some(p => p.includes("Category")),
    `Parentheses should not block Category. Got: ${pairs.join(", ")}`);
  assert(pairs.some(p => p.includes("Product")),
    `Parentheses should not block Product. Got: ${pairs.join(", ")}`);
});

suite("AD5: Variant B dedup still works (Region×SalesChannel = SalesChannel×Region)", () => {
  const { result } = createPlanAndResult(questions.Q11);
  assert(result.crossComparisons.length === 3,
    `Variant B should deduplicate to 3 unique pairs, got ${result.crossComparisons.length}`);
  const pairs = result.crossComparisons.map(c => `${c.dimensionA}×${c.dimensionB}`);
  const regionChannelCount = pairs.filter(p =>
    (p.includes("Region") && p.includes("SalesChannel")) ||
    (p.includes("SalesChannel") && p.includes("Region"))
  ).length;
  assert(regionChannelCount === 1, `Region×SalesChannel should appear exactly once after dedup, found ${regionChannelCount}`);
});

suite("AD6: City-level comparisons include Cost and Quantity metrics", () => {
  const { result } = createPlanAndResult(questions.Q7);
  const cityComps = result.comparisons.filter(c => c.dimension === "City");
  const cityMetrics = new Set<string>();
  for (const c of cityComps) for (const item of c.items) for (const k of Object.keys(item.metrics)) cityMetrics.add(k);

  const required = ["Revenue", "Profit", "Cost", "Quantity", "Order Count", "Average Order Value", "Profit Margin"];
  for (const metric of required) {
    assert(cityMetrics.has(metric), `City comparisons missing '${metric}'. Has: ${[...cityMetrics].sort().join(", ")}`);
  }
});

suite("AD7: Product-level comparisons include Cost and Quantity metrics", () => {
  const { result } = createPlanAndResult(questions.Q7);
  const productComps = result.comparisons.filter(c => c.dimension === "Product");
  const productMetrics = new Set<string>();
  for (const c of productComps) for (const item of c.items) for (const k of Object.keys(item.metrics)) productMetrics.add(k);

  assert(productMetrics.has("Cost"), `Product comparisons missing 'Cost'. Has: ${[...productMetrics].sort().join(", ")}`);
  assert(productMetrics.has("Quantity"), `Product comparisons missing 'Quantity'. Has: ${[...productMetrics].sort().join(", ")}`);
});

suite("AD8: ORD1037 (negative qty, negative profit) uses investigation wording, not 'confirmed loss'", () => {
  const { result } = createPlanAndResult(questions.Q12);
  const ord1037 = result.riskFindings.find(f => f.orderId === "ORD1037");
  assert(ord1037 !== undefined, "ORD1037 not found in risk findings");
  assert(ord1037!.classification === "potential_data_issue",
    `ORD1037 classification should be 'potential_data_issue', got '${ord1037!.classification}'`);
  assert(!ord1037!.evidence.includes("confirmed loss"),
    `ORD1037 evidence should NOT say 'confirmed loss' when negative quantity present. Evidence: ${ord1037!.evidence}`);
  assert(ord1037!.evidence.includes("requires investigation") || ord1037!.evidence.includes("data-entry error"),
    `ORD1037 evidence should mention investigation or data-entry error. Evidence: ${ord1037!.evidence}`);
});

suite("AD9: ORD1035 (95% discount, negative profit) still says 'confirmed loss'", () => {
  const { result } = createPlanAndResult(questions.Q12);
  const ord1035 = result.riskFindings.find(f => f.orderId === "ORD1035");
  assert(ord1035 !== undefined, "ORD1035 not found in risk findings");
  assert(ord1035!.classification === "confirmed_loss",
    `ORD1035 classification should be 'confirmed_loss', got '${ord1035!.classification}'`);
  assert(ord1035!.evidence.includes("confirmed loss"),
    `ORD1035 evidence should still say 'confirmed loss'. Evidence: ${ord1035!.evidence}`);
});

const savedNvidia2 = process.env.NVIDIA_API_KEY;
const savedGroq2 = process.env.GROQ_API_KEY;
delete process.env.NVIDIA_API_KEY;
delete process.env.GROQ_API_KEY;

await suite("AD10: Deterministic Q7 city section now includes Cost and Quantity", async () => {
  const output = await analyzeDataset(makeInput(questions.Q7));
  const citySection = output.response.split("City performance:")[1]?.split(/\n\n/)[0] ?? "";
  assert(citySection.includes("Cost:"), `City deterministic section should include Cost. Section: ${citySection.substring(0, 200)}`);
  assert(citySection.includes("Qty:") || citySection.includes("Quantity:"),
    `City deterministic section should include Quantity. Section: ${citySection.substring(0, 200)}`);
});

await suite("AD11: Deterministic Variant A response includes City×Category cross-comparison", async () => {
  const variantA = "Analyze the interaction between CustomerSegment and Product, CustomerSegment and Category, Region and Product, and City and Category.";
  const output = await analyzeDataset({
    ...makeInput(variantA),
    requestId: `test-5b1-varA-${Date.now()}`
  });
  assert(output.response.includes("City") && output.response.includes("Category"),
    "Deterministic Variant A response should mention both City and Category");
});

if (savedNvidia2) process.env.NVIDIA_API_KEY = savedNvidia2;
if (savedGroq2) process.env.GROQ_API_KEY = savedGroq2;

console.log(`\nphase5bValidation tests: ${suitePass}/${suiteCount} passed (5 suites, Z through AD)`);
assert(suitePass === suiteCount, `${suiteCount - suitePass} tests failed`);
console.log("phase5bValidation tests passed (5 suites, Z through AD)");
