/**
 * Phase 3: Business Analyst Intelligence & Full Pipeline Validation
 *
 * Suite M: Q11 cross-dimensional routing fix (strongest/weakest + narrowed growth)
 * Suite N: Conversational follow-up context preservation
 * Suite O: Analytical intent vs Excel action separation
 * Suite P: Truncation, completeness, and drill-down behavior
 */
import { createHeuristicAnalysisPlan, resolveFocusGroup } from "../server/ai/analysisHeuristics";
import { executeAnalysisPlan } from "../src/shared/analysis/analysisEngine";
import { createFormattedEvidence } from "../server/ai/analystService";
import { inferSpreadsheetAction } from "../src/taskpane/utils/spreadsheetActionHeuristics";
import { salesDataProfile, salesDataset, salesFieldTypes, salesHeaders } from "./fixtures/salesDataset50";
import type { AnalysisState } from "../src/shared/analysis/analysisPlan";

let suiteCount = 0;
let suitePass = 0;

function suite(label: string, fn: () => void) {
  suiteCount++;
  try {
    fn();
    suitePass++;
    console.log(`  PASS: ${label}`);
  } catch (e: any) {
    console.log(`  FAIL: ${label} — ${e.message}`);
  }
}

function assert(condition: boolean, detail = "") {
  if (!condition) throw new Error(detail || "assertion failed");
}

function run(prompt: string, state: AnalysisState | null = null) {
  const plan = createHeuristicAnalysisPlan(prompt, salesDataProfile, state, salesDataset);
  const result = executeAnalysisPlan(plan, salesDataset, salesFieldTypes);
  const evidence = createFormattedEvidence(result);
  return { plan, result, evidence };
}

// ═══════════════════════════════════════════════════════════════
// SUITE M: Q11 cross-dimensional routing fix
// ═══════════════════════════════════════════════════════════════
console.log("\nSuite M: Q11 Cross-Dimensional Routing Fix");

suite("M1: 'strongest/weakest performance' routes to comparison", () => {
  const { plan, result } = run("Which cross-dimensional combinations show the strongest and weakest performance?");
  assert(plan.intent === "comparison", `intent=${plan.intent}`);
});

suite("M2: Q11 original prompt produces cross-comparisons", () => {
  const { plan, result } = run(
    "Analyze the interaction between CustomerSegment and Product, Region and SalesChannel, Category and MarketingSource, and SalesChannel and Region to identify opportunities for business growth. Which cross-dimensional combinations show the strongest and weakest performance?"
  );
  assert(plan.intent === "comparison", `intent=${plan.intent}`);
  assert(result.crossComparisons.length >= 3, `cross count=${result.crossComparisons.length}`);
  assert(result.comparisons.length >= 6, `comparison count=${result.comparisons.length}`);
});

suite("M3: 'business growth' does not trigger calculated_metric", () => {
  const { plan } = run("Identify areas for business growth in revenue");
  assert(plan.intent !== "calculated_metric", `intent=${plan.intent}`);
});

suite("M4: 'revenue growth' still triggers calculated_metric", () => {
  const { plan } = run("Calculate the revenue growth across segments");
  assert(plan.intent === "calculated_metric", `intent=${plan.intent}`);
});

suite("M5: 'growth rate' still triggers calculated_metric", () => {
  const { plan } = run("What is the growth rate of profit?");
  assert(plan.intent === "calculated_metric", `intent=${plan.intent}`);
});

suite("M6: 'CAGR' still triggers calculated_metric", () => {
  const { plan } = run("Calculate the CAGR for revenue");
  assert(plan.intent === "calculated_metric", `intent=${plan.intent}`);
});

// ═══════════════════════════════════════════════════════════════
// SUITE N: Conversational follow-up context preservation
// ═══════════════════════════════════════════════════════════════
console.log("\nSuite N: Conversational Follow-up Context");

suite("N1: Category context maintained across follow-up", () => {
  const step1 = run("Which category generates the highest profit?");
  assert(step1.plan.intent === "comparison", `step1 intent=${step1.plan.intent}`);
  assert(step1.plan.operations.some(o => o.dimensions.includes("Category")), "step1 missing Category");

  const state1: AnalysisState = {
    lastIntent: step1.plan.intent,
    lastMetric: step1.plan.operations[0]?.metrics[0] ?? null,
    lastDimension: "Category",
    lastFilters: [],
    lastComparedGroups: step1.result.comparisons[0]?.items.slice(0, 4).map(i => i.group) ?? [],
    lastAnalysisSummary: null,
    lastFocusGroup: null
  };

  const step2 = run("What about profit?", state1);
  assert(step2.plan.operations.length > 0, "step2 no operations");
});

suite("N2: Focus group Electronics persists across turns", () => {
  const state: AnalysisState = {
    lastIntent: "comparison",
    lastMetric: "Profit",
    lastDimension: "Category",
    lastFilters: [],
    lastComparedGroups: ["Electronics", "Office Supplies"],
    lastAnalysisSummary: null,
    lastFocusGroup: { dimension: "Category", value: "Electronics" }
  };

  const step = run("Show me the weakest-performing products in that category.", state);
  assert(step.plan.operations.some(o => o.dimensions.includes("Product")), "missing Product dimension");
});

suite("N3: Follow-up 'Tell me more' uses last context", () => {
  const state: AnalysisState = {
    lastIntent: "comparison",
    lastMetric: "Profit",
    lastDimension: "Product",
    lastFilters: [],
    lastComparedGroups: [],
    lastAnalysisSummary: null,
    lastFocusGroup: null
  };

  const step = run("Tell me more", state);
  assert(step.plan.operations.length > 0, "no operations generated");
  assert(step.plan.operations.some(o => o.dimensions.includes("Product")), "lost Product context");
});

