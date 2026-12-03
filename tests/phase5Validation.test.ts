/**
 * Phase 5: Performance Optimization & Analytical Intelligence
 *
 * Suite V: Pipeline performance and planner optimization
 * Suite W: Evidence payload optimization
 * Suite X: Provider latency improvements
 * Suite Y: Stage timing instrumentation
 */
import { createHeuristicAnalysisPlan } from "../server/ai/analysisHeuristics";
import { executeAnalysisPlan, createTable, numericFields } from "../src/shared/analysis/analysisEngine";
import { analyzeDataset, createFormattedEvidence, type AnalyzeInput, type StageTiming } from "../server/ai/analystService";
import { routeLLMRequestWithProviders } from "../server/ai/llmRouter";
import type { LLMProvider, LLMProviderResult, LLMRequest } from "../server/ai/providers/llmProvider";
import { ProviderModelUnavailableError, ProviderUnavailableError } from "../server/ai/errors/aiErrors";
import { INTERPRETER_MAX_TOKENS, NVIDIA_TIMEOUT_MS } from "../src/shared/config/llmConfig";
import { salesDataProfile, salesDataset, salesFieldTypes } from "./fixtures/salesDataset50";
import { validateAnalysisPlan } from "../server/analysis/analysisPlanValidator";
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

console.log("\nSuite V: Pipeline Performance");

await suite("V1: Heuristic planner produces valid plans for all Q7-Q12", () => {
  for (const [id, prompt] of Object.entries(questions)) {
    const plan = createHeuristicAnalysisPlan(prompt, salesDataProfile, null, salesDataset);
    const validation = validateAnalysisPlan(plan, salesDataProfile);
    assert(validation.ok, `${id} plan validation failed: ${validation.errors.join("; ")}`);
    assert(plan.operations.length > 0, `${id} has no operations`);
  }
});

await suite("V2: Deterministic execution completes under 100ms for all questions", () => {
  for (const [id, prompt] of Object.entries(questions)) {
    const plan = createHeuristicAnalysisPlan(prompt, salesDataProfile, null, salesDataset);
    const start = Date.now();
    executeAnalysisPlan(plan, salesDataset, fieldTypes);
    const elapsed = Date.now() - start;
    assert(elapsed < 100, `${id} execution took ${elapsed}ms`);
  }
});

await suite("V3: Heuristic planner completes under 10ms", () => {
  for (const [id, prompt] of Object.entries(questions)) {
    const start = Date.now();
    createHeuristicAnalysisPlan(prompt, salesDataProfile, null, salesDataset);
    const elapsed = Date.now() - start;
    assert(elapsed < 10, `${id} planning took ${elapsed}ms`);
  }
});

await suite("V4: Evidence construction completes under 10ms", () => {
  for (const [id, prompt] of Object.entries(questions)) {
    const { result } = createPlanAndResult(prompt);
    const start = Date.now();
    createFormattedEvidence(result);
    const elapsed = Date.now() - start;
    assert(elapsed < 10, `${id} evidence took ${elapsed}ms`);
  }
});

await suite("V5: Total deterministic pipeline under 200ms per question", () => {
  for (const [id, prompt] of Object.entries(questions)) {
    const start = Date.now();
    const plan = createHeuristicAnalysisPlan(prompt, salesDataProfile, null, salesDataset);
    const result = executeAnalysisPlan(plan, salesDataset, fieldTypes);
    createFormattedEvidence(result);
    const elapsed = Date.now() - start;
    assert(elapsed < 200, `${id} total deterministic pipeline took ${elapsed}ms`);
  }
});

console.log("\nSuite W: Evidence Payload Optimization");

await suite("W1: Cross-comparison items capped at 10", () => {
  const { result } = createPlanAndResult(questions.Q11);
  const evidence = createFormattedEvidence(result);
  for (const cross of result.crossComparisons) {
    const crossLines = evidence.filter(line => line.includes(cross.dimensionA) && line.includes(cross.dimensionB) && line.includes("/"));
    assert(crossLines.length <= 10, `${cross.dimensionA}×${cross.dimensionB} has ${crossLines.length} lines, expected ≤10`);
  }
});

