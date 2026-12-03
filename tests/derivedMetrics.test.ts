import assert from "node:assert/strict";
import { executeAnalysisPlan } from "../src/shared/analysis/analysisEngine";
import { createFormattedEvidence } from "../server/ai/analystService";
import type { AnalysisPlan, SelectedDataset } from "../src/shared/analysis/analysisPlan";
import type { DataType } from "../src/taskpane/types/dataProfile";

function almostEqual(actual: number | null | undefined, expected: number, tolerance: number, message: string) {
  assert.notEqual(actual, null, message);
  assert.notEqual(actual, undefined, message);
  assert.ok(Math.abs((actual as number) - expected) < tolerance, `${message}: expected ~${expected}, got ${actual}`);
}

function plan(operations: AnalysisPlan["operations"]): AnalysisPlan {
  return { intent: "key_insights", objective: "test", operations };
}

function compareOp(dimensions: string[], metrics: string[], filters: { field: string; operator: "equals"; value: string }[] = []): AnalysisPlan["operations"][number] {
  return {
    id: `compare_${dimensions.join("_")}`,
    type: "compare",
    fields: [],
    dimensions,
    metrics,
    aggregation: "sum",
    filters,
    sort: "descending",
    limit: null,
    metricName: null,
  };
}

// --- Dataset 1: Subscription MRR data (reproduces the spec's exact scenario) ---
const subscriptionDataset: SelectedDataset = {
  worksheetName: "Sheet1",
  rangeAddress: "A1:D13",
  rowCount: 12,
  columnCount: 4,
  values: [
    ["SubscriptionID", "Acquisition_Source", "MRR_INR", "Plan"],
    ["SUB001", "Referral",   5000, "Pro"],
    ["SUB002", "Referral",   3000, "Basic"],
    ["SUB003", "Organic",    4000, "Pro"],
    ["SUB004", "Organic",    2000, "Basic"],
    ["SUB005", "Paid_Ads",   6000, "Enterprise"],
    ["SUB006", "Paid_Ads",   1500, "Basic"],
    ["SUB007", "Partner",    7000, "Enterprise"],
    ["SUB008", "Social",     2500, "Pro"],
    ["SUB009", "Social",     3500, "Pro"],
    ["SUB010", "Email",      4500, "Enterprise"],
    ["SUB011", "Email",      1000, "Basic"],
    ["SUB012", "Referral",   2000, "Basic"],
  ],
  text: [
    ["SubscriptionID", "Acquisition_Source", "MRR_INR", "Plan"],
    ["SUB001", "Referral",   "5000", "Pro"],
    ["SUB002", "Referral",   "3000", "Basic"],
    ["SUB003", "Organic",    "4000", "Pro"],
    ["SUB004", "Organic",    "2000", "Basic"],
    ["SUB005", "Paid_Ads",   "6000", "Enterprise"],
    ["SUB006", "Paid_Ads",   "1500", "Basic"],
    ["SUB007", "Partner",    "7000", "Enterprise"],
    ["SUB008", "Social",     "2500", "Pro"],
    ["SUB009", "Social",     "3500", "Pro"],
    ["SUB010", "Email",      "4500", "Enterprise"],
    ["SUB011", "Email",      "1000", "Basic"],
    ["SUB012", "Referral",   "2000", "Basic"],
  ],
};

const subscriptionFieldTypes: Record<string, DataType> = {
  SubscriptionID: "text",
  Acquisition_Source: "text",
  MRR_INR: "number",
  Plan: "text",
};

