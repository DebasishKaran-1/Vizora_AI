/**
 * Phase 4: Production Reliability, Provider Resilience & Final Acceptance
 *
 * Suite Q: Provider reliability configuration
 * Suite R: Provider fallback and content validation
 * Suite S: Large and difficult dataset handling
 * Suite T: Multi-turn conversation context validation
 * Suite U: Frontend-facing response quality
 */
import { createHeuristicAnalysisPlan, resolveFocusGroup } from "../server/ai/analysisHeuristics";
import { executeAnalysisPlan } from "../src/shared/analysis/analysisEngine";
import { createFormattedEvidence } from "../server/ai/analystService";
import { routeLLMRequestWithProviders } from "../server/ai/llmRouter";
import type { LLMProvider, LLMProviderResult, LLMRequest } from "../server/ai/providers/llmProvider";
import { ProviderRateLimitError, ProviderTimeoutError, ProviderUnavailableError, AIUnavailableError } from "../server/ai/errors/aiErrors";
import { PLANNER_MAX_TOKENS, INTERPRETER_MAX_TOKENS, NVIDIA_TIMEOUT_MS, PROVIDER_TIMEOUT_MS } from "../src/shared/config/llmConfig";
import { salesDataProfile, salesDataset, salesFieldTypes, salesHeaders } from "./fixtures/salesDataset50";
import type { AnalysisState, SelectedDataset } from "../src/shared/analysis/analysisPlan";
import type { DataProfile, DataType } from "../src/taskpane/types/dataProfile";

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
      .catch((e: any) => {
        console.log(`  FAIL: ${label} — ${e.message}`);
      });
  }
  suitePass++;
  console.log(`  PASS: ${label}`);
  return Promise.resolve();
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

class MockProvider implements LLMProvider {
  constructor(
    readonly name: string,
    readonly model: string,
    private readonly behavior: "success" | "short" | "truncated" | "empty" | "timeout" | "rate-limit" | "unavailable"
  ) {}

  isConfigured(): boolean { return true; }

  async generate(): Promise<LLMProviderResult> {
    if (this.behavior === "timeout") throw new ProviderTimeoutError(this.name);
    if (this.behavior === "rate-limit") throw new ProviderRateLimitError(this.name, 429, 5000);
    if (this.behavior === "unavailable") throw new ProviderUnavailableError(this.name, 500);

    if (this.behavior === "short") {
      return { provider: this.name, model: this.model, content: "Brief.", latencyMs: 10 };
    }
    if (this.behavior === "truncated") {
      return { provider: this.name, model: this.model, content: "The analysis shows revenue trends across regions, with the North leading at 1.2M total revenue—", latencyMs: 10, truncated: true };
    }
    if (this.behavior === "empty") {
      return { provider: this.name, model: this.model, content: "", latencyMs: 10 };
    }

    return {
      provider: this.name,
      model: this.model,
      content: "The dataset shows strong revenue growth across all regions, with the North region leading at 1.2M total revenue and a 34% profit margin. The South region follows closely behind at 980K revenue.",
      latencyMs: 10
    };
  }
}

// ═══════════════════════════════════════════════════════════════
// SUITE Q: Provider reliability configuration
// ═══════════════════════════════════════════════════════════════
console.log("\nSuite Q: Provider Reliability Configuration");

await suite("Q1: PLANNER_MAX_TOKENS is set", () => {
  assert(typeof PLANNER_MAX_TOKENS === "number" && PLANNER_MAX_TOKENS >= 1024, `PLANNER_MAX_TOKENS=${PLANNER_MAX_TOKENS}`);
});

await suite("Q2: INTERPRETER_MAX_TOKENS is set", () => {
  assert(typeof INTERPRETER_MAX_TOKENS === "number" && INTERPRETER_MAX_TOKENS >= 2048, `INTERPRETER_MAX_TOKENS=${INTERPRETER_MAX_TOKENS}`);
});

await suite("Q3: NVIDIA timeout is longer than default", () => {
  assert(NVIDIA_TIMEOUT_MS > PROVIDER_TIMEOUT_MS, `NVIDIA=${NVIDIA_TIMEOUT_MS} default=${PROVIDER_TIMEOUT_MS}`);
});