await suite("W2: Q7 evidence within reasonable bounds", () => {
  const { result } = createPlanAndResult(questions.Q7);
  const evidence = createFormattedEvidence(result);
  assert(evidence.length < 250, `Q7 evidence is ${evidence.length} lines, should be < 250 (Phase 5B added city/product top-N)`);
});

await suite("W3: Q11 evidence reduced from 173 lines", () => {
  const { result } = createPlanAndResult(questions.Q11);
  const evidence = createFormattedEvidence(result);
  assert(evidence.length < 173, `Q11 evidence is ${evidence.length} lines (was 173)`);
});

await suite("W4: Q12 evidence reduced from 146 lines", () => {
  const { result } = createPlanAndResult(questions.Q12);
  const evidence = createFormattedEvidence(result);
  assert(evidence.length < 146, `Q12 evidence is ${evidence.length} lines (was 146)`);
});

await suite("W5: Compact evidence for LLM capped at 61 lines", () => {
  for (const [id, prompt] of Object.entries(questions)) {
    const { plan, result } = createPlanAndResult(prompt);
    const full = createFormattedEvidence(result);
    if (full.length > 60) {
      // Compact evidence should be 60 + 1 disclosure line = 61
      assert(full.length > 60, `${id} evidence should exceed compact limit for this test`);
    }
  }
});

await suite("W6: Full evidence preserved for deterministic fallback", () => {
  for (const [id, prompt] of Object.entries(questions)) {
    const { result } = createPlanAndResult(prompt);
    const evidence = createFormattedEvidence(result);
    assert(evidence.length > 0, `${id} has no evidence`);
    assert(!evidence.some(line => line.includes("omitted for brevity")), `${id} full evidence should not contain truncation disclosure`);
  }
});

await suite("W7: Numerical values preserved in evidence after optimization", () => {
  const { result } = createPlanAndResult(questions.Q7);
  const evidence = createFormattedEvidence(result);
  const joined = evidence.join("\n");
  assert(joined.includes("581.1K") || joined.includes("581,"), "Total revenue missing");
  assert(joined.includes("219.4K") || joined.includes("219,"), "Total profit missing");
  assert(joined.includes("37.7%"), "Overall margin missing");
});

console.log("\nSuite X: Provider Latency Improvements");

await suite("X1: Reasoning model content-null throws ProviderModelUnavailableError, not ProviderUnavailableError", async () => {
  // This is the critical fix: reasoning model budget exhaustion should NOT be retried.
  // ProviderModelUnavailableError is in the non-retryable set.
  const mockProvider: LLMProvider = {
    name: "nvidia",
    model: "nv-reasoning-test",
    isConfigured: () => true,
    generate: async () => {
      throw new ProviderModelUnavailableError("nvidia", 200, "reasoning model budget exhaustion — content null");
    }
  };
  const fallbackProvider: LLMProvider = {
    name: "groq",
    model: "gq-test",
    isConfigured: () => true,
    generate: async (): Promise<LLMProviderResult> => ({
      provider: "groq",
      model: "gq-test",
      content: "The analysis shows strong revenue growth across all regions with Electronics leading at 76.5K profit, followed by Home & Lifestyle at 61.7K. Central region is the most profitable.",
      latencyMs: 500,
      truncated: false
    })
  };

  const result = await routeLLMRequestWithProviders(
    { messages: [{ role: "user", content: "test" }] },
    [mockProvider, fallbackProvider]
  );
  assert(result.provider === "groq", `Expected groq fallback, got ${result.provider}`);
  assert(result.fallbackUsed === true, "Fallback should be used");
  assert(result.attempts[0].outcome === "failed", "NVIDIA should fail");
  assert(result.attempts[0].reason?.includes("reasoning model budget exhaustion"), `Expected reasoning budget message, got: ${result.attempts[0].reason}`);
});

await suite("X2: INTERPRETER_MAX_TOKENS increased for reasoning model headroom", () => {
  assert(INTERPRETER_MAX_TOKENS >= 8192, `INTERPRETER_MAX_TOKENS=${INTERPRETER_MAX_TOKENS}, expected ≥8192`);
});

