import type { DataProfile } from "../../src/taskpane/types/dataProfile";
import type { AnalysisFocusGroup, AnalysisOperation, AnalysisPlan, AnalysisState, AnalystIntent, SelectedDataset } from "../../src/shared/analysis/analysisPlan";
import { findProfitField, findRevenueField } from "../../src/shared/analysis/metricSemantics";

const emptyState: AnalysisState = {
  lastIntent: null,
  lastMetric: null,
  lastDimension: null,
  lastFilters: [],
  lastComparedGroups: [],
  lastAnalysisSummary: null,
  lastFocusGroup: null
};

function operation(overrides: Partial<AnalysisOperation>): AnalysisOperation {
  return {
    id: overrides.id ?? "analysis_operation",
    type: overrides.type ?? "aggregate",
    fields: overrides.fields ?? [],
    dimensions: overrides.dimensions ?? [],
    metrics: overrides.metrics ?? [],
    aggregation: overrides.aggregation ?? "sum",
    filters: overrides.filters ?? [],
    sort: overrides.sort ?? "descending",
    limit: overrides.limit ?? null,
    metricName: overrides.metricName ?? null
  };
}

function findField(dataProfile: DataProfile, names: string[]): string | null {
  const normalized = new Map(dataProfile.columns.map((column) => [column.name.toLowerCase(), column.name]));

  for (const name of names) {
    const match = normalized.get(name.toLowerCase());

    if (match) {
      return match;
    }
  }

  return null;
}

function numericFields(dataProfile: DataProfile): string[] {
  return dataProfile.columns.filter((column) => column.type === "number").map((column) => column.name);
}

function categoricalFields(dataProfile: DataProfile): string[] {
  return dataProfile.columns.filter((column) => column.type === "text" || column.type === "boolean").map((column) => column.name);
}

function dateField(dataProfile: DataProfile): string | null {
  return dataProfile.columns.find((column) => column.type === "date")?.name ?? findField(dataProfile, ["Date", "Time", "Month", "Period"]);
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

// Finds a specific data VALUE the prompt names (e.g. "South"), as opposed to inferMetric/inferDimension
// which only match COLUMN NAMES. This is what lets a follow-up like "Which product is driving that?"
// resolve to the group the user is actually discussing rather than defaulting to the top-ranked one.
export function resolveFocusGroup(prompt: string, dataset: SelectedDataset, dataProfile: DataProfile): AnalysisFocusGroup | null {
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
        return { dimension: field, value: raw };
      }
    }
  }

  return null;
}

// When a focus group is active (e.g. Region=South) but the caller's inferred dimension IS the
// focus's own dimension, breaking down by that same dimension would be circular (comparing
// regions again instead of explaining South). Prefer a different categorical field instead.
function resolveBreakdownDimension(dimension: string | null, focus: AnalysisFocusGroup | null, categorical: string[]): string | null {
  if (!focus || dimension !== focus.dimension) {
    return dimension;
  }

  return categorical.find((field) => field !== focus.dimension) ?? dimension;
}

function focusFilters(breakdownDimension: string | null, focus: AnalysisFocusGroup | null, fallback: AnalysisOperation["filters"]): AnalysisOperation["filters"] {
  if (focus && breakdownDimension !== focus.dimension) {
    return [{ field: focus.dimension, operator: "equals", value: focus.value }];
  }

  return fallback;
}

// "Show the top five products BY TOTAL PROFIT. Include total revenue, ..., quantity sold, ..." —
// the metric right after "by" is what the user wants ranked/sorted on; a metric merely listed
// elsewhere among several things to include (here, "quantity sold") is not the same ask and must
// not win just because it happens to appear earlier in the dataset's own column order.
function inferRankingMetric(prompt: string, dataProfile: DataProfile): string | null {
  const lower = prompt.toLowerCase();
  const known = numericFields(dataProfile);
  const byMatch = lower.match(/\bby\s+(?:total\s+|absolute\s+|weighted\s+)?([a-z][a-z0-9 ]*)/);

  if (!byMatch) {
    return null;
  }

  const phrase = byMatch[1].trim();
  return known.find((field) => phrase.startsWith(field.toLowerCase()) || phrase.startsWith(humanize(field))) ?? null;
}

const numberWords: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10 };

// "Compare all product categories... Also show the top five products by absolute profit." names a
// SECOND, differently-scoped ranking ("top N <dimension>") on top of the primary comparison — a
// plain dimension/metric inference only ever covers the one dimension already being compared, so
// without this the second ask (here, a Product-level ranking) is silently dropped entirely. Works
// for any categorical field, not just "Product": matches "top N <field-name-plural>" generically.
function inferSecondaryRanking(
  prompt: string,
  dataProfile: DataProfile,
  excludeDimensions: (string | null)[],
  numericFieldNames: string[],
  revenueField: string | null,
  profitField: string | null
): { dimension: string; metric: string; limit: number } | null {
  const lower = prompt.toLowerCase();

  for (const field of categoricalFields(dataProfile)) {
    if (excludeDimensions.includes(field)) {
      continue;
    }

    const name = humanize(field).toLowerCase();
    const match = lower.match(new RegExp(`\\btop\\s+(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)\\s+(?:and\\s+bottom\\s+(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten)\\s+)?${name}s?\\b([^.?!]*)`, "i"));

    if (!match) {
      continue;
    }

    const tail = match[2] ?? "";
    const byMatch = tail.match(/\bby\s+(?:total\s+|absolute\s+|weighted\s+)?([a-z][a-z0-9 ]*)/);
    const phrase = byMatch?.[1].trim();
    const metric = (phrase && numericFieldNames.find((candidate) => phrase.startsWith(candidate.toLowerCase()) || phrase.startsWith(humanize(candidate)))) || profitField || revenueField || numericFieldNames[0] || null;

    if (!metric) {
      continue;
    }

    const countToken = match[1].toLowerCase();
    const limit = /^\d+$/.test(countToken) ? parseInt(countToken, 10) : numberWords[countToken] ?? 5;

    return { dimension: field, metric, limit };
  }

  return null;
}