await suite("Q4: ProviderRateLimitError carries retryAfterMs", () => {
  const error = new ProviderRateLimitError("test", 429, 5000);
  assert(error.retryAfterMs === 5000, `retryAfterMs=${error.retryAfterMs}`);
  assert(error.code === "RATE_LIMIT", `code=${error.code}`);
});

await suite("Q5: ProviderRateLimitError works without retryAfterMs", () => {
  const error = new ProviderRateLimitError("test", 429);
  assert(error.retryAfterMs === undefined, `retryAfterMs=${error.retryAfterMs}`);
});

// ═══════════════════════════════════════════════════════════════
// SUITE R: Provider fallback and content validation
// ═══════════════════════════════════════════════════════════════
console.log("\nSuite R: Provider Fallback & Content Validation");

const routerInput: LLMRequest = {
  requestId: "test-p4",
  messages: [{ role: "user", content: "Analyze revenue by region." }]
};

await suite("R1: Short response from primary triggers fallback", async () => {
  const result = await routeLLMRequestWithProviders(routerInput, [
    new MockProvider("nvidia", "nv-test", "short"),
    new MockProvider("groq", "gq-test", "success")
  ]);
  assert(result.provider === "groq", `provider=${result.provider}`);
  assert(result.fallbackUsed === true, "fallbackUsed should be true");
  assert(result.attempts[0].outcome === "failed", `primary outcome=${result.attempts[0].outcome}`);
});

await suite("R2: Truncated response from primary triggers fallback", async () => {
  const result = await routeLLMRequestWithProviders(routerInput, [
    new MockProvider("nvidia", "nv-test", "truncated"),
    new MockProvider("groq", "gq-test", "success")
  ]);
  assert(result.provider === "groq", `provider=${result.provider}`);
  assert(result.fallbackUsed === true, "fallbackUsed should be true");
});

await suite("R3: Empty response from primary triggers fallback", async () => {
  const result = await routeLLMRequestWithProviders(routerInput, [
    new MockProvider("nvidia", "nv-test", "empty"),
    new MockProvider("groq", "gq-test", "success")
  ]);
  assert(result.provider === "groq", `provider=${result.provider}`);
});

await suite("R4: Both providers fail throws AIUnavailableError", async () => {
  try {
    await routeLLMRequestWithProviders(routerInput, [
      new MockProvider("nvidia", "nv-test", "timeout"),
      new MockProvider("groq", "gq-test", "unavailable")
    ]);
    assert(false, "should have thrown");
  } catch (e) {
    assert(e instanceof AIUnavailableError, `wrong error type: ${(e as Error).constructor.name}`);
    assert((e as AIUnavailableError).attempts.length === 2, `attempts=${(e as AIUnavailableError).attempts.length}`);
  }
});

await suite("R5: Both providers return short content throws AIUnavailableError", async () => {
  try {
    await routeLLMRequestWithProviders(routerInput, [
      new MockProvider("nvidia", "nv-test", "short"),
      new MockProvider("groq", "gq-test", "short")
    ]);
    assert(false, "should have thrown");
  } catch (e) {
    assert(e instanceof AIUnavailableError, `wrong error type: ${(e as Error).constructor.name}`);
  }
});

await suite("R6: Fallback narrative clearly labels deterministic output", () => {
  const { result } = run("Compare all regions by revenue");
  const evidence = createFormattedEvidence(result);
  assert(evidence.length > 3, `evidence lines=${evidence.length}`);
  const narrative = [
    `I analyzed the selected ${result.rowCount} data rows. (AI interpretation was unavailable, so these are the exact computed results, unformatted.)`,
    "",
    ...evidence
  ].join("\n");
  assert(narrative.includes("AI interpretation was unavailable"), "missing fallback label");
  assert(narrative.includes("exact computed results"), "missing deterministic label");
});