// --- Dataset 2: Standard e-commerce (regression for existing analysis) ---
const ecommerceDataset: SelectedDataset = {
  worksheetName: "Sheet1",
  rangeAddress: "A1:F7",
  rowCount: 6,
  columnCount: 6,
  values: [
    ["OrderID", "Region", "Product", "Revenue", "Profit", "Cost"],
    ["ORD001", "North", "Widget",  1000, 200, 800],
    ["ORD002", "North", "Gadget",  1500, 450, 1050],
    ["ORD003", "South", "Widget",   800, 120, 680],
    ["ORD004", "South", "Gadget",   600,  60, 540],
    ["ORD005", "North", "Widget",  1200, 360, 840],
    ["ORD006", "South", "Gizmo",    400,  80, 320],
  ],
  text: [
    ["OrderID", "Region", "Product", "Revenue", "Profit", "Cost"],
    ["ORD001", "North", "Widget",  "1000", "200", "800"],
    ["ORD002", "North", "Gadget",  "1500", "450", "1050"],
    ["ORD003", "South", "Widget",   "800", "120", "680"],
    ["ORD004", "South", "Gadget",   "600",  "60", "540"],
    ["ORD005", "North", "Widget",  "1200", "360", "840"],
    ["ORD006", "South", "Gizmo",    "400",  "80", "320"],
  ],
};

const ecommerceFieldTypes: Record<string, DataType> = {
  OrderID: "text",
  Region: "text",
  Product: "text",
  Revenue: "number",
  Profit: "number",
  Cost: "number",
};

// --- Dataset 3: No ID field (all columns are non-ID) ---
const noIdDataset: SelectedDataset = {
  worksheetName: "Sheet1",
  rangeAddress: "A1:C5",
  rowCount: 4,
  columnCount: 3,
  values: [
    ["Category", "Sales", "Units"],
    ["Electronics", 500, 10],
    ["Clothing",    300,  8],
    ["Electronics", 700, 15],
    ["Food",        200,  5],
  ],
  text: [
    ["Category", "Sales", "Units"],
    ["Electronics", "500", "10"],
    ["Clothing",    "300",  "8"],
    ["Electronics", "700", "15"],
    ["Food",        "200",  "5"],
  ],
};

const noIdFieldTypes: Record<string, DataType> = {
  Category: "text",
  Sales: "number",
  Units: "number",
};

// --- Dataset 4: Contains null/missing values ---
const nullDataset: SelectedDataset = {
  worksheetName: "Sheet1",
  rangeAddress: "A1:D6",
  rowCount: 5,
  columnCount: 4,
  values: [
    ["InvoiceID", "Channel", "Amount", "Tax"],
    ["INV001", "Online",  1000, 100],
    ["INV002", "Online",  null, 50],
    ["INV003", "Store",   800,  80],
    ["INV004", "Store",   600,  null],
    ["INV005", "Online",  400,  40],
  ],
  text: [
    ["InvoiceID", "Channel", "Amount", "Tax"],
    ["INV001", "Online",  "1000", "100"],
    ["INV002", "Online",  "",     "50"],
    ["INV003", "Store",   "800",  "80"],
    ["INV004", "Store",   "600",  "",],
    ["INV005", "Online",  "400",  "40"],
  ],
};

const nullFieldTypes: Record<string, DataType> = {
  InvoiceID: "text",
  Channel: "text",
  Amount: "number",
  Tax: "number",
};

// ===========================================================================
// TEST 1: Exact reproduction — Average MRR per Subscription by Acquisition Source
// ===========================================================================
{
  const result = executeAnalysisPlan(
    plan([compareOp(["Acquisition_Source"], ["MRR_INR"])]),
    subscriptionDataset,
    subscriptionFieldTypes
  );

  const referralItem = result.comparisons[0].items.find((item) => item.group === "Referral");
  assert.ok(referralItem, "Referral group must exist");
  assert.equal(referralItem.metrics["MRR_INR"], 10000, "Referral total MRR = 5000+3000+2000");
  assert.equal(referralItem.metrics["Order Count"], 3, "Referral has 3 subscriptions");

  const avgKey = Object.keys(referralItem.metrics).find((k) => k.startsWith("Avg MRR_INR per"));
  assert.ok(avgKey, "Derived 'Avg MRR_INR per Subscription' metric must exist");
  almostEqual(referralItem.metrics[avgKey!], 10000 / 3, 0.01, "Avg MRR per Subscription for Referral");

  const organicItem = result.comparisons[0].items.find((item) => item.group === "Organic");
  assert.ok(organicItem, "Organic group must exist");
  almostEqual(organicItem.metrics[avgKey!], 6000 / 2, 0.01, "Avg MRR per Subscription for Organic");

  console.log("  TEST 1 passed: exact reproduction of MRR per subscription");
}

