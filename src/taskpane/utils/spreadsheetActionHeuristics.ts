import type { DataProfile } from "../types/dataProfile";
import type { SelectedDataset } from "../../shared/analysis/analysisPlan";

// A small, whitelisted vocabulary of real Excel operations Vizora can execute directly from one
// prompt. Deliberately NOT "run arbitrary code the LLM wrote" — every action here is a fixed,
// validated shape with a deterministic executor (see excelService.ts), the same anti-hallucination
// principle the analysis engine already follows: infer parameters from the prompt and the actual
// data, never invent a column, value, or number that isn't there. When a prompt doesn't clearly
// resolve to one of these, return null and let the normal analysis/chat flow handle it instead of
// guessing at a destructive action.

export type FilterOperator = "equals" | "notEquals" | "greaterThan" | "lessThan" | "greaterOrEqual" | "lessOrEqual";
export type CalculatedColumnFormula = "ratio" | "sum" | "difference";

export interface SortAction {
  type: "sort";
  column: string;
  ascending: boolean;
}

export interface RemoveDuplicatesAction {
  type: "remove_duplicates";
}

export interface FilterAction {
  type: "filter";
  column: string;
  operator: FilterOperator;
  value: string | number;
}

export interface AddCalculatedColumnAction {
  type: "add_calculated_column";
  name: string;
  formula: CalculatedColumnFormula;
  left: string;
  right: string;
  asPercent: boolean;
}

export interface ConditionalFormatAction {
  type: "conditional_format";
  column: string;
  rule: "greaterThan" | "lessThan";
  value: number;
  color: string;
}

export type SpreadsheetAction = SortAction | RemoveDuplicatesAction | FilterAction | AddCalculatedColumnAction | ConditionalFormatAction;

function numericFields(dataProfile: DataProfile): string[] {
  return dataProfile.columns.filter((column) => column.type === "number").map((column) => column.name);
}