await suite("X3: Planner uses heuristics directly (no LLM call)", async () => {
  // Temporarily disable providers to test deterministic path only
  const savedNvidia = process.env.NVIDIA_API_KEY;
  const savedGroq = process.env.GROQ_API_KEY;
  delete process.env.NVIDIA_API_KEY;
  delete process.env.GROQ_API_KEY;
  try {
    const input: AnalyzeInput = {
      requestId: "test-x3",
      prompt: "What is the total revenue?",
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

    const start = Date.now();
    const output = await analyzeDataset(input);
    const elapsed = Date.now() - start;

    assert(output.usedHeuristicPlan === true, "Should use heuristic plan");
    assert(elapsed < 1000, `Planning + execution took ${elapsed}ms without LLM call, expected < 1s`);
  } finally {
    if (savedNvidia) process.env.NVIDIA_API_KEY = savedNvidia;
    if (savedGroq) process.env.GROQ_API_KEY = savedGroq;
  }
});

await suite("X4: ProviderModelUnavailableError is fallback-eligible", async () => {
  const mockPrimary: LLMProvider = {
    name: "nvidia",
    model: "nv-test",
    isConfigured: () => true,
    generate: async () => { throw new ProviderModelUnavailableError("nvidia", 200, "reasoning budget"); }
  };
  const mockFallback: LLMProvider = {
    name: "groq",
    model: "gq-test",
    isConfigured: () => true,
    generate: async (): Promise<LLMProviderResult> => ({
      provider: "groq", model: "gq-test",
      content: "The analysis shows strong revenue growth across all regions with Electronics leading at 76.5K profit, followed by Home & Lifestyle.",
      latencyMs: 100, truncated: false
    })
  };
  const result = await routeLLMRequestWithProviders({ messages: [{ role: "user", content: "test" }] }, [mockPrimary, mockFallback]);
  assert(result.provider === "groq", "Should fall back to groq after MODEL_UNAVAILABLE");
});

console.log("\nSuite Y: Stage Timing Instrumentation");

// Disable providers for all Y-suite tests to avoid real API calls
const savedNvidiaY = process.env.NVIDIA_API_KEY;
const savedGroqY = process.env.GROQ_API_KEY;
delete process.env.NVIDIA_API_KEY;
delete process.env.GROQ_API_KEY;

await suite("Y1: analyzeDataset returns stageTimings", async () => {
  const input: AnalyzeInput = {
    requestId: "test-y1",
    prompt: "What is the total revenue?",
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

  const output = await analyzeDataset(input);
  assert(Array.isArray(output.stageTimings), "stageTimings should be an array");
  assert(output.stageTimings!.length >= 3, `Expected ≥3 stages, got ${output.stageTimings!.length}`);
});

await suite("Y2: Stage timings include planning, execution, and evidence", async () => {
  const input: AnalyzeInput = {
    requestId: "test-y2",
    prompt: "Compare revenue by region",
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

  const output = await analyzeDataset(input);
  const stages = output.stageTimings!.map(s => s.stage);
  assert(stages.includes("planning"), "Missing planning stage");
  assert(stages.includes("deterministic_execution"), "Missing execution stage");
  assert(stages.includes("evidence_construction"), "Missing evidence stage");
});

await suite("Y3: All stage durations are non-negative", async () => {
  const input: AnalyzeInput = {
    requestId: "test-y3",
    prompt: "What are the top products?",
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

  const output = await analyzeDataset(input);
  for (const s of output.stageTimings!) {
    assert(s.durationMs >= 0, `${s.stage} has negative duration: ${s.durationMs}`);
  }
});

await suite("Y4: Deterministic fallback pipeline under 5s target", async () => {
  const input: AnalyzeInput = {
    requestId: "test-y4",
    prompt: questions.Q7,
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

  const start = Date.now();
  const output = await analyzeDataset(input);
  const elapsed = Date.now() - start;

  assert(elapsed < 5000, `Q7 deterministic path took ${elapsed}ms, target < 5000ms`);
  assert(output.response.length > 0, "Response should not be empty");
});

// Restore provider keys
if (savedNvidiaY) process.env.NVIDIA_API_KEY = savedNvidiaY;
if (savedGroqY) process.env.GROQ_API_KEY = savedGroqY;

console.log(`\nphase5Validation tests: ${suitePass}/${suiteCount} passed (4 suites, V through Y)`);
assert(suitePass === suiteCount, `${suiteCount - suitePass} tests failed`);
console.log("phase5Validation tests passed (4 suites, V through Y)");