// ===========================================================================
// TEST 2: Derived metric absent as raw column
// ===========================================================================
{
  const result = executeAnalysisPlan(
    plan([compareOp(["Acquisition_Source"], ["MRR_INR"])]),
    subscriptionDataset,
    subscriptionFieldTypes
  );

  const item = result.comparisons[0].items[0];
  const derivedKeys = Object.keys(item.metrics).filter((k) => k.startsWith("Avg "));
  assert.ok(derivedKeys.length > 0, "At least one derived Avg metric must be computed");

  const colNames = subscriptionDataset.values[0] as string[];
  for (const key of derivedKeys) {
    assert.ok(!colNames.includes(key), `Derived metric '${key}' must not be a raw column name`);
  }

  console.log("  TEST 2 passed: derived metric absent as raw column");
}

// ===========================================================================
// TEST 3: Weighted average correctness (multiple metrics)
// ===========================================================================
{
  const result = executeAnalysisPlan(
    plan([compareOp(["Region"], ["Profit", "Cost"])]),
    ecommerceDataset,
    ecommerceFieldTypes
  );

  const northItem = result.comparisons[0].items.find((item) => item.group === "North");
  assert.ok(northItem, "North group must exist");

  const northProfit = 200 + 450 + 360;
  const northCost = 800 + 1050 + 840;
  const northOrderCount = 3;

  assert.equal(northItem.metrics["Profit"], northProfit);
  assert.equal(northItem.metrics["Cost"], northCost);
  assert.equal(northItem.metrics["Order Count"], northOrderCount);

  const avgProfitKey = Object.keys(northItem.metrics).find((k) => k.startsWith("Avg Profit per"));
  const avgCostKey = Object.keys(northItem.metrics).find((k) => k.startsWith("Avg Cost per"));
  assert.ok(avgProfitKey, "Derived Avg Profit per Order must exist");
  assert.ok(avgCostKey, "Derived Avg Cost per Order must exist");
  almostEqual(northItem.metrics[avgProfitKey!], northProfit / northOrderCount, 0.01, "Avg Profit per Order for North");
  almostEqual(northItem.metrics[avgCostKey!], northCost / northOrderCount, 0.01, "Avg Cost per Order for North");

  console.log("  TEST 3 passed: weighted average correctness");
}

// ===========================================================================
// TEST 4: Distinct count — Order Count uses distinct identifier values
// ===========================================================================
{
  const dupDataset: SelectedDataset = {
    ...subscriptionDataset,
    values: [
      ...subscriptionDataset.values,
      ["SUB001", "Referral", 500, "Pro"],
    ],
    text: [
      ...subscriptionDataset.text!,
      ["SUB001", "Referral", "500", "Pro"],
    ],
    rowCount: 13,
  };

  const result = executeAnalysisPlan(
    plan([compareOp(["Acquisition_Source"], ["MRR_INR"])]),
    dupDataset,
    subscriptionFieldTypes
  );

  const referralItem = result.comparisons[0].items.find((item) => item.group === "Referral");
  assert.ok(referralItem, "Referral group must exist");
  assert.equal(referralItem.metrics["Order Count"], 3, "Distinct SubscriptionID count is still 3 despite duplicate row");
  almostEqual(referralItem.metrics["MRR_INR"], 10500, 0.01, "Total MRR includes duplicate row value");

  const avgKey = Object.keys(referralItem.metrics).find((k) => k.startsWith("Avg MRR_INR per"));
  assert.ok(avgKey);
  almostEqual(referralItem.metrics[avgKey!], 10500 / 3, 0.01, "Avg MRR uses distinct count as denominator");

  console.log("  TEST 4 passed: distinct count for derived metrics");
}