function inferSecondaryBottomRanking(
  prompt: string,
  dataProfile: DataProfile,
  excludeDimensions: (string | null)[],
  numericFieldNames: string[],
  revenueField: string | null,
  profitField: string | null
): { dimension: string; metric: string; limit: number } | null {
  const lower = prompt.toLowerCase();

  for (const field of categoricalFields(dataProfile)) {
    if (excludeDimensions.includes(field)) {
      continue;
    }

    const name = humanize(field).toLowerCase();
    const match = lower.match(new RegExp(`\\bbottom\\s+(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)\\s+(?:and\\s+top\\s+(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten)\\s+)?${name}s?\\b([^.?!]*)`, "i"));
    const altMatch = !match ? lower.match(new RegExp(`\\btop\\s+(?:\\d+|one|two|three|four|five|six|seven|eight|nine|ten)\\s+and\\s+bottom\\s+(\\d+|one|two|three|four|five|six|seven|eight|nine|ten)\\s+${name}s?\\b([^.?!]*)`, "i")) : null;
    const m = match ?? altMatch;

    if (!m) {
      continue;
    }

    const tail = m[2] ?? "";
    const byMatch = tail.match(/\bby\s+(?:total\s+|absolute\s+|weighted\s+)?([a-z][a-z0-9 ]*)/);
    const phrase = byMatch?.[1].trim();
    const metric = (phrase && numericFieldNames.find((candidate) => phrase.startsWith(candidate.toLowerCase()) || phrase.startsWith(humanize(candidate)))) || profitField || revenueField || numericFieldNames[0] || null;

    if (!metric) {
      continue;
    }

    const countToken = m[1].toLowerCase();
    const limit = /^\d+$/.test(countToken) ? parseInt(countToken, 10) : numberWords[countToken] ?? 5;

    return { dimension: field, metric, limit };
  }

  return null;
}

function prefixMatchesField(promptLower: string, field: string): boolean {
  const fieldLower = field.toLowerCase();
  const parts = fieldLower.split(/[_\-\s]+/);
  const leadingPart = parts[0];
  if (leadingPart && leadingPart.length >= 3) {
    const pattern = new RegExp(`\\b${escapeRegExp(leadingPart)}\\b`);
    if (pattern.test(promptLower)) return true;
  }
  if (parts.length > 1) {
    const noSuffix = parts.slice(0, -1).join("_");
    if (noSuffix.length >= 3 && promptLower.includes(noSuffix)) return true;
  }
  return false;
}

function inferAllNamedMetrics(prompt: string, dataProfile: DataProfile, exclude: string | null): string[] {
  const lower = prompt.toLowerCase();
  const known = numericFields(dataProfile);
  return known.filter((field) => {
    if (field === exclude) return false;
    return lower.includes(field.toLowerCase()) || lower.includes(humanize(field)) || prefixMatchesField(lower, field);
  });
}

function inferMetric(prompt: string, dataProfile: DataProfile, state: AnalysisState): string | null {
  const lower = prompt.toLowerCase();
  const known = numericFields(dataProfile);
  const rankingMetric = inferRankingMetric(prompt, dataProfile);

  if (rankingMetric) {
    return rankingMetric;
  }

  // A revenue- or profit-like field wins over any other numeric field mentioned in the same
  // prompt (e.g. "investigate whether discounts, QUANTITY, or cost patterns are associated with
  // PROFITABILITY" names quantity only as a candidate factor, not the thing to analyze) — without
  // this, whichever field happens to come first in the dataset's own column order would win
  // regardless of which one the question is actually about.
  const revenueLikeField = findRevenueField(known);
  const profitLikeField = findProfitField(known);
  const prioritized = [profitLikeField, revenueLikeField, ...known].filter((field, index, all): field is string => field !== null && all.indexOf(field) === index);
  const byPrompt = prioritized.find((field) => lower.includes(field.toLowerCase()) || lower.includes(humanize(field)));

  if (byPrompt) {
    return byPrompt;
  }

  // Prefix matching: "MRR" in the prompt matches column "MRR_INR", "revenue" matches
  // "Revenue_USD" — the leading segment of a compound column name (before the first separator)
  // is treated as a word-boundary match against the prompt.
  const byPrefix = prioritized.find((field) => prefixMatchesField(lower, field));
  if (byPrefix) {
    return byPrefix;
  }

  if (lower.includes("profit") && known.includes("Profit")) {
    return "Profit";
  }

  if (lower.includes("revenue") && known.includes("Revenue")) {
    return "Revenue";
  }

  return state.lastMetric && known.includes(state.lastMetric) ? state.lastMetric : known.find((field) => /revenue|sales|amount|profit/i.test(field)) ?? known[0] ?? null;
}

function mentionsUnavailableField(prompt: string, dataProfile: DataProfile): string | null {
  const lower = prompt.toLowerCase();
  const columnNames = dataProfile.columns.map((column) => column.name.toLowerCase());
  const requestedFields = ["country", "city", "state", "customer", "channel", "department"];

  return (
    requestedFields.find((field) => {
      // A compound real column (e.g. "CustomerSegment") already covers the concept, even though
      // no column is named exactly "customer" — checking for an exact name match (the old
      // behavior) wrongly refused requests like "compare customers" when CustomerSegment exists.
      if (columnNames.some((name) => name.includes(field))) {
        return false;
      }

      // Only treat the word as a request for that FIELD when it reads like one ("by region",
      // "region column") — otherwise ordinary English usage (e.g. "clearly state that...") gets
      // misread as a request for a nonexistent "State" column.
      const asDimension = new RegExp(`\\b(?:by|per|across|within|group(?:ed)? by|segment(?:ed)? by|broken? down by)\\s+${field}s?\\b`, "i");
      const asColumnWord = new RegExp(`\\b${field}s?\\s+(?:column|field|breakdown|data|wise|level)\\b`, "i");

      return asDimension.test(lower) || asColumnWord.test(lower);
    }) ?? null
  );
}

function wantsTimeBucket(lower: string): boolean {
  return /\bmonth(ly)?\b|\bweek(ly)?\b|\bquarter(ly)?\b|\byear(ly)?\b/.test(lower);
}

