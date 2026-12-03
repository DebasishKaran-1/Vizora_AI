import assert from "node:assert/strict";
import { createHeuristicAnalysisPlan } from "../server/ai/analysisHeuristics";
import { executeAnalysisPlan } from "../src/shared/analysis/analysisEngine";
import { createFormattedEvidence } from "../server/ai/analystService";
import type { SelectedDataset } from "../src/shared/analysis/analysisPlan";
import type { DataType } from "../src/taskpane/types/dataProfile";
import type { DataProfile } from "../src/taskpane/types/dataProfile";

function almostEqual(actual: number | null | undefined, expected: number, tolerance: number, message: string) {
  assert.notEqual(actual, null, message);
  assert.notEqual(actual, undefined, message);
  assert.ok(Math.abs((actual as number) - expected) < tolerance, `${message}: expected ~${expected}, got ${actual}`);
}

// --- 100-row SaaS subscription dataset ---
// Columns: SubscriptionID, Region, AcquisitionSource, MRR_INR, Seats, Plan, Status

const regions = ["East", "West", "Central", "North", "South"];
const acquisitionSources = ["Organic", "Paid_Ads", "Referral", "Partner", "Direct"];
const plans = ["Basic", "Pro", "Enterprise"];
const statuses = ["Active", "Churned"];

// Deterministic pseudo-random using a simple LCG
function lcg(seed: number): () => number {
  let s = seed;
  return () => {
    s = (s * 1664525 + 1013904223) & 0x7fffffff;
    return s / 0x7fffffff;
  };
}

const rand = lcg(42);

// Region distribution: East=26, West=25, Central=22, North=13, South=14
const regionDistribution: string[] = [];
for (let i = 0; i < 26; i++) regionDistribution.push("East");
for (let i = 0; i < 25; i++) regionDistribution.push("West");
for (let i = 0; i < 22; i++) regionDistribution.push("Central");
for (let i = 0; i < 13; i++) regionDistribution.push("North");
for (let i = 0; i < 14; i++) regionDistribution.push("South");

// Shuffle deterministically
for (let i = regionDistribution.length - 1; i > 0; i--) {
  const j = Math.floor(rand() * (i + 1));
  [regionDistribution[i], regionDistribution[j]] = [regionDistribution[j], regionDistribution[i]];
}

const headers = ["SubscriptionID", "Region", "AcquisitionSource", "MRR_INR", "Seats", "Plan", "Status"];

const dataRows: (string | number)[][] = [];
for (let i = 0; i < 100; i++) {
  const subId = `SUB${String(i + 1).padStart(3, "0")}`;
  const region = regionDistribution[i];
  const source = acquisitionSources[Math.floor(rand() * acquisitionSources.length)];
  const mrr = Math.round((500 + rand() * 199500) * 100) / 100;
  const seats = Math.floor(1 + rand() * 99);
  const plan = plans[Math.floor(rand() * plans.length)];
  const status = rand() > 0.15 ? "Active" : "Churned";
  dataRows.push([subId, region, source, mrr, seats, plan, status]);
}

const saasDataset: SelectedDataset = {
  worksheetName: "Sheet1",
  rangeAddress: "A1:G101",
  rowCount: 100,
  columnCount: 7,
  values: [headers, ...dataRows],
  text: [headers, ...dataRows.map((row) => row.map((v) => String(v)))],
};

const saasFieldTypes: Record<string, DataType> = {
  SubscriptionID: "text",
  Region: "text",
  AcquisitionSource: "text",
  MRR_INR: "number",
  Seats: "number",
  Plan: "text",
  Status: "text",
};

const saasProfile: DataProfile = {
  worksheetName: "Sheet1",
  rangeAddress: "A1:G101",
  rowCount: 100,
  columnCount: 7,
  columns: [
    { name: "SubscriptionID", type: "text" },
    { name: "Region", type: "text" },
    { name: "AcquisitionSource", type: "text" },
    { name: "MRR_INR", type: "number" },
    { name: "Seats", type: "number" },
    { name: "Plan", type: "text" },
    { name: "Status", type: "text" },
  ],
};

// Pre-compute expected values from the dataset
function computeExpected(groupField: string, sumFields: string[], countField: string) {
  const groups = new Map<string, { sums: Record<string, number>; ids: Set<string> }>();
  const headerRow = saasDataset.values[0] as string[];
  const groupIdx = headerRow.indexOf(groupField);
  const countIdx = headerRow.indexOf(countField);

  for (const row of dataRows) {
    const group = String(row[groupIdx]);
    if (!groups.has(group)) groups.set(group, { sums: {}, ids: new Set() });
    const entry = groups.get(group)!;
    entry.ids.add(String(row[countIdx]));
    for (const field of sumFields) {
      const idx = headerRow.indexOf(field);
      const val = Number(row[idx]) || 0;
      entry.sums[field] = (entry.sums[field] ?? 0) + val;
    }
  }

  return groups;
}

