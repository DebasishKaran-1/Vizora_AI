// Regression coverage for routing between analytical questions and real Excel-modification
// actions. The root-cause bug: inferAddCalculatedColumn used to trigger on a bare "margin" keyword
// ANYWHERE in the prompt, so an analytical question that merely asked Vizora to calculate and
// explain a margin (e.g. an executive summary) got silently hijacked into adding a spreadsheet
// column instead of answering the question. The fix requires an explicit add/insert/create/make/
// calculate/compute verb in the same clause as "column" or "margin".
import assert from "node:assert/strict";
import { inferSpreadsheetAction } from "../src/taskpane/utils/spreadsheetActionHeuristics";
import { salesDataProfile, salesDataset } from "./fixtures/salesDataset50";

function action(prompt: string) {
  return inferSpreadsheetAction(prompt, salesDataset, salesDataProfile);
}

// Analytical questions that merely mention "margin" must never create a column.
assert.equal(action("Give me an executive summary of this dataset. Calculate total revenue, total profit, total cost, overall profit margin, total orders, and total quantity sold."), null);
assert.equal(action("Conduct a profitability driver investigation. Calculate revenue, profit, cost, weighted margin, order count, and profit contribution for each relevant grouping."), null);
assert.equal(action("What is the overall profit margin?"), null);
assert.equal(action("Compare regions by revenue, profit, and profit margin."), null);

// Genuine, explicit edit requests must still work.
assert.deepEqual(action("Add a profit margin column to this sheet."), { type: "add_calculated_column", name: "Profit Margin %", formula: "ratio", left: "Profit", right: "Revenue", asPercent: true });
assert.deepEqual(action("Add profit margin to the sheet."), { type: "add_calculated_column", name: "Profit Margin %", formula: "ratio", left: "Profit", right: "Revenue", asPercent: true });
assert.equal(action("Create a column for Cost divided by Quantity.")?.type, "add_calculated_column");

// Other spreadsheet actions are unaffected by the margin-routing fix.
assert.deepEqual(action("Sort by Revenue descending."), { type: "sort", column: "Revenue", ascending: false });
assert.equal(action("Remove duplicate rows.")?.type, "remove_duplicates");

console.log("spreadsheetActionRouting tests passed");