// "Revenue by month and region", "Profit by customer segment and sales channel" — detects genuine
// two-dimension (or more) breakdown requests generically (by resolved dimension, never a literal
// column name), requiring the prompt to actually join groupings with "and" so an unrelated "and"
// (e.g. "revenue and profit by region", which joins two METRICS) doesn't misfire: that case can't
// resolve a second categorical dimension, so it falls through safely. When 3+ dimensions are named
// (e.g. "category, region, customer segment, and sales channel"), returns consecutive pairs
// (category×region, region×segment, segment×channel) rather than every combination, to avoid
// combinatorial explosion while still covering a sensible, bounded set of the requested combos.
function resolveCrossDimensions(prompt: string, dataProfile: DataProfile, dataset: SelectedDataset, primaryDimension: string | null, date: string | null): { dimA: string; dimB: string }[] {
  const lower = prompt.toLowerCase();

  if (!/\band\b/.test(lower)) {
    return [];
  }

  const otherCategorical = inferAllMentionedDimensions(prompt, dataProfile, dataset, primaryDimension, 6);
  const allDims = primaryDimension ? [primaryDimension, ...otherCategorical] : otherCategorical;

  // "Category by Region, Category by SalesChannel, Region by CustomerSegment" — the user
  // explicitly names which cross pairs to analyze. Parse "X by Y" patterns and resolve them
  // to actual column names, so the generated plan matches the request exactly rather than
  // falling back to the consecutive-chain heuristic below.
  const explicitPairs: { dimA: string; dimB: string }[] = [];
  const byPairPattern = /(\w[\w\s]*?)\s+by\s+(\w[\w\s]*?)(?=[,.]|\s+and\s|\s+(?:\w[\w\s]*?\s+by)|$)/gi;
  let byMatch: RegExpExecArray | null;
  const allCategorical = categoricalFields(dataProfile);
  const resolveField = (phrase: string): string | null => {
    const p = phrase.trim().replace(/[.,;?!()]+$/, "").replace(/^[.,;?!()]+/, "").trim().toLowerCase();
    if (p.length === 0) return null;
    return allCategorical.find((f) => f.toLowerCase() === p || humanize(f) === p || `${humanize(f)}s` === p) ?? null;
  };

  while ((byMatch = byPairPattern.exec(lower)) !== null) {
    const dimA = resolveField(byMatch[1]);
    const dimB = resolveField(byMatch[2]);
    if (dimA && dimB && dimA !== dimB && !explicitPairs.some((p) => p.dimA === dimA && p.dimB === dimB)) {
      explicitPairs.push({ dimA, dimB });
    }
  }

  // "interaction between X and Y, A and B" — comma-separated "X and Y" pairs after "between" or "interaction"
  const interactionMatch = lower.match(/(?:interaction|relationship|interplay)\s+(?:between|of|among)\s+([\s\S]+?)(?:\s+to\s+identify|\s+for\s+|\s*$)/i);
  if (interactionMatch) {
    const pairsText = interactionMatch[1];
    const pairSegments = pairsText.split(/,\s*(?:and\s+)?/).filter(Boolean);
    for (const seg of pairSegments) {
      const andParts = seg.trim().split(/\s+and\s+/);
      if (andParts.length === 2) {
        const dimA = resolveField(andParts[0].trim());
        const dimB = resolveField(andParts[1].trim());
        if (dimA && dimB && dimA !== dimB && !explicitPairs.some((p) => (p.dimA === dimA && p.dimB === dimB) || (p.dimA === dimB && p.dimB === dimA))) {
          explicitPairs.push({ dimA, dimB });
        }
      }
    }
  }

  // "CustomerSegment × Product" cross notation (Unicode multiplication sign U+00D7)
  if (lower.includes("×")) {
    const crossParts = lower.split("×");
    for (let ci = 0; ci < crossParts.length - 1; ci++) {
      const beforeWords = crossParts[ci].trim().split(/\s+/);
      const afterWords = crossParts[ci + 1].trim().split(/\s+/);
      let foundA: string | null = null;
      for (const len of [2, 1]) {
        foundA = resolveField(beforeWords.slice(-len).join(" "));
        if (foundA) break;
      }
      if (!foundA) continue;
      let foundB: string | null = null;
      for (const len of [2, 1]) {
        foundB = resolveField(afterWords.slice(0, len).join(" "));
        if (foundB) break;
      }
      if (foundB && foundA !== foundB && !explicitPairs.some((p) => p.dimA === foundA && p.dimB === foundB)) {
        explicitPairs.push({ dimA: foundA, dimB: foundB });
      }
    }
  }

  if (explicitPairs.length > 0) {
    return explicitPairs.slice(0, 6);
  }

  if (allDims.length > 1) {
    const pairs: { dimA: string; dimB: string }[] = [];

    for (let index = 0; index < allDims.length - 1; index += 1) {
      pairs.push({ dimA: allDims[index], dimB: allDims[index + 1] });
    }

    return pairs;
  }

  if (date && wantsTimeBucket(lower)) {
    const otherDimension = otherCategorical[0] ?? (primaryDimension && primaryDimension !== date ? primaryDimension : null);

    if (otherDimension) {
      return [{ dimA: date, dimB: otherDimension }];
    }
  }

  return [];
}

function requestedTrendWithoutDate(prompt: string, dataProfile: DataProfile): boolean {
  return /trend|over time|improving|momentum/.test(prompt.toLowerCase()) && !dateField(dataProfile);
}

function requestedCorrelationWithoutEnoughNumbers(prompt: string, dataProfile: DataProfile): boolean {
  return /correlat|related|relationship/.test(prompt.toLowerCase()) && numericFields(dataProfile).length < 2;
}

// Blank header cells become placeholder names (e.g. "Column 2") with type "unknown" (see
// createDataProfile.ts). If almost every column is like that, the selection is very likely raw
// delimited text that was pasted into a single cell/column instead of real tabular data.
function looksLikeUnsplitData(dataProfile: DataProfile): boolean {
  const usable = dataProfile.columns.filter((column) => column.type !== "unknown").length;
  return dataProfile.columns.length > 2 && usable <= 1;
}

// "CustomerSegment" -> "customer segment", "MarketingSource" -> "marketing source" — compound
// column names are rarely typed as one word by a real user, so matching only the collapsed form
// (as the raw-substring check below does) misses almost every natural phrasing of them.
function humanize(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
}

// When a prompt names several of a column's own VALUES (e.g. "Consumer, Small Business,
// Mid-Market, and Enterprise") without ever saying the column's name, that's a stronger signal of
// the intended dimension than any name-matching heuristic — especially for a compound name like
// "CustomerSegment" that a user would never type as one word. Requires 2+ distinct values to
// avoid a false positive from one incidentally-matching value.
function inferDimensionByValues(prompt: string, dataset: SelectedDataset, dataProfile: DataProfile): string | null {
  const lower = prompt.toLowerCase();
  const headers = dataProfile.columns.map((column) => column.name);
  let best: { field: string; matches: number } | null = null;

  for (const field of categoricalFields(dataProfile)) {
    const columnIndex = headers.indexOf(field);

    if (columnIndex === -1) {
      continue;
    }

    const seen = new Set<string>();
    let matches = 0;

    for (const row of dataset.values.slice(1)) {
      const raw = row[columnIndex];

      if (typeof raw !== "string" || !raw.trim() || seen.has(raw)) {
        continue;
      }

      seen.add(raw);

      if (new RegExp(`\\b${escapeRegExp(raw.toLowerCase())}\\b`).test(lower)) {
        matches += 1;
      }
    }

    if (matches >= 2 && (!best || matches > best.matches)) {
      best = { field, matches };
    }
  }

  return best?.field ?? null;
}

function distinctValueCount(dataset: SelectedDataset, dataProfile: DataProfile, field: string): number {
  const headers = dataProfile.columns.map((column) => column.name);
  const columnIndex = headers.indexOf(field);

  if (columnIndex === -1) {
    return 0;
  }

  const seen = new Set<string>();

  for (const row of dataset.values.slice(1)) {
    const raw = row[columnIndex];

    if (raw === null || raw === undefined || raw === "") {
      continue;
    }

    seen.add(String(raw));
  }

  return seen.size;
}