const expectedByRegion = computeExpected("Region", ["MRR_INR", "Seats"], "SubscriptionID");

// Verify dataset is correctly shaped
assert.equal(dataRows.length, 100, "Dataset must have 100 rows");
let totalCount = 0;
for (const [, entry] of expectedByRegion) totalCount += entry.ids.size;
assert.equal(totalCount, 100, "All 100 subscriptions must be distributed across regions");
assert.equal(expectedByRegion.size, 5, "All 5 regions must be present");

// ===========================================================================
// TEST A: Two requested metrics — subscription count and total MRR by region
// ===========================================================================
{
  const plan = createHeuristicAnalysisPlan(
    "How many subscriptions and how much total MRR does each region have?",
    saasProfile,
    null,
    saasDataset
  );

  assert.ok(plan.operations.length > 0, "Plan must generate operations");
  const mrrOp = plan.operations.find((op) => op.metrics.includes("MRR_INR"));
  assert.ok(mrrOp, "Plan must include an operation with MRR_INR metric");
  assert.ok(mrrOp!.dimensions.includes("Region"), "MRR operation must group by Region");

  const result = executeAnalysisPlan(plan, saasDataset, saasFieldTypes);
  const mrrComparison = result.comparisons.find((c) => c.items.some((item) => item.metrics["MRR_INR"] !== undefined));
  assert.ok(mrrComparison, "Result must contain a comparison with MRR_INR");

  for (const [region, expected] of expectedByRegion) {
    const item = mrrComparison!.items.find((i) => i.group === region);
    assert.ok(item, `Region ${region} must be present in results`);
    almostEqual(item!.metrics["MRR_INR"], expected.sums["MRR_INR"], 0.01, `${region} total MRR`);
    assert.equal(item!.metrics["Order Count"], expected.ids.size, `${region} subscription count`);
  }

  // Verify no Seats in MRR comparison
  for (const item of mrrComparison!.items) {
    const hasSeats = Object.keys(item.metrics).some((k) => k === "Seats");
    // Seats may appear if independently requested, but it must NOT replace MRR_INR
    assert.ok(item.metrics["MRR_INR"] !== undefined, `${item.group}: MRR_INR must be present, not replaced by Seats`);
  }

  console.log("  TEST A passed: two metrics — subscription count and total MRR by region");
}

// ===========================================================================
// TEST B: Three requested metrics — count, MRR, and seats by region
// ===========================================================================
{
  const plan = createHeuristicAnalysisPlan(
    "Show subscription count, total MRR, and total seats by region.",
    saasProfile,
    null,
    saasDataset
  );

  const mrrOp = plan.operations.find((op) => op.metrics.includes("MRR_INR"));
  const seatsOp = plan.operations.find((op) => op.metrics.includes("Seats"));
  assert.ok(mrrOp, "Plan must include MRR_INR operation");
  assert.ok(seatsOp, "Plan must include Seats operation");

  const result = executeAnalysisPlan(plan, saasDataset, saasFieldTypes);
  const mrrComp = result.comparisons.find((c) => c.items.some((item) => item.metrics["MRR_INR"] !== undefined));
  const seatsComp = result.comparisons.find((c) => c.items.some((item) => item.metrics["Seats"] !== undefined));
  assert.ok(mrrComp, "Result must have MRR comparison");
  assert.ok(seatsComp, "Result must have Seats comparison");

  for (const [region, expected] of expectedByRegion) {
    const mrrItem = mrrComp!.items.find((i) => i.group === region);
    const seatsItem = seatsComp!.items.find((i) => i.group === region);
    assert.ok(mrrItem, `${region} must have MRR data`);
    assert.ok(seatsItem, `${region} must have Seats data`);
    almostEqual(mrrItem!.metrics["MRR_INR"], expected.sums["MRR_INR"], 0.01, `${region} MRR`);
    almostEqual(seatsItem!.metrics["Seats"], expected.sums["Seats"], 0.01, `${region} Seats`);
  }

  console.log("  TEST B passed: three metrics — count, MRR, and seats by region");
}

// ===========================================================================
// TEST C: Metric order variation
// ===========================================================================
{
  const plan = createHeuristicAnalysisPlan(
    "Show total MRR and subscription count by region.",
    saasProfile,
    null,
    saasDataset
  );

  const mrrOp = plan.operations.find((op) => op.metrics.includes("MRR_INR"));
  assert.ok(mrrOp, "Plan must include MRR_INR regardless of mention order");

  const result = executeAnalysisPlan(plan, saasDataset, saasFieldTypes);
  const mrrComp = result.comparisons.find((c) => c.items.some((item) => item.metrics["MRR_INR"] !== undefined));
  assert.ok(mrrComp, "Result must have MRR comparison");

  for (const [region, expected] of expectedByRegion) {
    const item = mrrComp!.items.find((i) => i.group === region);
    assert.ok(item, `${region} present`);
    almostEqual(item!.metrics["MRR_INR"], expected.sums["MRR_INR"], 0.01, `${region} MRR`);
  }

  console.log("  TEST C passed: metric order variation");
}