function categoricalFields(dataProfile: DataProfile): string[] {
  return dataProfile.columns.filter((column) => column.type === "text" || column.type === "boolean").map((column) => column.name);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Picks the column whose name is mentioned in the prompt, preferring the longest (most specific)
// match and, among ties, the one mentioned earliest — so "sort by profit margin" (if such a column
// existed) would win over a shorter partial match.
export function findColumnMention(prompt: string, columnNames: string[]): string | null {
  const lower = prompt.toLowerCase();
  const matches = columnNames
    .map((name) => ({ name, index: lower.indexOf(name.toLowerCase()) }))
    .filter((match) => match.index !== -1);

  if (matches.length === 0) {
    return null;
  }

  matches.sort((a, b) => b.name.length - a.name.length || a.index - b.index);
  return matches[0].name;
}

// Finds a specific data VALUE the prompt names (e.g. "only show North") by checking actual column
// values, not just column names — mirrors resolveFocusGroup in the server-side analysis heuristics.
function findValueMention(prompt: string, dataset: SelectedDataset, dataProfile: DataProfile): { column: string; value: string } | null {
  const lower = prompt.toLowerCase();
  const headers = dataProfile.columns.map((column) => column.name);

  for (const field of categoricalFields(dataProfile)) {
    const columnIndex = headers.indexOf(field);

    if (columnIndex === -1) {
      continue;
    }

    const seen = new Set<string>();

    for (const row of dataset.values.slice(1)) {
      const raw = row[columnIndex];

      if (typeof raw !== "string" || !raw.trim() || seen.has(raw)) {
        continue;
      }

      seen.add(raw);

      if (new RegExp(`\\b${escapeRegExp(raw.toLowerCase())}\\b`).test(lower)) {
        return { column: field, value: raw };
      }
    }
  }

  return null;
}

function inferSort(prompt: string, dataProfile: DataProfile): SortAction | null {
  if (!/\bsort\b/i.test(prompt)) {
    return null;
  }

  const column = findColumnMention(prompt, dataProfile.columns.map((c) => c.name));

  if (!column) {
    return null;
  }

  const descending = /\b(desc|descending|highest|largest|top|high to low)\b/i.test(prompt);

  // Default to ascending (Excel's own default sort order) when the prompt names no direction.
  return { type: "sort", column, ascending: !descending };
}

function inferRemoveDuplicates(prompt: string): RemoveDuplicatesAction | null {
  return /remove\s+duplicate|de-?dupe|delete\s+duplicate|drop\s+duplicate/i.test(prompt) ? { type: "remove_duplicates" } : null;
}

function inferFilter(prompt: string, dataset: SelectedDataset, dataProfile: DataProfile): FilterAction | null {
  if (!/\b(filter|only show|show only|where)\b/i.test(prompt)) {
    return null;
  }

  const valueMention = findValueMention(prompt, dataset, dataProfile);

  if (valueMention) {
    return { type: "filter", column: valueMention.column, operator: "equals", value: valueMention.value };
  }

  const column = findColumnMention(prompt, numericFields(dataProfile));

  if (!column) {
    return null;
  }

  const numberMatch = prompt.match(/-?\d+(\.\d+)?/);

  if (!numberMatch) {
    return null;
  }

  const value = Number(numberMatch[0]);
  let operator: FilterOperator = "equals";

  if (/>=|at least|greater than or equal/i.test(prompt)) operator = "greaterOrEqual";
  else if (/<=|at most|less than or equal/i.test(prompt)) operator = "lessOrEqual";
  else if (/>|greater than|above|over/i.test(prompt)) operator = "greaterThan";
  else if (/<|less than|below|under/i.test(prompt)) operator = "lessThan";
  else if (/!=|not equal|is not/i.test(prompt)) operator = "notEquals";

  return { type: "filter", column, operator, value };
}

function inferConditionalFormat(prompt: string, dataProfile: DataProfile): ConditionalFormatAction | null {
  if (!/highlight|conditional\s*format|colou?r\s*code/i.test(prompt)) {
    return null;
  }

  const column = findColumnMention(prompt, numericFields(dataProfile));

  if (!column) {
    return null;
  }

  const colorMatch = prompt.match(/\b(red|green|yellow|orange|blue)\b/i);
  const thresholdMatch = prompt.match(/(?:greater than|above|over)\s*(-?\d+(\.\d+)?)/i) ?? prompt.match(/(?:less than|below|under)\s*(-?\d+(\.\d+)?)/i);

  if (/greater than|above|over/i.test(prompt) && thresholdMatch) {
    return { type: "conditional_format", column, rule: "greaterThan", value: Number(thresholdMatch[1]), color: colorMatch?.[1].toLowerCase() ?? "green" };
  }

  if (/less than|below|under/i.test(prompt) && thresholdMatch) {
    return { type: "conditional_format", column, rule: "lessThan", value: Number(thresholdMatch[1]), color: colorMatch?.[1].toLowerCase() ?? "red" };
  }

  if (/negative|below zero/i.test(prompt)) {
    return { type: "conditional_format", column, rule: "lessThan", value: 0, color: colorMatch?.[1].toLowerCase() ?? "red" };
  }

  if (/positive|above zero/i.test(prompt)) {
    return { type: "conditional_format", column, rule: "greaterThan", value: 0, color: colorMatch?.[1].toLowerCase() ?? "green" };
  }

  return null;
}

function inferAddCalculatedColumn(prompt: string, dataProfile: DataProfile): AddCalculatedColumnAction | null {
  // Require an explicit, imperative edit request — an add/insert/create/make/calculate/compute
  // verb in the SAME clause as "column" (or, for the margin shortcut, as "margin" itself). Matching
  // on a bare "margin" anywhere in the prompt (the old behavior) hijacked ordinary analytical
  // questions that merely ask Vizora to calculate and explain a margin — e.g. "Give me an executive
  // summary... Calculate total revenue, total profit, ..., overall profit margin, ..." — into
  // silently adding a spreadsheet column instead of answering the question. Clauses are split on
  // sentence-ending punctuation so a verb in one sentence can't pair with a noun in another.
  const explicitColumnVerb = /\b(add|insert|create|make|calculate|compute)\b[^.?!]*\bcolumns?\b/i.test(prompt);
  const explicitMarginColumn = /\b(add|insert|create|make)\b[^.?!]*\bmargin\b/i.test(prompt);

  if (!explicitColumnVerb && !explicitMarginColumn) {
    return null;
  }

  const numeric = numericFields(dataProfile);

  if (/margin/i.test(prompt) && numeric.includes("Profit") && numeric.includes("Revenue")) {
    return { type: "add_calculated_column", name: "Profit Margin %", formula: "ratio", left: "Profit", right: "Revenue", asPercent: true };
  }

  const lower = prompt.toLowerCase();
  const mentioned = numeric
    .map((name) => ({ name, index: lower.indexOf(name.toLowerCase()) }))
    .filter((match) => match.index !== -1)
    .sort((a, b) => a.index - b.index);

  if (mentioned.length < 2) {
    return null;
  }

  const [left, right] = mentioned;
  const between = prompt.slice(left.index + left.name.length, right.index);
  const asPercent = /percent|%|margin/i.test(prompt);

  let formula: CalculatedColumnFormula = "ratio";
  if (/plus|sum|total|\+/i.test(between)) formula = "sum";
  else if (/minus|difference|-/i.test(between)) formula = "difference";
  else if (/per|ratio|over|percent of|\/|divided by/i.test(between)) formula = "ratio";

  const symbol = formula === "ratio" ? "/" : formula === "sum" ? "+" : "-";
  const name = `${left.name} ${symbol} ${right.name}${asPercent ? " %" : ""}`;

  return { type: "add_calculated_column", name, formula, left: left.name, right: right.name, asPercent };
}

// Tries each action family in a fixed, safety-ordered priority (destructive/structural requests
// read more specifically than vague ones), returning the first confident match.
export function inferSpreadsheetAction(prompt: string, dataset: SelectedDataset, dataProfile: DataProfile): SpreadsheetAction | null {
  return (
    inferRemoveDuplicates(prompt) ??
    inferSort(prompt, dataProfile) ??
    inferConditionalFormat(prompt, dataProfile) ??
    inferAddCalculatedColumn(prompt, dataProfile) ??
    inferFilter(prompt, dataset, dataProfile)
  );
}