function isIdentifierField(dataset: SelectedDataset, dataProfile: DataProfile, field: string): boolean {
  const rowCount = Math.max(dataset.values.length - 1, 0);
  if (rowCount === 0) return false;
  const distinct = distinctValueCount(dataset, dataProfile, field);
  return distinct >= rowCount * 0.9;
}

function pickMeaningfulCategoricalFields(dataset: SelectedDataset, dataProfile: DataProfile, max: number): string[] {
  const rowCount = Math.max(dataset.values.length - 1, 0);
  const maxCardinality = Math.max(2, Math.min(12, Math.round(rowCount * 0.6)));

  return categoricalFields(dataProfile)
    .filter((field) => {
      const distinct = distinctValueCount(dataset, dataProfile, field);
      return distinct >= 2 && distinct <= maxCardinality;
    })
    .slice(0, max);
}

function pickHighCardinalityFields(dataset: SelectedDataset, dataProfile: DataProfile, lowCardFields: string[], max: number): string[] {
  const rowCount = Math.max(dataset.values.length - 1, 0);
  const lowCardMax = Math.max(2, Math.min(12, Math.round(rowCount * 0.6)));

  return categoricalFields(dataProfile)
    .filter((field) => {
      if (lowCardFields.includes(field)) return false;
      const distinct = distinctValueCount(dataset, dataProfile, field);
      return distinct > lowCardMax && distinct < rowCount * 0.9;
    })
    .slice(0, max);
}

// All categorical fields (besides `primary`) that the prompt explicitly names, either by column
// name/humanized name or by naming 2+ of the field's own values — generalizes inferSecondDimension
// to however many dimensions a complex question actually names (e.g. "across all regions and
// customer segments", or "category, region, customer segment, and sales channel"), so a
// multi-dimension question gets every named dimension analyzed, not just whichever one the
// single-dimension heuristics picked as primary. Capped to keep plans bounded.
function inferAllMentionedDimensions(prompt: string, dataProfile: DataProfile, dataset: SelectedDataset, primary: string | null, max = 3): string[] {
  const lower = prompt.toLowerCase();
  const headers = dataProfile.columns.map((column) => column.name);
  const candidates = categoricalFields(dataProfile).filter((field) => field !== primary);
  const found: string[] = [];

  // "Product category" names the category-like column, not a second, separate "Product"
  // dimension — without this, a literal "Product" column matches the "product" substring in that
  // same compound phrase and wrongly crowds out a genuinely separate dimension named later in the
  // prompt (e.g. "...product category, region, customer segment, and sales channel" would lose
  // sales channel to this false positive once the result is capped).
  const productCategoryPhrase = /\bproduct\s+categor(?:y|ies)\b/.test(lower);
  const hasCategoryField = /categor/i.test(primary ?? "") || candidates.some((field) => /categor/i.test(field));

  for (const field of candidates) {
    const columnIndex = headers.indexOf(field);
    let valueMatches = 0;

    if (columnIndex !== -1) {
      const seen = new Set<string>();

      for (const row of dataset.values.slice(1)) {
        const raw = row[columnIndex];

        if (typeof raw !== "string" || !raw.trim() || seen.has(raw)) {
          continue;
        }

        seen.add(raw);

        if (new RegExp(`\\b${escapeRegExp(raw.toLowerCase())}\\b`).test(lower)) {
          valueMatches += 1;
        }
      }
    }

    const isProductQualifierOnly = productCategoryPhrase && hasCategoryField && /^product$/i.test(field);
    const fl = field.toLowerCase();
    const h = humanize(field);
    const flIes = fl.endsWith("y") ? `${fl.slice(0, -1)}ies` : null;
    const hIes = h.endsWith("y") ? `${h.slice(0, -1)}ies` : null;
    const nameMatches = !isProductQualifierOnly && (lower.includes(fl) || lower.includes(`${fl}s`) || (flIes && lower.includes(flIes)) || lower.includes(h) || lower.includes(`${h}s`) || (hIes && lower.includes(hIes)));

    if (valueMatches >= 2 || nameMatches) {
      found.push(field);
    }
  }

  return found.slice(0, max);
}

function inferDimension(prompt: string, dataProfile: DataProfile, state: AnalysisState, dataset: SelectedDataset): string | null {
  const lower = prompt.toLowerCase();
  const known = categoricalFields(dataProfile);
  const byValues = inferDimensionByValues(prompt, dataset, dataProfile);

  if (byValues) {
    return byValues;
  }

  // "Product category" is standard business phrasing for a category-like column — checked before
  // the generic substring scan below so it doesn't resolve to a literal "Product" column instead
  // just because "product" is also a substring of the phrase the user actually typed.
  if (/\bproduct\s+categor(?:y|ies)\b/.test(lower)) {
    const categoryField = known.find((field) => /categor/i.test(field));

    if (categoryField) {
      return categoryField;
    }
  }

  const byPrompt = known.find((field) => {
    const fl = field.toLowerCase();
    const h = humanize(field);
    // "city" → "cities", "category" → "categories": replace trailing y with ies
    const flIes = fl.endsWith("y") ? `${fl.slice(0, -1)}ies` : null;
    const hIes = h.endsWith("y") ? `${h.slice(0, -1)}ies` : null;
    return lower.includes(fl) || lower.includes(`${fl}s`) || (flIes && lower.includes(flIes)) || lower.includes(h) || lower.includes(`${h}s`) || (hIes && lower.includes(hIes));
  });

  if (byPrompt) {
    return byPrompt;
  }

  if (lower.includes("region") && known.includes("Region")) {
    return "Region";
  }

  if (lower.includes("product") && known.includes("Product")) {
    return "Product";
  }

  if (lower.includes("category") && known.includes("Category")) {
    return "Category";
  }

  return state.lastDimension && known.includes(state.lastDimension) ? state.lastDimension : known[0] ?? null;
}