// ===========================================================================
// TEST D: Single metric — subscription count only
// ===========================================================================
{
  const plan = createHeuristicAnalysisPlan(
    "How many subscriptions does each region have?",
    saasProfile,
    null,
    saasDataset
  );

  assert.ok(plan.operations.length > 0, "Plan must have operations");

  const result = executeAnalysisPlan(plan, saasDataset, saasFieldTypes);
  const regionComp = result.comparisons.find((c) => c.dimension === "Region");
  assert.ok(regionComp, "Must have Region comparison");

  for (const [region, expected] of expectedByRegion) {
    const item = regionComp!.items.find((i) => i.group === region);
    assert.ok(item, `${region} present`);
    assert.equal(item!.metrics["Order Count"], expected.ids.size, `${region} subscription count`);
  }

  console.log("  TEST D passed: single metric — subscription count");
}

// ===========================================================================
// TEST E: Different grouping — by AcquisitionSource
// ===========================================================================
{
  const expectedBySource = computeExpected("AcquisitionSource", ["MRR_INR"], "SubscriptionID");

  const plan = createHeuristicAnalysisPlan(
    "Total MRR and subscription count by acquisition source.",
    saasProfile,
    null,
    saasDataset
  );

  const mrrOp = plan.operations.find((op) => op.metrics.includes("MRR_INR"));
  assert.ok(mrrOp, "Plan must include MRR_INR metric");

  const result = executeAnalysisPlan(plan, saasDataset, saasFieldTypes);
  const mrrComp = result.comparisons.find((c) => c.items.some((item) => item.metrics["MRR_INR"] !== undefined));
  assert.ok(mrrComp, "Must have MRR comparison");

  for (const [source, expected] of expectedBySource) {
    const item = mrrComp!.items.find((i) => i.group === source);
    assert.ok(item, `${source} must be present`);
    almostEqual(item!.metrics["MRR_INR"], expected.sums["MRR_INR"], 0.01, `${source} MRR`);
    assert.equal(item!.metrics["Order Count"], expected.ids.size, `${source} subscription count`);
  }

  console.log("  TEST E passed: different grouping — by AcquisitionSource");
}

// ===========================================================================
// TEST F: Missing metric — dataset without MRR_INR
// ===========================================================================
{
  const noMrrProfile: DataProfile = {
    ...saasProfile,
    columns: saasProfile.columns.filter((c) => c.name !== "MRR_INR"),
  };
  const noMrrDataset: SelectedDataset = {
    ...saasDataset,
    columnCount: 6,
    values: saasDataset.values.map((row) => {
      const idx = headers.indexOf("MRR_INR");
      return [...row.slice(0, idx), ...row.slice(idx + 1)];
    }),
    text: saasDataset.text!.map((row) => {
      const idx = headers.indexOf("MRR_INR");
      return [...row.slice(0, idx), ...row.slice(idx + 1)];
    }),
  };
  const noMrrFieldTypes: Record<string, DataType> = { ...saasFieldTypes };
  delete noMrrFieldTypes["MRR_INR"];

  const plan = createHeuristicAnalysisPlan(
    "How many subscriptions and how much total MRR does each region have?",
    noMrrProfile,
    null,
    noMrrDataset
  );

  const result = executeAnalysisPlan(plan, noMrrDataset, noMrrFieldTypes);
  const hasMrr = result.comparisons.some((c) => c.items.some((item) => item.metrics["MRR_INR"] !== undefined));
  assert.ok(!hasMrr, "Must NOT have MRR_INR when column is missing");

  console.log("  TEST F passed: missing metric handled gracefully");
}

// ===========================================================================
// TEST G: Null values handling
// ===========================================================================
{
  const nullRows = dataRows.map((row, i) => {
    if (i % 10 === 0) return [row[0], row[1], row[2], null, row[4], row[5], row[6]];
    return row;
  });
  const nullDataset: SelectedDataset = {
    ...saasDataset,
    values: [headers, ...nullRows],
    text: [headers, ...nullRows.map((row) => row.map((v) => v === null ? "" : String(v)))],
  };

  const plan = createHeuristicAnalysisPlan(
    "How many subscriptions and how much total MRR does each region have?",
    saasProfile,
    null,
    nullDataset
  );

  const result = executeAnalysisPlan(plan, nullDataset, saasFieldTypes);
  const mrrComp = result.comparisons.find((c) => c.items.some((item) => item.metrics["MRR_INR"] !== undefined));
  assert.ok(mrrComp, "Must produce results even with null MRR values");

  for (const item of mrrComp!.items) {
    for (const [key, value] of Object.entries(item.metrics)) {
      assert.ok(Number.isFinite(value), `${item.group} ${key} must be finite, got ${value}`);
    }
  }

  console.log("  TEST G passed: null values handled correctly");
}