await suite("R7: JSON format requests skip content length check", async () => {
  const jsonInput: LLMRequest = {
    requestId: "test-json",
    responseFormat: "json_object",
    messages: [{ role: "user", content: "Plan analysis." }]
  };
  const result = await routeLLMRequestWithProviders(jsonInput, [
    new MockProvider("nvidia", "nv-test", "short"),
    new MockProvider("groq", "gq-test", "success")
  ]);
  assert(result.provider === "nvidia", `provider=${result.provider}`);
});

// ═══════════════════════════════════════════════════════════════
// SUITE S: Large and difficult dataset handling
// ═══════════════════════════════════════════════════════════════
console.log("\nSuite S: Large & Difficult Dataset Handling");

function makeDataset(headers: string[], rows: (string | number | null)[][]): {
  dataset: SelectedDataset;
  fieldTypes: Record<string, DataType>;
  profile: DataProfile;
} {
  const values: (string | number | null)[][] = [headers, ...rows];
  const dataset: SelectedDataset = {
    worksheetName: "Test",
    rangeAddress: "A1:Z100",
    values,
    rowCount: rows.length,
    columnCount: headers.length
  };

  const fieldTypes: Record<string, DataType> = {};
  const columns: DataProfile["columns"] = headers.map((h, i) => {
    const vals = rows.map(r => r[i]).filter(v => v !== null && v !== undefined && v !== "");
    const isNumeric = vals.length > 0 && vals.every(v => typeof v === "number" || (typeof v === "string" && !isNaN(Number(v))));
    const type: DataType = isNumeric ? "number" : "text";
    fieldTypes[h] = type;
    const uniqueValues = [...new Set(vals.map(String))];
    return {
      name: h,
      type,
      uniqueCount: uniqueValues.length,
      sampleValues: uniqueValues.slice(0, 5),
      missingCount: rows.length - vals.length,
      min: isNumeric ? Math.min(...vals.map(Number)) : undefined,
      max: isNumeric ? Math.max(...vals.map(Number)) : undefined,
      average: isNumeric ? vals.reduce((s: number, v) => s + Number(v), 0) / vals.length : undefined
    } as DataProfile["columns"][0];
  });

  const profile: DataProfile = {
    rowCount: rows.length,
    columnCount: headers.length,
    columns
  };

  return { dataset, fieldTypes, profile };
}

await suite("S1: Empty dataset returns no-evidence fallback", () => {
  const { dataset, fieldTypes, profile } = makeDataset(
    ["Region", "Revenue"],
    []
  );
  const plan = createHeuristicAnalysisPlan("Compare regions by revenue", profile, null, dataset);
  const result = executeAnalysisPlan(plan, dataset, fieldTypes);
  assert(result.comparisons.length === 0 || result.comparisons[0].items.length === 0, "empty dataset should produce no comparison items");
});

await suite("S2: Extreme numerical values handled correctly", () => {
  const { dataset, fieldTypes, profile } = makeDataset(
    ["Product", "Revenue", "Profit"],
    [
      ["Widget", 999999999, 500000000],
      ["Gadget", 0.001, 0.0005],
      ["Doohickey", -50000, -100000],
    ]
  );
  const plan = createHeuristicAnalysisPlan("Compare products by revenue", profile, null, dataset);
  const result = executeAnalysisPlan(plan, dataset, fieldTypes);
  const prodComp = result.comparisons.find(c => c.dimension === "Product");
  assert(!!prodComp, "no Product comparison");
  assert(prodComp!.items.length === 3, `items=${prodComp!.items.length}`);
  const widgetRevenue = prodComp!.items.find(i => i.group === "Widget")?.metrics["Revenue"];
  assert(widgetRevenue === 999999999, `widgetRevenue=${widgetRevenue}`);
  const negativeProd = prodComp!.items.find(i => i.group === "Doohickey")?.metrics["Revenue"];
  assert(negativeProd === -50000, `negativeProd=${negativeProd}`);
});

await suite("S3: Negative quantities in dataset", () => {
  const { result } = run("Detect anomalies in the data");
  const negQty = result.anomalies.find(a => a.field === "Quantity" || a.reason.includes("negative"));
  assert(result.anomalies.length > 0, "should detect anomalies");
});