// Pushes the same revenue/profit/weighted-margin/named-metric bundle for one dimension — shared
// by the comparison branch (multi-dimension "compare X and Y") and the driver_analysis branch
// (multi-dimension "investigate category, region, segment, and channel") so a question that names
// several real dimensions gets every one of them analyzed with the full metric set, not just a
// single breakdown by whichever field was picked as "the" dimension.
function pushMetricBundle(
  operations: AnalysisOperation[],
  dim: string,
  metric: string,
  namedMetrics: string[],
  revenueField: string | null,
  profitField: string | null,
  idPrefix: string,
  sort: AnalysisOperation["sort"],
  limit: number | null,
  filters: AnalysisOperation["filters"]
): void {
  operations.push(operation({ id: `${idPrefix}_${dim}`, type: "compare", dimensions: [dim], metrics: [metric], aggregation: "sum", sort, limit, filters }));

  for (const extra of namedMetrics) {
    operations.push(operation({ id: `${idPrefix}_${dim}_${extra}`, type: "compare", dimensions: [dim], metrics: [extra], aggregation: "sum", sort, limit, filters }));
  }

  if (revenueField && profitField) {
    if (metric !== revenueField && !namedMetrics.includes(revenueField)) {
      operations.push(operation({ id: `${idPrefix}_${dim}_revenue_like`, type: "compare", dimensions: [dim], metrics: [revenueField], aggregation: "sum", sort, limit, filters }));
    }

    if (metric !== profitField && !namedMetrics.includes(profitField)) {
      operations.push(operation({ id: `${idPrefix}_${dim}_profit_like`, type: "compare", dimensions: [dim], metrics: [profitField], aggregation: "sum", sort, limit, filters }));
    }

    operations.push(operation({ id: `${idPrefix}_margin_${dim}`, type: "calculate_metric", dimensions: [dim], aggregation: null, sort: "descending", metricName: "profit_margin", filters }));
  }
}

