// Generic, regex-based field-role detection shared by the heuristic planner, the calculation
// engine, and evidence formatting. None of these match a literal column name like "Revenue" or
// "Profit" — a dataset that calls the same concepts "Sales"/"NetIncome"/"Target Sales" must get
// the same multi-metric comparisons and exact weighted-margin evidence as the sample dataset does.

const targetLikePattern = /target|goal|budget|forecast|plan(?:ned)?/i;
const revenueLikePattern = /revenue|sales|turnover|gross\s*amount|income(?!.*net)/i;
const profitLikePattern = /\bprofit\b|\bearnings\b|net\s*income|\bmargin\s*\$|net\s*revenue/i;
const marginPattern = /margin/i;
const costLikePattern = /\bcost\b|cogs|expense/i;
const statusLikePattern = /\bstatus\b/i;
const returnOrCancelPattern = /return|refund|cancel/i;

function findByPattern(fieldNames: string[], pattern: RegExp, exclude?: RegExp): string | null {
  return fieldNames.find((name) => pattern.test(name) && !(exclude && exclude.test(name))) ?? null;
}

export function findRevenueField(fieldNames: string[]): string | null {
  return findByPattern(fieldNames, revenueLikePattern, targetLikePattern);
}

export function findProfitField(fieldNames: string[]): string | null {
  return findByPattern(fieldNames, profitLikePattern, marginPattern);
}

export function findCostField(fieldNames: string[]): string | null {
  return findByPattern(fieldNames, costLikePattern, targetLikePattern);
}

// Finds a target/goal/budget figure for a given base metric (e.g. "Target Revenue" for
// "Revenue"). Prefers a target field that also names the base metric; falls back to any
// target-like field so a lone "Target" or "Budget" column still resolves.
export function findTargetField(fieldNames: string[], baseField: string | null): string | null {
  const targetFields = fieldNames.filter((name) => targetLikePattern.test(name));

  if (targetFields.length === 0) {
    return null;
  }

  if (baseField) {
    const matchingBase = targetFields.find((name) => name.toLowerCase().includes(baseField.toLowerCase()));

    if (matchingBase) {
      return matchingBase;
    }
  }

  return targetFields[0];
}

export function findStatusField(fieldNames: string[]): string | null {
  return findByPattern(fieldNames, statusLikePattern);
}

export function findDiscountField(fieldNames: string[]): string | null {
  return findByPattern(fieldNames, /discount/i);
}

export function isReturnOrCancelStatus(value: unknown): boolean {
  return typeof value === "string" && returnOrCancelPattern.test(value);
}