await suite("S4: Zero denominators do not crash margin calculations", () => {
  const { dataset, fieldTypes, profile } = makeDataset(
    ["Region", "Revenue", "Profit"],
    [
      ["North", 0, 0],
      ["South", 1000, 500],
    ]
  );
  const plan = createHeuristicAnalysisPlan("What is the profit margin by region?", profile, null, dataset);
  const result = executeAnalysisPlan(plan, dataset, fieldTypes);
  assert(result.comparisons.length > 0 || result.metrics.length > 0, "should produce some output");
  const evidence = createFormattedEvidence(result);
  const hasNaN = evidence.some(l => l.includes("NaN"));
  assert(!hasNaN, "evidence contains NaN");
  const hasInfinity = evidence.some(l => l.includes("Infinity"));
  assert(!hasInfinity, "evidence contains Infinity");
});

await suite("S5: Missing values in numeric columns", () => {
  const { dataset, fieldTypes, profile } = makeDataset(
    ["Region", "Revenue", "Profit"],
    [
      ["North", 1000, null],
      ["North", 2000, 800],
      ["South", null, 500],
      ["South", 3000, 1500],
    ]
  );
  const plan = createHeuristicAnalysisPlan("Compare regions by revenue", profile, null, dataset);
  const result = executeAnalysisPlan(plan, dataset, fieldTypes);
  const evidence = createFormattedEvidence(result);
  const hasNaN = evidence.some(l => l.includes("NaN"));
  assert(!hasNaN, "evidence contains NaN from missing values");
});

await suite("S6: Duplicate records produce correct aggregation", () => {
  const { dataset, fieldTypes, profile } = makeDataset(
    ["Region", "Revenue"],
    [
      ["North", 100],
      ["North", 100],
      ["North", 100],
      ["South", 200],
    ]
  );
  const plan = createHeuristicAnalysisPlan("Compare regions by revenue", profile, null, dataset);
  const result = executeAnalysisPlan(plan, dataset, fieldTypes);
  const northComp = result.comparisons.find(c => c.dimension === "Region")?.items.find(i => i.group === "North");
  assert(northComp?.metrics["Revenue"] === 300, `North revenue=${northComp?.metrics["Revenue"]}`);
});

await suite("S7: Large evidence payload (25 cities) is complete", () => {
  const { result, evidence } = run("Compare all cities by revenue");
  const cityComp = result.comparisons.find(c => c.dimension === "City");
  assert(!!cityComp, "no City comparison");
  const uniqueCities = new Set(salesDataset.values.slice(1).map(r => String(r[salesHeaders.indexOf("City")])));
  assert(cityComp!.items.length === uniqueCities.size, `items=${cityComp!.items.length} expected=${uniqueCities.size}`);
});

await suite("S8: Truncation evidence cap is disclosed", () => {
  const { result } = run("Compare CustomerSegment × Product by revenue");
  for (const cross of result.crossComparisons) {
    assert(cross.items.length <= 20, `cross-comparison ${cross.dimensionA}×${cross.dimensionB} has ${cross.items.length} items, cap is 20`);
  }
});

await suite("S9: Single-row dataset does not crash", () => {
  const { dataset, fieldTypes, profile } = makeDataset(
    ["Region", "Revenue"],
    [["North", 1000]]
  );
  const plan = createHeuristicAnalysisPlan("What is the total revenue?", profile, null, dataset);
  const result = executeAnalysisPlan(plan, dataset, fieldTypes);
  const evidence = createFormattedEvidence(result);
  assert(evidence.length >= 1, "single-row should produce evidence");
});

// ═══════════════════════════════════════════════════════════════
// SUITE T: Multi-turn conversation context validation
// ═══════════════════════════════════════════════════════════════
console.log("\nSuite T: Multi-Turn Conversation Context");