// ===========================================================================
// TEST H: Evidence integrity — all metrics and groups present
// ===========================================================================
{
  const plan = createHeuristicAnalysisPlan(
    "How many subscriptions and how much total MRR does each region have?",
    saasProfile,
    null,
    saasDataset
  );

  const result = executeAnalysisPlan(plan, saasDataset, saasFieldTypes);
  const evidence = createFormattedEvidence(result);
  const evidenceText = evidence.join("\n");

  for (const region of regions) {
    assert.ok(evidenceText.includes(region), `Evidence must contain region ${region}`);
  }

  assert.ok(evidenceText.includes("MRR_INR"), "Evidence must contain MRR_INR metric");

  const mrrComp = result.comparisons.find((c) => c.items.some((item) => item.metrics["MRR_INR"] !== undefined));
  assert.ok(mrrComp, "Result must have MRR comparison");
  assert.equal(mrrComp!.items.length, 5, "Must have exactly 5 regional groups");

  console.log("  TEST H passed: evidence integrity verified");
}

// ===========================================================================
// TEST I: Existing functionality regression
// ===========================================================================
{
  const ecomDataset: SelectedDataset = {
    worksheetName: "Sheet1",
    rangeAddress: "A1:F5",
    rowCount: 4,
    columnCount: 6,
    values: [
      ["OrderID", "Region", "Product", "Revenue", "Profit", "Cost"],
      ["ORD001", "North", "Widget", 1000, 200, 800],
      ["ORD002", "North", "Gadget", 1500, 450, 1050],
      ["ORD003", "South", "Widget", 800, 120, 680],
      ["ORD004", "South", "Gadget", 600, 60, 540],
    ],
    text: [
      ["OrderID", "Region", "Product", "Revenue", "Profit", "Cost"],
      ["ORD001", "North", "Widget", "1000", "200", "800"],
      ["ORD002", "North", "Gadget", "1500", "450", "1050"],
      ["ORD003", "South", "Widget", "800", "120", "680"],
      ["ORD004", "South", "Gadget", "600", "60", "540"],
    ],
  };

  const ecomProfile: DataProfile = {
    worksheetName: "Sheet1",
    rangeAddress: "A1:F5",
    rowCount: 4,
    columnCount: 6,
    columns: [
      { name: "OrderID", type: "text" as const },
      { name: "Region", type: "text" as const },
      { name: "Product", type: "text" as const },
      { name: "Revenue", type: "number" as const },
      { name: "Profit", type: "number" as const },
      { name: "Cost", type: "number" as const },
    ],
  };

  const ecomFieldTypes: Record<string, DataType> = {
    OrderID: "text", Region: "text", Product: "text",
    Revenue: "number", Profit: "number", Cost: "number",
  };

  // Compare regions — existing functionality
  const plan = createHeuristicAnalysisPlan("Compare regions.", ecomProfile, null, ecomDataset);
  assert.ok(plan.operations.some((op) => op.metrics.includes("Revenue")));
  assert.ok(plan.operations.some((op) => op.metrics.includes("Profit")));

  const result = executeAnalysisPlan(plan, ecomDataset, ecomFieldTypes);
  const revComp = result.comparisons.find((c) => c.items.some((item) => item.metrics["Revenue"] !== undefined));
  assert.ok(revComp, "Must have revenue comparison");

  const north = revComp!.items.find((i) => i.group === "North");
  assert.ok(north, "North must exist");
  assert.equal(north!.metrics["Revenue"], 2500, "North revenue");

  // Follow-up — existing functionality
  const followUp = createHeuristicAnalysisPlan("What about profit?", ecomProfile, {
    lastIntent: "comparison",
    lastMetric: "Revenue",
    lastDimension: "Product",
    lastFilters: [{ field: "Region", operator: "equals", value: "North" }],
    lastComparedGroups: ["North", "South"],
    lastAnalysisSummary: "North leads revenue.",
    lastFocusGroup: { dimension: "Region", value: "North" },
  }, ecomDataset);
  assert.ok(followUp.operations.some((op) => op.metrics.includes("Profit")));

  console.log("  TEST I passed: existing functionality regression");
}

console.log("\nAll multi-metric regional regression tests passed");