export function createHeuristicAnalysisPlan(prompt: string, dataProfile: DataProfile, state: AnalysisState | null, dataset: SelectedDataset): AnalysisPlan {
  const activeState = state ?? emptyState;
  const lower = prompt.toLowerCase();
  const unavailableField = mentionsUnavailableField(prompt, dataProfile);
  const focus = resolveFocusGroup(prompt, dataset, dataProfile) ?? activeState.lastFocusGroup;

  if (looksLikeUnsplitData(dataProfile)) {
    const usable = dataProfile.columns.filter((column) => column.type !== "unknown").length;
    return {
      intent: "data_quality",
      objective: `Only ${usable} of the selected ${dataProfile.columns.length} columns contain recognizable data — the rest appear empty. This usually means the data wasn't split into separate columns (e.g. it was pasted as raw comma-separated text into one column). In Excel, select that column and use Data > Text to Columns (Delimited, comma) to split it, then try again.`,
      operations: []
    };
  }

  if (unavailableField) {
    return {
      intent: "general_question",
      objective: `${unavailableField[0].toUpperCase()}${unavailableField.slice(1)} is not present in the selected data, so Vizora cannot analyze that field without a matching column.`,
      operations: []
    };
  }

  if (requestedTrendWithoutDate(prompt, dataProfile)) {
    return {
      intent: "trend",
      objective: "Reliable trend analysis requires a date or time field, but the selected data does not include one.",
      operations: []
    };
  }

  if (requestedCorrelationWithoutEnoughNumbers(prompt, dataProfile)) {
    return {
      intent: "correlation",
      objective: "Correlation analysis requires at least two suitable numeric fields, but the selected data does not include enough numeric metrics.",
      operations: []
    };
  }

  const metric = inferMetric(prompt, dataProfile, activeState);
  const dimension = inferDimension(prompt, dataProfile, activeState, dataset);
  const date = dateField(dataProfile);
  const allNumeric = numericFields(dataProfile);
  const revenueField = findRevenueField(allNumeric);
  const profitField = findProfitField(allNumeric);
  const crossDimensions = resolveCrossDimensions(prompt, dataProfile, dataset, dimension, date);
  const costField = findField(dataProfile, ["Cost", "cost", "COGS", "cogs"]);
  const quantityField = findField(dataProfile, ["Quantity", "quantity", "Qty", "qty", "Units", "units"]);
  const crossMetrics = [revenueField, profitField, costField, quantityField].filter((f): f is string => f !== null && allNumeric.includes(f));
  const operations: AnalysisOperation[] = [];
  let intent: AnalystIntent = "general_question";

  if (/executive\s+(?:\w+\s+)*?(?:summary|review|brief(?:ing)?|report|overview)|strategic\s+priorit/.test(lower)) {
    intent = "executive_summary";
  } else if (/analy[sz]e this data|key insights|top 3 findings|insights|concentrat|too (?:reliant|dependent)|overly dependent|diversif|dominant|reliance/.test(lower)) {
    intent = "key_insights";
  } else if (/compare|best|highest|lowest|top|rank|margin|strongest|weakest|interaction\s+between|\bhow\s+(?:many|much)\b/.test(lower)) {
    intent = "comparison";
  } else if (/anomal|unusual|suspicious/.test(lower)) {
    intent = "anomaly_detection";
  } else if (/correlat|related|relationship/.test(lower)) {
    intent = "correlation";
  } else if (/trend|improving|momentum|over time|month|weekly|quarter(ly)?|year.over.year|week.over.week/.test(lower)) {
    intent = "trend";
  } else if (/\bdata\s+quality|quality\s+(?:check|issue|problem|audit)|check this data|\bmissing\b|\bduplicate\b/.test(lower)) {
    intent = "data_quality";
  } else if (/\bwhy\b|\bdriv|\bcaus|underperform|\bchange\b/.test(lower)) {
    intent = "driver_analysis";
  } else if (/variance|target|below target|growth\s+(?:rate|%|percent|calculation)|(?:revenue|profit|sales|margin)\s+growth|cagr/.test(lower)) {
    intent = "calculated_metric";
  } else if (/what about|which .* causing|instead|relevant/.test(lower)) {
    intent = "follow_up";
  } else if (/summary|overview/.test(lower)) {
    intent = "overview";
  }

  if (intent === "key_insights" || intent === "executive_summary" || intent === "overview") {
    const summaryMetric = revenueField ?? metric;
    const summaryDimensions = pickMeaningfulCategoricalFields(dataset, dataProfile, 6);
    const safeDimension = dimension && !isIdentifierField(dataset, dataProfile, dimension) ? dimension : null;
    const orderedDimensions = safeDimension ? [safeDimension, ...summaryDimensions.filter((field) => field !== safeDimension)] : summaryDimensions;
    const wantsProfitability = /profit|margin|profitab/.test(lower);
    const isExecutive = intent === "executive_summary";

    for (const dim of orderedDimensions.slice(0, 6)) {
      if (summaryMetric) {
        operations.push(operation({ id: `compare_${dim}`, type: "compare", dimensions: [dim], metrics: [summaryMetric], aggregation: "sum", sort: "descending", limit: 8 }));
      }
      if ((wantsProfitability || isExecutive) && profitField && profitField !== summaryMetric) {
        operations.push(operation({ id: `compare_${dim}_profit`, type: "compare", dimensions: [dim], metrics: [profitField], aggregation: "sum", sort: "descending", limit: 8 }));
      }
      if ((wantsProfitability || isExecutive) && revenueField && profitField) {
        operations.push(operation({ id: `margin_${dim}`, type: "calculate_metric", dimensions: [dim], aggregation: null, sort: "descending", metricName: "profit_margin" }));
      }
    }

    if (isExecutive) {
      const highCardDims = pickHighCardinalityFields(dataset, dataProfile, orderedDimensions, 3);
      for (const dim of highCardDims) {
        if (summaryMetric) {
          operations.push(operation({ id: `compare_top_${dim}`, type: "compare", dimensions: [dim], metrics: [summaryMetric], aggregation: "sum", sort: "descending", limit: 5 }));
          operations.push(operation({ id: `compare_bottom_${dim}`, type: "compare", dimensions: [dim], metrics: [summaryMetric], aggregation: "sum", sort: "ascending", limit: 5 }));
        }
        if (profitField && profitField !== summaryMetric) {
          operations.push(operation({ id: `compare_top_${dim}_profit`, type: "compare", dimensions: [dim], metrics: [profitField], aggregation: "sum", sort: "descending", limit: 5 }));
          operations.push(operation({ id: `compare_bottom_${dim}_profit`, type: "compare", dimensions: [dim], metrics: [profitField], aggregation: "sum", sort: "ascending", limit: 5 }));
        }
        if (costField) {
          operations.push(operation({ id: `compare_top_${dim}_cost`, type: "compare", dimensions: [dim], metrics: [costField], aggregation: "sum", sort: "descending", limit: 5 }));
        }
        if (quantityField) {
          operations.push(operation({ id: `compare_top_${dim}_quantity`, type: "compare", dimensions: [dim], metrics: [quantityField], aggregation: "sum", sort: "descending", limit: 5 }));
        }
        if (revenueField && profitField) {
          operations.push(operation({ id: `margin_${dim}`, type: "calculate_metric", dimensions: [dim], aggregation: null, sort: "descending", metricName: "profit_margin" }));
        }
      }
    }

    if (date && summaryMetric) {
      operations.push(operation({ id: "trend_primary_metric", type: "trend", fields: [date, summaryMetric], metrics: [summaryMetric], aggregation: "sum", sort: "none" }));
      if (isExecutive && profitField && profitField !== summaryMetric) {
        operations.push(operation({ id: "trend_profit", type: "trend", fields: [date, profitField], metrics: [profitField], aggregation: "sum", sort: "none" }));
      }
    }
    operations.push(operation({ id: "detect_anomalies", type: "detect_outliers", fields: allNumeric, aggregation: null, sort: "none" }));
    operations.push(operation({ id: "quality_check", type: "check_quality", fields: dataProfile.columns.map((column) => column.name), aggregation: null, sort: "none" }));
    if (allNumeric.length >= 2) {
      operations.push(operation({ id: "metric_correlations", type: "correlate", fields: allNumeric, aggregation: null, sort: "none" }));
    }
    const wantsRisk = isExecutive || /risk|loss|negative.profit|suspicious|anomal|concern|transaction\s+quality/.test(lower);
    if (wantsRisk) {
      operations.push(operation({ id: "risk_findings", type: "risk_investigation", aggregation: null, sort: "none" }));
      operations.push(operation({ id: "discount_bands", type: "discount_band_analysis", aggregation: null, sort: "none" }));
      const lossDims = pickMeaningfulCategoricalFields(dataset, dataProfile, 4);
      for (const dim of lossDims) {
        operations.push(operation({ id: `loss_concentration_${dim}`, type: "loss_concentration", dimensions: [dim], aggregation: null, sort: "none" }));
      }
    }
  } else if (intent === "trend" && date && metric) {
    operations.push(operation({ id: "trend_metric", type: "trend", fields: [date, metric], metrics: [metric], aggregation: "sum", sort: "none" }));

    // "Monthly revenue AND profit" style prompts name a second metric explicitly — cover it too
    // instead of silently dropping half of what was asked for.
    const secondMetric = allNumeric.find((field) => field !== metric && lower.includes(field.toLowerCase()));
    if (secondMetric) {
      operations.push(operation({ id: "trend_metric_secondary", type: "trend", fields: [date, secondMetric], metrics: [secondMetric], aggregation: "sum", sort: "none" }));
    }

    for (const cross of crossDimensions) {
      operations.push(operation({ id: `compare_cross_${cross.dimA}_${cross.dimB}`, type: "compare_cross", dimensions: [cross.dimA, cross.dimB], metrics: crossMetrics.length > 0 ? crossMetrics : (metric ? [metric] : []), aggregation: "sum", sort: "descending", limit: 20 }));
    }
  } else if (intent === "comparison" && dimension && metric) {
    // Any additional numeric fields explicitly named in the prompt beyond the primary metric —
    // covers "compare X by revenue, profit, and units" generically rather than only ever handling
    // a hardcoded Revenue/Profit pair. Uses prefix matching so "MRR" finds "MRR_INR".
    const namedMetrics = inferAllNamedMetrics(prompt, dataProfile, metric);
    const wantsMargin = /margin/.test(lower);
    const metricIsRevenueOrProfit = metric === revenueField || metric === profitField;
    const limit = lower.includes("top") ? 5 : null;

    // "Compare performance across all regions AND customer segments" names more than one
    // dimension to evaluate independently — each gets the same revenue/profit/margin/named-metric
    // bundle, rather than only ever analyzing whichever single dimension inferDimension picked.
    const dimensionsToCompare = [dimension, ...inferAllMentionedDimensions(prompt, dataProfile, dataset, dimension, 6)];

    for (const dim of dimensionsToCompare) {
      pushMetricBundle(operations, dim, metric, namedMetrics, wantsMargin || metricIsRevenueOrProfit ? revenueField : null, wantsMargin || metricIsRevenueOrProfit ? profitField : null, "compare", "descending", limit, []);
    }

    for (const cross of crossDimensions) {
      operations.push(operation({ id: `compare_cross_${cross.dimA}_${cross.dimB}`, type: "compare_cross", dimensions: [cross.dimA, cross.dimB], metrics: crossMetrics.length > 0 ? crossMetrics : (metric ? [metric] : []), aggregation: "sum", sort: "descending", limit: 20 }));
    }

    // "Compare categories... Also show the top five products by absolute profit" — a secondary,
    // differently-scoped ranking named alongside the main comparison.
    const secondaryRanking = inferSecondaryRanking(prompt, dataProfile, dimensionsToCompare, allNumeric, revenueField, profitField);
    if (secondaryRanking) {
      operations.push(operation({ id: `rank_${secondaryRanking.dimension}`, type: "compare", dimensions: [secondaryRanking.dimension], metrics: [secondaryRanking.metric], aggregation: "sum", sort: "descending", limit: secondaryRanking.limit }));
    }

    const secondaryBottomRanking = inferSecondaryBottomRanking(prompt, dataProfile, dimensionsToCompare, allNumeric, revenueField, profitField);
    if (secondaryBottomRanking) {
      operations.push(operation({ id: `rank_bottom_${secondaryBottomRanking.dimension}`, type: "compare", dimensions: [secondaryBottomRanking.dimension], metrics: [secondaryBottomRanking.metric], aggregation: "sum", sort: "ascending", limit: secondaryBottomRanking.limit }));
    }

    // "Show the bottom five products by profit" / "lowest performing products" — ascending
    // ranking to surface the worst performers alongside the top-N descending ranking.
    const wantsBottomN = /\bbottom\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/.test(lower) || (/\b(lowest|worst|weakest|poorest)\b/.test(lower) && /\bproduct/.test(lower));
    if (wantsBottomN) {
      const bottomCountMatch = lower.match(/\bbottom\s+(\d+|one|two|three|four|five|six|seven|eight|nine|ten)\b/);
      const bottomCount = bottomCountMatch ? (/^\d+$/.test(bottomCountMatch[1]) ? parseInt(bottomCountMatch[1], 10) : numberWords[bottomCountMatch[1]] ?? 5) : 5;
      const bottomDim = dimensionsToCompare.find((d) => /product/i.test(d)) ?? dimension;
      const bottomMetric = profitField ?? metric;
      if (!operations.some((op) => op.dimensions[0] === bottomDim && op.sort === "ascending")) {
        operations.push(operation({ id: `bottom_${bottomDim}`, type: "compare", dimensions: [bottomDim], metrics: [bottomMetric], aggregation: "sum", sort: "ascending", limit: bottomCount }));
      }
    }
  } else if (intent === "correlation") {
    operations.push(operation({ id: "correlate_metrics", type: "correlate", fields: allNumeric, aggregation: null, sort: "none" }));
  } else if (intent === "anomaly_detection") {
    operations.push(operation({ id: "detect_anomalies", type: "detect_outliers", fields: allNumeric, aggregation: null, sort: "none" }));
    operations.push(operation({ id: "quality_check", type: "check_quality", fields: dataProfile.columns.map((column) => column.name), aggregation: null, sort: "none" }));
    operations.push(operation({ id: "risk_findings", type: "risk_investigation", aggregation: null, sort: "none" }));
    const statusField = findField(dataProfile, ["OrderStatus", "Status", "order_status", "TransactionStatus"]);
    if (statusField && /status|transaction/i.test(lower)) {
      const statusMetric = revenueField ?? profitField ?? summaryMetric ?? allNumeric[0];
      if (statusMetric) {
        operations.push(operation({ id: "anomaly_status_compare", type: "compare", dimensions: [statusField], metrics: [statusMetric], aggregation: "sum", sort: "descending" }));
        if (profitField && profitField !== statusMetric) {
          operations.push(operation({ id: "anomaly_status_profit", type: "compare", dimensions: [statusField], metrics: [profitField], aggregation: "sum", sort: "descending" }));
        }
      }
    }
  } else if (intent === "data_quality") {
    operations.push(operation({ id: "quality_check", type: "check_quality", fields: dataProfile.columns.map((column) => column.name), aggregation: null, sort: "none" }));
  } else if (intent === "driver_analysis" && metric) {
    const categorical = categoricalFields(dataProfile);
    const namedCategorical = categorical.find((field) => field !== dimension && (lower.includes(field.toLowerCase()) || lower.includes(humanize(field))));
    const breakdownDimension = namedCategorical ?? resolveBreakdownDimension(dimension, focus, categorical);
    const filters = focusFilters(breakdownDimension, focus, activeState.lastFilters);
    const namedDimensions = inferAllMentionedDimensions(prompt, dataProfile, dataset, null, 6);

    // A multi-dimensional "profitability driver investigation" that names several real dimensions
    // at once (e.g. "category, region, customer segment, and sales channel") needs every one of
    // them analyzed with the full revenue/profit/margin bundle, not just a single breakdown — but
    // only when there's no active follow-up focus group to stay scoped to (e.g. "why is South
    // underperforming?"), which keeps the original single-breakdown behavior for that case.
    if (namedDimensions.length >= 2 && !focus) {
      const namedMetrics = inferAllNamedMetrics(prompt, dataProfile, metric);

      for (const dim of namedDimensions) {
        pushMetricBundle(operations, dim, metric, namedMetrics, revenueField, profitField, "driver", "descending", null, []);
      }

      for (const cross of crossDimensions) {
        operations.push(operation({ id: `driver_cross_${cross.dimA}_${cross.dimB}`, type: "compare_cross", dimensions: [cross.dimA, cross.dimB], metrics: crossMetrics.length > 0 ? crossMetrics : (metric ? [metric] : []), aggregation: "sum", sort: "descending", limit: 20 }));
      }

      const secondaryDriverRanking = inferSecondaryRanking(prompt, dataProfile, namedDimensions, allNumeric, revenueField, profitField);
      if (secondaryDriverRanking) {
        operations.push(operation({ id: `driver_rank_${secondaryDriverRanking.dimension}`, type: "compare", dimensions: [secondaryDriverRanking.dimension], metrics: [secondaryDriverRanking.metric], aggregation: "sum", sort: "descending", limit: secondaryDriverRanking.limit }));
      }
    } else {
      if (breakdownDimension) {
        operations.push(operation({ id: "driver_breakdown", type: "compare", dimensions: [breakdownDimension], metrics: [metric], aggregation: "sum", filters, sort: "descending" }));
      }

      if (dimension && date && filters.length === 0 && !namedCategorical) {
        operations.push(operation({ id: "driver_change", type: "contribution_analysis", dimensions: [dimension], metrics: [metric], aggregation: "sum", sort: "descending" }));
      }
    }

    // "Investigate whether discounts, quantity, or cost patterns are associated with
    // profitability differences" — a driver/profitability investigation should surface
    // correlations against the numeric fields that exist, generically, not just one breakdown.
    if (allNumeric.length >= 2) {
      operations.push(operation({ id: "driver_correlations", type: "correlate", fields: allNumeric, filters, aggregation: null, sort: "none" }));
    }
  } else if (intent === "calculated_metric") {
    const metricName = lower.includes("margin") ? "profit_margin" : lower.includes("target") || lower.includes("variance") || lower.includes("below target") ? "variance" : lower.includes("growth") ? "growth_percent" : null;
    if (dimension && metricName) {
      operations.push(operation({ id: "calculate_metric", type: "calculate_metric", dimensions: [dimension], metricName, aggregation: null, sort: "descending" }));

      // "Compare X — which has the highest revenue, profit, AND margin" names several asks at
      // once; margin matched the intent keyword first, but without this the revenue/profit
      // ranking the same prompt asked for would just be silently dropped.
      const alsoWantsRanking = /compare|best|highest|lowest|top|rank/.test(lower);

      if (metricName === "profit_margin" && alsoWantsRanking && revenueField && profitField) {
        operations.push(operation({ id: "calculated_metric_revenue", type: "compare", dimensions: [dimension], metrics: [revenueField], aggregation: "sum", sort: "descending" }));
        operations.push(operation({ id: "calculated_metric_profit", type: "compare", dimensions: [dimension], metrics: [profitField], aggregation: "sum", sort: "descending" }));
      }
    }
  } else if (intent === "follow_up" && dimension && metric) {
    const breakdownDimension = resolveBreakdownDimension(dimension, focus, categoricalFields(dataProfile));
    const filters = focusFilters(breakdownDimension, focus, activeState.lastFilters);
    operations.push(operation({ id: "follow_up_comparison", type: "compare", dimensions: breakdownDimension ? [breakdownDimension] : [dimension], metrics: [metric], filters, aggregation: "sum", sort: "descending" }));
  } else if (dimension && metric) {
    operations.push(operation({ id: "general_comparison", type: "compare", dimensions: [dimension], metrics: [metric], aggregation: "sum", sort: "descending" }));
    const generalNamedMetrics = inferAllNamedMetrics(prompt, dataProfile, metric);
    for (const extra of generalNamedMetrics) {
      operations.push(operation({ id: `general_${dimension}_${extra}`, type: "compare", dimensions: [dimension], metrics: [extra], aggregation: "sum", sort: "descending" }));
    }
    if (/profitab|value\s+analy|revenue\s+and\s+profit|profit\s+and\s+revenue|per\s+order/.test(lower)) {
      if (revenueField && revenueField !== metric) {
        operations.push(operation({ id: `general_${dimension}_revenue`, type: "compare", dimensions: [dimension], metrics: [revenueField], aggregation: "sum", sort: "descending" }));
      }
      if (profitField && profitField !== metric) {
        operations.push(operation({ id: `general_${dimension}_profit`, type: "compare", dimensions: [dimension], metrics: [profitField], aggregation: "sum", sort: "descending" }));
      }
      if (costField) {
        operations.push(operation({ id: `general_${dimension}_cost`, type: "compare", dimensions: [dimension], metrics: [costField], aggregation: "sum", sort: "descending" }));
      }
      if (quantityField) {
        operations.push(operation({ id: `general_${dimension}_quantity`, type: "compare", dimensions: [dimension], metrics: [quantityField], aggregation: "sum", sort: "descending" }));
      }
      if (revenueField && profitField) {
        operations.push(operation({ id: `general_margin_${dimension}`, type: "calculate_metric", dimensions: [dimension], aggregation: null, sort: "descending", metricName: "profit_margin" }));
      }
    }
  }

  // Cross-cutting additions below run regardless of which single `intent` matched above, because
  // a real question (e.g. "...unusual high-discount transactions..." alongside "analyze monthly
  // revenue and profit...") can contain a keyword ("unusual") that routes the primary `intent`
  // elsewhere (anomaly_detection) even though trend data is just as clearly being asked for — so
  // trend-ness is checked independently here rather than only inside the "trend" intent branch.
  if (date && metric && intent !== "trend" && /trend|improving|momentum|over time|month(ly)?|weekly|quarter(ly)?|year.over.year|week.over.week/.test(lower)) {
    operations.push(operation({ id: "trend_metric_extra", type: "trend", fields: [date, metric], metrics: [metric], aggregation: "sum", sort: "none" }));

    const secondMetric = allNumeric.find((field) => field !== metric && lower.includes(field.toLowerCase()));

    if (secondMetric) {
      operations.push(operation({ id: "trend_metric_secondary_extra", type: "trend", fields: [date, secondMetric], metrics: [secondMetric], aggregation: "sum", sort: "none" }));
    }
  }


  // a real question (e.g. "analyze monthly revenue AND compare discount levels") routes to one
  // primary intent (here, trend) but still explicitly asks for a second kind of analysis in the
  // same prompt — dropping that second ask because one keyword matched first would silently
  // discard part of what was requested.

  // "Compare profitability across discount levels" / "are higher discounts associated with lower
  // margins" — generic discount-band + discount-vs-margin-correlation analysis.
  const wantsDiscountAnalysis = /discount/.test(lower) && /\b(band|level|tier|impact|profitab|associat|correlat|affect|influenc|margin)/.test(lower);

  if (wantsDiscountAnalysis) {
    operations.push(operation({ id: "discount_bands", type: "discount_band_analysis", aggregation: null, sort: "none" }));

    if (!operations.some((existing) => existing.type === "correlate")) {
      operations.push(operation({ id: "discount_correlation", type: "correlate", fields: allNumeric, aggregation: null, sort: "none" }));
    }

    // Surfaces actual high-discount transactions by OrderID (checkDataQuality's extreme_discount
    // check) — "identify unusual high-discount transactions" needs real records, not just a band
    // summary or a correlation coefficient.
    if (!operations.some((existing) => existing.type === "check_quality")) {
      operations.push(operation({ id: "discount_quality_check", type: "check_quality", fields: dataProfile.columns.map((column) => column.name), aggregation: null, sort: "none" }));
    }
  }

  // "Conduct a complete financial risk investigation" / "identify the most concerning
  // transactions" — ranked transaction-level risk findings plus loss concentration by whichever
  // dimensions the prompt names (generically — Product/Region/CustomerSegment/etc., not hardcoded).
  const wantsRiskInvestigation = /concerning transaction|financial risk|risk investigation|most concerning|flag.*suspicious|suspicious.*transaction/.test(lower);

  if (wantsRiskInvestigation) {
    operations.push(operation({ id: "risk_findings", type: "risk_investigation", aggregation: null, sort: "none" }));

    const lossDimensions = inferAllMentionedDimensions(prompt, dataProfile, dataset, null, 4);

    for (const dim of lossDimensions) {
      operations.push(operation({ id: `loss_concentration_${dim}`, type: "loss_concentration", dimensions: [dim], aggregation: null, sort: "none" }));
    }

    if (!operations.some((existing) => existing.type === "check_quality")) {
      operations.push(operation({ id: "risk_quality_check", type: "check_quality", fields: dataProfile.columns.map((column) => column.name), aggregation: null, sort: "none" }));
    }
  }

  // objective is only shown to the user verbatim when operations is empty (see
  // operationFreeResponse in analystService.ts) — never echo the raw prompt back as if it were
  // an answer; give an actionable message about what Vizora can do instead.
  const objective = operations.length > 0
    ? `Answer: ${prompt}`
    : "I couldn't match that to a supported analysis. Try asking for a comparison, trend, correlation, anomaly check, data quality check, or a calculated metric like profit margin, variance, or growth — naming a specific metric or group helps.";

  return {
    intent,
    objective,
    operations
  };
}