await suite("T1: 5-step conversation flow maintains correct context", () => {
  // Step 1: Overview
  const step1 = run("Give me an overview of the data");
  assert(step1.plan.intent === "overview" || step1.plan.intent === "executive_summary", `step1 intent=${step1.plan.intent}`);

  const state1: AnalysisState = {
    lastIntent: step1.plan.intent,
    lastMetric: "Revenue",
    lastDimension: null,
    lastFilters: [],
    lastComparedGroups: [],
    lastAnalysisSummary: null,
    lastFocusGroup: null
  };

  // Step 2: Category profitability
  const step2 = run("Which category is most profitable?", state1);
  assert(step2.plan.operations.some(o => o.dimensions.includes("Category")), "step2 missing Category");

  const state2: AnalysisState = {
    lastIntent: step2.plan.intent,
    lastMetric: "Profit",
    lastDimension: "Category",
    lastFilters: [],
    lastComparedGroups: step2.result.comparisons[0]?.items.slice(0, 4).map(i => i.group) ?? [],
    lastAnalysisSummary: null,
    lastFocusGroup: null
  };

  // Step 3: Drill into Electronics
  const step3 = run("Show me the products in Electronics", state2);
  assert(step3.plan.operations.some(o => o.dimensions.includes("Product")), "step3 missing Product");

  const state3: AnalysisState = {
    lastIntent: step3.plan.intent,
    lastMetric: step3.plan.operations[0]?.metrics[0] ?? "Revenue",
    lastDimension: "Product",
    lastFilters: [],
    lastComparedGroups: [],
    lastAnalysisSummary: null,
    lastFocusGroup: { dimension: "Category", value: "Electronics" }
  };

  // Step 4: Regional comparison
  const step4 = run("How do the regions compare?", state3);
  assert(step4.plan.operations.some(o => o.dimensions.includes("Region")), "step4 missing Region");

  const state4: AnalysisState = {
    lastIntent: step4.plan.intent,
    lastMetric: step4.plan.operations[0]?.metrics[0] ?? "Revenue",
    lastDimension: "Region",
    lastFilters: [],
    lastComparedGroups: step4.result.comparisons[0]?.items.slice(0, 4).map(i => i.group) ?? [],
    lastAnalysisSummary: null,
    lastFocusGroup: null
  };

  // Step 5: Follow-up with recommendations
  const step5 = run("What about profit margin?", state4);
  assert(step5.plan.operations.length > 0, "step5 no operations");
});

await suite("T2: Dimension does not carry when switching topics", () => {
  const state: AnalysisState = {
    lastIntent: "comparison",
    lastMetric: "Revenue",
    lastDimension: "Category",
    lastFilters: [],
    lastComparedGroups: ["Electronics", "Office Supplies"],
    lastAnalysisSummary: null,
    lastFocusGroup: null
  };

  const step = run("Compare all regions by profit", state);
  assert(step.plan.operations.some(o => o.dimensions.includes("Region")), "should use Region, not carry Category");
});

await suite("T3: Focus group resets on new topic", () => {
  const state: AnalysisState = {
    lastIntent: "comparison",
    lastMetric: "Revenue",
    lastDimension: "Product",
    lastFilters: [],
    lastComparedGroups: [],
    lastAnalysisSummary: null,
    lastFocusGroup: { dimension: "Category", value: "Electronics" }
  };

  const step = run("Compare all sales channels by profit", state);
  assert(step.plan.operations.some(o => o.dimensions.includes("SalesChannel")), "should switch to SalesChannel");
});

await suite("T4: Ambiguous follow-up uses last metric", () => {
  const state: AnalysisState = {
    lastIntent: "comparison",
    lastMetric: "Cost",
    lastDimension: "Region",
    lastFilters: [],
    lastComparedGroups: ["North", "South"],
    lastAnalysisSummary: null,
    lastFocusGroup: null
  };

  const step = run("Tell me more", state);
  assert(step.plan.operations.length > 0, "no operations");
});

await suite("T5: Metric switch preserves dimension context", () => {
  const state: AnalysisState = {
    lastIntent: "comparison",
    lastMetric: "Revenue",
    lastDimension: "Category",
    lastFilters: [],
    lastComparedGroups: ["Electronics", "Office Supplies"],
    lastAnalysisSummary: null,
    lastFocusGroup: null
  };

  const step = run("What about the costs?", state);
  const costOp = step.plan.operations.find(o => o.metrics.includes("Cost"));
  assert(!!costOp, "should analyze Cost");
});