// ===========================================================================
// TEST 5: Missing inputs — dataset with no identifier field still computes per-row average
// ===========================================================================
{
  const result = executeAnalysisPlan(
    plan([compareOp(["Category"], ["Sales", "Units"])]),
    noIdDataset,
    noIdFieldTypes
  );

  const electronicsItem = result.comparisons[0].items.find((item) => item.group === "Electronics");
  assert.ok(electronicsItem, "Electronics group must exist");
  assert.equal(electronicsItem.metrics["Sales"], 1200, "Electronics total sales = 500 + 700");
  assert.equal(electronicsItem.metrics["Units"], 25, "Electronics total units = 10 + 15");

  const orderCount = electronicsItem.metrics["Order Count"];
  assert.ok(orderCount > 0, "Order Count must be computed even without explicit ID field");

  // "Sales" is detected as a revenue-like field, so it gets AOV instead of a derived "Avg Sales per" metric
  assert.ok(electronicsItem.metrics["Average Order Value"] !== undefined, "AOV computed for revenue-like Sales field");
  almostEqual(electronicsItem.metrics["Average Order Value"], 1200 / orderCount, 0.01, "AOV = Sales / entity count");

  // Non-revenue metrics still get a derived per-entity average
  const avgUnitsKey = Object.keys(electronicsItem.metrics).find((k) => k.startsWith("Avg Units per"));
  assert.ok(avgUnitsKey, "Derived Avg Units per entity must exist for non-revenue metric");
  almostEqual(electronicsItem.metrics[avgUnitsKey!], 25 / orderCount, 0.01, "Avg Units uses fallback entity count");

  console.log("  TEST 5 passed: missing explicit ID field still produces derived averages");
}

// ===========================================================================
// TEST 6: Null values — nulls are treated as 0 in sums, derived metrics still computed
// ===========================================================================
{
  const result = executeAnalysisPlan(
    plan([compareOp(["Channel"], ["Amount", "Tax"])]),
    nullDataset,
    nullFieldTypes
  );

  const onlineItem = result.comparisons[0].items.find((item) => item.group === "Online");
  assert.ok(onlineItem, "Online group must exist");

  const onlineAmount = 1000 + 0 + 400;
  almostEqual(onlineItem.metrics["Amount"], onlineAmount, 0.01, "Online total Amount treats null as 0");

  const avgAmountKey = Object.keys(onlineItem.metrics).find((k) => k.startsWith("Avg Amount per"));
  assert.ok(avgAmountKey, "Derived Avg Amount metric must exist despite nulls");

  const distinctInvoices = onlineItem.metrics["Order Count"];
  assert.ok(distinctInvoices > 0, "Order count must be positive");
  almostEqual(onlineItem.metrics[avgAmountKey!], onlineAmount / distinctInvoices, 0.01, "Avg Amount computed correctly with nulls");

  console.log("  TEST 6 passed: null values handled gracefully");
}

// ===========================================================================
// TEST 7: Zero denominator — a group with 0 entities should not produce NaN/Infinity
// ===========================================================================
{
  const emptyGroupDataset: SelectedDataset = {
    worksheetName: "Sheet1",
    rangeAddress: "A1:C2",
    rowCount: 1,
    columnCount: 3,
    values: [
      ["ItemRef", "Type", "Value"],
      ["ITEM1",   "A",    100],
    ],
    text: [
      ["ItemRef", "Type", "Value"],
      ["ITEM1",   "A",    "100"],
    ],
  };

  const result = executeAnalysisPlan(
    plan([compareOp(["Type"], ["Value"])]),
    emptyGroupDataset,
    { ItemRef: "text", Type: "text", Value: "number" }
  );

  for (const item of result.comparisons[0]?.items ?? []) {
    for (const [key, value] of Object.entries(item.metrics)) {
      assert.ok(Number.isFinite(value), `Metric '${key}' in group '${item.group}' must be finite, got ${value}`);
    }
  }

  console.log("  TEST 7 passed: no NaN/Infinity in derived metrics");
}