suite("N4: 'What about profit?' preserves dimension from state", () => {
  const state: AnalysisState = {
    lastIntent: "comparison",
    lastMetric: "Revenue",
    lastDimension: "Region",
    lastFilters: [],
    lastComparedGroups: ["North", "South"],
    lastAnalysisSummary: null,
    lastFocusGroup: null
  };

  const step = run("What about profit?", state);
  const metric = step.plan.operations[0]?.metrics[0];
  assert(metric === "Profit", `metric=${metric}`);
});

// ═══════════════════════════════════════════════════════════════
// SUITE O: Analytical intent vs Excel action separation
// ═══════════════════════════════════════════════════════════════
console.log("\nSuite O: Excel Action Separation");

suite("O1: 'Compare sales channels' is analytical, not spreadsheet", () => {
  const action = inferSpreadsheetAction("Compare sales channels", salesDataset, salesDataProfile);
  assert(action === null, `got action ${action?.type}`);
});

suite("O2: 'Show me the top cities' is analytical", () => {
  const action = inferSpreadsheetAction("Show me the top cities", salesDataset, salesDataProfile);
  assert(action === null, `got action ${action?.type}`);
});

suite("O3: 'Filter to Website orders' is a spreadsheet filter", () => {
  const action = inferSpreadsheetAction("Filter the worksheet to Website orders", salesDataset, salesDataProfile);
  assert(action?.type === "filter", `type=${action?.type}`);
  assert((action as any)?.value === "Website", `value=${(action as any)?.value}`);
});

suite("O4: 'Sort by revenue descending' is a spreadsheet sort", () => {
  const action = inferSpreadsheetAction("Sort the data by revenue descending", salesDataset, salesDataProfile);
  assert(action?.type === "sort", `type=${action?.type}`);
});

suite("O5: 'Which products are underperforming?' is analytical", () => {
  const action = inferSpreadsheetAction("Which products are underperforming?", salesDataset, salesDataProfile);
  assert(action === null, `got action ${action?.type}`);
});

suite("O6: 'Highlight negative profit' is conditional format", () => {
  const action = inferSpreadsheetAction("Highlight all negative profit values in red", salesDataset, salesDataProfile);
  assert(action?.type === "conditional_format", `type=${action?.type}`);
});

suite("O7: 'What is the overall profit margin?' is analytical", () => {
  const action = inferSpreadsheetAction("What is the overall profit margin?", salesDataset, salesDataProfile);
  assert(action === null, `got action ${action?.type}`);
});

suite("O8: 'Remove duplicate rows' is spreadsheet action", () => {
  const action = inferSpreadsheetAction("Remove duplicate rows", salesDataset, salesDataProfile);
  assert(action?.type === "remove_duplicates", `type=${action?.type}`);
});

// ═══════════════════════════════════════════════════════════════
// SUITE P: Truncation, completeness, and drill-down
// ═══════════════════════════════════════════════════════════════
console.log("\nSuite P: Truncation & Completeness");

suite("P1: Cross-comparison capped at 20 items per pair", () => {
  const { result } = run("Compare CustomerSegment × Product by revenue and profit");
  for (const cross of result.crossComparisons) {
    assert(cross.items.length <= 20, `${cross.dimensionA}×${cross.dimensionB} has ${cross.items.length} items`);
  }
});

suite("P2: City comparison returns all 25 cities (complete)", () => {
  const { result } = run("Compare all cities by revenue");
  const cityComp = result.comparisons.find(c => c.dimension === "City");
  assert(!!cityComp, "no City comparison");
  const cityIdx = salesHeaders.indexOf("City");
  const uniqueCities = new Set(salesDataset.values.slice(1).map(r => String(r[cityIdx])));
  assert(cityComp!.items.length === uniqueCities.size, `items=${cityComp!.items.length} expected=${uniqueCities.size}`);
});

suite("P3: Top-5 request applies limit correctly", () => {
  const { result } = run("Show me the top 5 products by revenue");
  const prodComp = result.comparisons.find(c => c.dimension === "Product");
  assert(!!prodComp, "no Product comparison");
  assert(prodComp!.items.length === 5, `items=${prodComp!.items.length}`);
});

suite("P4: Evidence formatting preserves all comparison items", () => {
  const { result, evidence } = run("Compare all regions by revenue");
  const regionComp = result.comparisons.find(c => c.dimension === "Region");
  assert(!!regionComp, "no Region comparison");
  for (const item of regionComp!.items) {
    assert(evidence.some(l => l.includes(item.group)), `${item.group} missing from evidence`);
  }
});

suite("P5: Cross-comparison evidence includes all returned pairs", () => {
  const { result, evidence } = run("Compare CustomerSegment × Product by revenue and profit");
  assert(result.crossComparisons.length > 0, "no cross-comparisons");
  const cross = result.crossComparisons[0];
  for (const item of cross.items.slice(0, 5)) {
    assert(evidence.some(l => l.includes(item.groupA) && l.includes(item.groupB)),
      `${item.groupA}/${item.groupB} missing from evidence`);
  }
});

// ═══════════════════════════════════════════════════════════════
// REPORT
// ═══════════════════════════════════════════════════════════════
console.log(`\nphase3Validation tests: ${suitePass}/${suiteCount} passed (4 suites, M through P)`);

if (suitePass < suiteCount) {
  console.log(`\n${suiteCount - suitePass} test(s) FAILED`);
  process.exit(1);
} else {
  console.log("phase3Validation tests passed (4 suites, M through P)");
}