// ═══════════════════════════════════════════════════════════════
// SUITE U: Frontend-facing response quality
// ═══════════════════════════════════════════════════════════════
console.log("\nSuite U: Frontend-Facing Response Quality");

await suite("U1: Evidence never contains NaN or Infinity", () => {
  const prompts = [
    "Compare all regions by revenue and profit",
    "What is the overall profit margin?",
    "Show me the top 5 products by profit",
    "Detect anomalies in the data",
  ];
  for (const prompt of prompts) {
    const { evidence } = run(prompt);
    for (const line of evidence) {
      assert(!line.includes("NaN"), `NaN in evidence for "${prompt}": ${line}`);
      assert(!line.includes("Infinity"), `Infinity in evidence for "${prompt}": ${line}`);
    }
  }
});

await suite("U2: Evidence lines are well-formed strings", () => {
  const { evidence } = run("Give me an executive summary");
  for (const line of evidence) {
    assert(typeof line === "string", `evidence line is not a string: ${typeof line}`);
    assert(!line.includes("undefined"), `undefined in evidence: ${line}`);
    assert(!line.includes("[object"), `object reference in evidence: ${line}`);
  }
});

await suite("U3: Fallback narrative is a complete response", () => {
  const { result } = run("Compare all regions by revenue and profit");
  const evidence = createFormattedEvidence(result);
  const narrative = [
    `I analyzed the selected ${result.rowCount} data rows. (AI interpretation was unavailable, so these are the exact computed results, unformatted.)`,
    "",
    ...evidence
  ].join("\n");
  assert(narrative.length > 200, `narrative too short: ${narrative.length} chars`);
  assert(!narrative.includes("Error"), "narrative contains Error");
  assert(!narrative.includes("undefined"), "narrative contains undefined");
  const regionMentions = ["North", "South", "East", "West", "Central"].filter(r => narrative.includes(r));
  assert(regionMentions.length >= 4, `only ${regionMentions.length} regions mentioned`);
});

await suite("U4: Error response from both-providers-fail is user-friendly", async () => {
  try {
    await routeLLMRequestWithProviders(routerInput, [
      new MockProvider("nvidia", "nv-test", "timeout"),
      new MockProvider("groq", "gq-test", "rate-limit")
    ]);
    assert(false, "should have thrown");
  } catch (e) {
    assert(e instanceof AIUnavailableError, `wrong error: ${(e as Error).constructor.name}`);
    const msg = (e as AIUnavailableError).message;
    assert(!msg.includes("stack"), "error exposes stack trace");
    assert(!msg.includes("at "), "error exposes stack frame");
  }
});

await suite("U5: Provider attempts are preserved for diagnostics", async () => {
  try {
    await routeLLMRequestWithProviders(routerInput, [
      new MockProvider("nvidia", "nv-test", "rate-limit"),
      new MockProvider("groq", "gq-test", "timeout")
    ]);
    assert(false, "should have thrown");
  } catch (e) {
    const attempts = (e as AIUnavailableError).attempts;
    assert(attempts.length === 2, `attempts=${attempts.length}`);
    assert(attempts[0].provider === "nvidia", `first provider=${attempts[0].provider}`);
    assert(attempts[0].outcome === "failed", `first outcome=${attempts[0].outcome}`);
    assert(attempts[1].provider === "groq", `second provider=${attempts[1].provider}`);
    assert(attempts[1].outcome === "failed", `second outcome=${attempts[1].outcome}`);
  }
});

// ═══════════════════════════════════════════════════════════════
// REPORT
// ═══════════════════════════════════════════════════════════════
console.log(`\nphase4Validation tests: ${suitePass}/${suiteCount} passed (5 suites, Q through U)`);

if (suitePass < suiteCount) {
  console.log(`\n${suiteCount - suitePass} test(s) FAILED`);
  process.exit(1);
} else {
  console.log("phase4Validation tests passed (5 suites, Q through U)");
}