// ===========================================================================
// TEST 8: Evidence formatting includes derived metrics
// ===========================================================================
{
  const result = executeAnalysisPlan(
    plan([compareOp(["Acquisition_Source"], ["MRR_INR"])]),
    subscriptionDataset,
    subscriptionFieldTypes
  );

  const evidence = createFormattedEvidence(result);
  const evidenceText = evidence.join("\n");

  assert.ok(evidenceText.includes("Avg MRR_INR per"), "Evidence must contain 'Avg MRR_INR per' derived metric");

  const referralLine = evidence.find((line) => line.includes("Referral") && line.includes("Avg MRR_INR per"));
  assert.ok(referralLine, "Evidence must include a line for Referral with derived MRR average");

  console.log("  TEST 8 passed: evidence formatting includes derived metrics");
}

// ===========================================================================
// TEST 9: Multiple dimensions — derived metrics work in cross-comparisons
// ===========================================================================
{
  const result = executeAnalysisPlan(
    plan([{
      id: "cross_region_product",
      type: "compare_cross",
      fields: [],
      dimensions: ["Region", "Product"],
      metrics: ["Profit"],
      aggregation: "sum",
      filters: [],
      sort: "descending",
      limit: 20,
      metricName: null,
    }]),
    ecommerceDataset,
    ecommerceFieldTypes
  );

  assert.ok(result.crossComparisons.length > 0, "Cross-comparison must be produced for compare_cross");

  const northWidgetItem = result.crossComparisons[0].items.find(
    (item) => item.groupA === "North" && item.groupB === "Widget"
  );
  assert.ok(northWidgetItem, "North/Widget cross-comparison item must exist");
  const avgProfitKey = Object.keys(northWidgetItem.metrics).find((k) => k.startsWith("Avg Profit per"));
  assert.ok(avgProfitKey, "Cross-comparison items must have derived per-entity metrics");
  const northWidgetProfit = 200 + 360;
  const northWidgetOrders = 2;
  almostEqual(northWidgetItem.metrics[avgProfitKey!], northWidgetProfit / northWidgetOrders, 0.01, "Cross-comparison derived metric correctness");

  console.log("  TEST 9 passed: derived metrics in cross-comparisons");
}

// ===========================================================================
// TEST 10: Regression — existing Revenue/Profit analysis still works correctly
// ===========================================================================
{
  const result = executeAnalysisPlan(
    plan([compareOp(["Region"], ["Revenue"])]),
    ecommerceDataset,
    ecommerceFieldTypes
  );

  const northItem = result.comparisons[0].items.find((item) => item.group === "North");
  const southItem = result.comparisons[0].items.find((item) => item.group === "South");
  assert.ok(northItem && southItem, "Both regions must exist");

  assert.equal(northItem.metrics["Revenue"], 3700, "North revenue = 1000 + 1500 + 1200");
  assert.equal(southItem.metrics["Revenue"], 1800, "South revenue = 800 + 600 + 400");
  assert.equal(northItem.metrics["Order Count"], 3, "North has 3 orders");
  assert.equal(southItem.metrics["Order Count"], 3, "South has 3 orders");
  assert.ok(northItem.metrics["Average Order Value"] !== undefined, "AOV must still be computed for revenue-like fields");
  almostEqual(northItem.metrics["Average Order Value"], 3700 / 3, 0.01, "North AOV = 3700/3");

  assert.ok(northItem.rank < southItem.rank, "North ranked higher than South by revenue");

  const evidence = createFormattedEvidence(result);
  const evidenceText = evidence.join("\n");
  assert.ok(evidenceText.includes("North"), "Evidence must reference North");
  assert.ok(evidenceText.includes("South"), "Evidence must reference South");

  console.log("  TEST 10 passed: existing analysis regression check");
}

console.log("\nAll 10 derived metrics regression tests passed");
