import type { DataType } from "../../src/taskpane/types/dataProfile";
import { executeAnalysisPlan } from "../../src/shared/analysis/analysisEngine";
import type { AnalysisPlan, AnalysisState, AnalystConversationMessage, AnalystRequestContext, SelectedDataset } from "../../src/shared/analysis/analysisPlan";
import type { AnalysisResult } from "../../src/shared/analysis/analysisResult";
import { routeLLMRequest } from "./llmRouter";
import { createHeuristicAnalysisPlan, resolveFocusGroup } from "./analysisHeuristics";
import { validateAnalysisPlan } from "../analysis/analysisPlanValidator";
import { findProfitField, findRevenueField } from "../../src/shared/analysis/metricSemantics";
import { herfindahlIndex } from "../../src/shared/analysis/statistics";
import { analystInterpreterSystemPrompt } from "./prompts/analystInterpreterPrompt";
import { INTERPRETER_MAX_TOKENS } from "../../src/shared/config/llmConfig";

export interface AnalyzeInput {
  requestId: string;
  prompt: string;
  dataContext: AnalystRequestContext;
  dataset: SelectedDataset;
  conversationHistory: AnalystConversationMessage[];
  analysisState: AnalysisState | null;
}

export interface AnalyzeOutput {
  response: string;
  plan: AnalysisPlan;
  result: AnalysisResult;
  analysisState: AnalysisState;
  provider: string;
  model: string;
  fallbackUsed: boolean;
  latencyMs: number;
  usedHeuristicPlan: boolean;
  stageTimings?: StageTiming[];
}

function fieldTypes(dataContext: AnalystRequestContext): Record<string, DataType> {
  return dataContext.dataProfile.columns.reduce<Record<string, DataType>>((result, column) => {
    result[column.name] = column.type;
    return result;
  }, {});
}

function logAnalysisRequest(input: AnalyzeInput) {
  console.log(`[Vizora analyst] requestId=${input.requestId} start`, {
    prompt: input.prompt,
    worksheet: input.dataset.worksheetName,
    range: input.dataset.rangeAddress,
    rows: input.dataset.rowCount,
    columns: input.dataset.columnCount,
    fields: input.dataContext.dataProfile.columns.map((column) => `${column.name}:${column.type}`)
  });
}

function logAnalysisPlan(requestId: string, plan: AnalysisPlan, source: string) {
  console.log(`[Vizora analyst] requestId=${requestId} plan source=${source}`, {
    intent: plan.intent,
    objective: plan.objective,
    operations: plan.operations.map((operation) => ({
      id: operation.id,
      type: operation.type,
      fields: operation.fields,
      dimensions: operation.dimensions,
      metrics: operation.metrics,
      aggregation: operation.aggregation,
      metricName: operation.metricName
    }))
  });
}

function logAnalysisResult(requestId: string, result: AnalysisResult) {
  console.log(`[Vizora analyst] requestId=${requestId} result`, {
    metrics: result.metrics.length,
    comparisons: result.comparisons.length,
    trends: result.trends.length,
    anomalies: result.anomalies.length,
    correlations: result.correlations.length,
    drivers: result.drivers.length,
    qualityIssues: result.qualityIssues.length,
    insights: result.insights.map((insight) => insight.id)
  });
}

async function createAnalysisPlan(input: AnalyzeInput): Promise<{ plan: AnalysisPlan; provider: string; model: string; fallbackUsed: boolean; latencyMs: number; usedHeuristicPlan: boolean }> {
  // The heuristic planner produces valid, complete plans for all tested question types (Q1-Q12).
  // The LLM planner consistently fails: NVIDIA's reasoning model exhausts its token budget on
  // JSON output (reasoning_content consumes all tokens, content is null), and Groq's free tier
  // is rate-limited. Profiling showed the failed LLM planner call alone accounts for 62-918s of
  // wasted latency per request. Use heuristics directly.
  const plan = createHeuristicAnalysisPlan(input.prompt, input.dataContext.dataProfile, input.analysisState, input.dataset);
  const validation = validateAnalysisPlan(plan, input.dataContext.dataProfile);

  if (!validation.ok) {
    throw new Error(`Analysis plan validation failed: ${validation.errors.join("; ")}`);
  }

  logAnalysisPlan(input.requestId, plan, "deterministic:heuristic-analysis-planner");

  return {
    plan,
    provider: "deterministic",
    model: "heuristic-analysis-planner",
    fallbackUsed: false,
    latencyMs: 0,
    usedHeuristicPlan: true
  };
}

// Used only when BOTH the primary and fallback LLM providers are unavailable (rate-limited,
// timed out, etc.) — in that case there is no prose writer at all, so this must stand on its own
// as the actual answer. It used to summarize only `result.insights` (at most one comparison, one
// trend, one driver, one correlation — a handful of generic headline bullets), which silently
// dropped every other dimension, metric, discount band, or risk finding the deterministic engine
// had already computed. That reproduced the exact "ignored almost every requested metric" /
// "returned an irrelevant correlation instead" failures this engine was fixed to no longer
// produce — except here it was the fallback path regressing to the old behavior whenever the LLM
// itself was unreachable. Reusing the full formatted evidence (the same text the LLM would have
// been given) keeps this path correct and complete, just unpolished.
function fallbackNarrative(result: AnalysisResult): string {
  if (result.comparisons.length === 0 && result.crossComparisons.length === 0 && result.trends.length === 0 && result.anomalies.length === 0 && result.qualityIssues.length === 0 && result.riskFindings.length === 0) {
    return "I could not find enough computed evidence to answer that from the selected data. Try asking about a specific metric, group, trend, anomaly, or data-quality check.";
  }

  return composeDeterministicResponse(result);
}

function composeDeterministicResponse(result: AnalysisResult): string {
  const sections: string[] = [];

  sections.push(`Analysis of ${result.rowCount} data rows across ${result.columnCount} columns.`);

  // Overall metrics
  const sumMetrics = result.metrics.filter(m => m.id.startsWith("sum_"));
  if (sumMetrics.length > 0 || result.overallOrderCount !== null) {
    const lines: string[] = [];
    if (result.overallOrderCount !== null) {
      lines.push(`Total orders: ${result.overallOrderCount}`);
    }
    for (const m of sumMetrics.slice(0, 6)) {
      lines.push(`${m.label}: ${formatValue(m.value)}`);
    }
    const revField = findRevenueField(sumMetrics.map(m => m.field));
    const profField = findProfitField(sumMetrics.map(m => m.field));
    const totalRev = revField ? sumMetrics.find(m => m.field === revField)?.value : undefined;
    const totalProf = profField ? sumMetrics.find(m => m.field === profField)?.value : undefined;
    if (totalRev && totalProf && totalRev !== 0) {
      lines.push(`Overall profit margin: ${formatPercent(totalProf / totalRev)}`);
    }
    sections.push(lines.join("\n"));
  }

  // Group comparisons by dimension
  const seenDimensions = new Set<string>();
  for (const comp of result.comparisons) {
    const dimKey = `${comp.dimension}|${comp.filters.map(f => `${f.field}=${f.value}`).join(",")}`;
    if (seenDimensions.has(dimKey)) continue;
    seenDimensions.add(dimKey);

    const sameD = result.comparisons.filter(c => c.dimension === comp.dimension && JSON.stringify(c.filters) === JSON.stringify(comp.filters));
    const lines: string[] = [];
    const scope = comp.filters.length > 0 ? ` (within ${comp.filters.map(f => `${f.field}=${f.value}`).join(", ")})` : "";
    lines.push(`${comp.dimension} performance${scope}:`);

    const mergedItems = new Map<string, Record<string, number>>();
    for (const c of sameD) {
      for (const item of c.items) {
        const existing = mergedItems.get(item.group) ?? {};
        for (const [k, v] of Object.entries(item.metrics)) {
          existing[k] = v;
        }
        mergedItems.set(item.group, existing);
      }
    }

    const marginComp = result.comparisons.find(c => c.dimension === comp.dimension && c.items[0]?.metrics["Profit Margin"] !== undefined);
    if (marginComp) {
      for (const item of marginComp.items) {
        const existing = mergedItems.get(item.group) ?? {};
        existing["Profit Margin"] = item.metrics["Profit Margin"];
        mergedItems.set(item.group, existing);
      }
    }

    for (const [group, metrics] of mergedItems) {
      const parts: string[] = [];
      for (const [name, value] of Object.entries(metrics)) {
        if (name === "Order Count" || name === "Average Order Value") continue;
        const isPercent = name.toLowerCase().includes("margin") || name.toLowerCase().includes("%");
        parts.push(`${name}: ${isPercent ? formatPercent(value) : formatValue(value)}`);
      }
      if (metrics["Order Count"] !== undefined) parts.push(`Orders: ${metrics["Order Count"]}`);
      if (metrics["Average Order Value"] !== undefined) parts.push(`AOV: ${formatValue(metrics["Average Order Value"])}`);

      lines.push(`  ${group}: ${parts.join(", ")}`);
    }

    sections.push(lines.join("\n"));
  }

  // Cross-comparisons
  for (const cross of result.crossComparisons) {
    const lines: string[] = [];
    lines.push(`${cross.dimensionA} by ${cross.dimensionB} (top ${Math.min(cross.items.length, 10)} combinations):`);
    for (const item of cross.items.slice(0, 10)) {
      const parts: string[] = [];
      for (const [name, value] of Object.entries(item.metrics)) {
        if (name === "Order Count" || name === "Average Order Value") continue;
        const isPercent = name.toLowerCase().includes("margin") || name.toLowerCase().includes("%");
        parts.push(`${name}: ${isPercent ? formatPercent(value) : formatValue(value)}`);
      }
      if (item.metrics["Order Count"] !== undefined) parts.push(`Orders: ${item.metrics["Order Count"]}`);
      lines.push(`  ${item.groupA} / ${item.groupB}: ${parts.join(", ")}`);
    }
    if (cross.items.length > 10) {
      lines.push(`  (${cross.items.length - 10} additional combinations exist in the full dataset)`);
    }
    sections.push(lines.join("\n"));
  }

  // Trends
  for (const trend of result.trends) {
    const lines: string[] = [];
    lines.push(`${trend.field} trend: ${formatValue(trend.firstValue)} to ${formatValue(trend.latestValue)} (${trend.direction}, ${formatValue(trend.absoluteChange)}${trend.percentChange !== null ? `, ${formatPercent(trend.percentChange)}` : ""})`);
    if (trend.points.length > 1) {
      const periodParts = trend.points.map((p, i) => {
        if (i === 0) return `${p.period}: ${formatValue(p.value)}`;
        const prev = trend.points[i - 1].value;
        const change = prev !== 0 ? formatPercent((p.value - prev) / prev) : "n/a";
        return `${p.period}: ${formatValue(p.value)} (${change})`;
      });
      lines.push(`  By period: ${periodParts.join(", ")}`);
    }
    sections.push(lines.join("\n"));
  }

  // Discount bands
  if (result.discountBands.length > 0) {
    const lines: string[] = ["Discount band analysis:"];
    for (const band of result.discountBands) {
      const avgDisc = band.averageDiscount === null ? "n/a" : `${Math.round(band.averageDiscount * 10) / 10}%`;
      lines.push(`  ${band.band}: ${band.orderCount} orders, avg discount ${avgDisc}, revenue ${formatValue(band.totalRevenue)}, profit ${formatValue(band.totalProfit)}, margin ${formatPercent(band.weightedMargin)}, ${band.negativeProfitOrderCount} loss orders`);
    }
    sections.push(lines.join("\n"));
  }

  // Correlations
  if (result.correlations.length > 0) {
    const lines: string[] = ["Key correlations:"];
    for (const corr of result.correlations.slice(0, 4)) {
      let line = `  ${corr.x} vs ${corr.y}: r=${Math.round(corr.r * 100) / 100} (${corr.strength} ${corr.direction}, ${corr.observations} observations). Correlation does not prove causation.`;
      if (corr.sensitivityR !== undefined && corr.sensitivityExcluded) {
        line += `\n    Sensitivity check excluding ${corr.sensitivityExcluded}: r=${Math.round(corr.sensitivityR * 100) / 100} (${corr.sensitivityObservations} observations).`;
      }
      lines.push(line);
    }
    sections.push(lines.join("\n"));
  }

  // Risk findings
  if (result.riskFindings.length > 0) {
    const lines: string[] = ["Transaction risk findings:"];
    for (const risk of result.riskFindings) {
      lines.push(`  ${risk.orderId} [${risk.classification.replace(/_/g, " ")}]: ${risk.evidence}. Impact: ${formatValue(risk.financialImpact)}`);
    }
    sections.push(lines.join("\n"));
  }

  // Loss concentration
  if (result.lossConcentration.length > 0) {
    const lines: string[] = ["Negative-profit concentration:"];
    for (const lc of result.lossConcentration) {
      lines.push(`  By ${lc.dimension}:`);
      for (const item of lc.items.slice(0, 5)) {
        lines.push(`    ${item.group}: ${item.negativeProfitOrderCount} loss orders, total loss ${formatValue(item.totalNegativeProfit)}, ${formatPercent(item.shareOfNegativeProfitExposure)} of negative-profit exposure`);
      }
    }
    sections.push(lines.join("\n"));
  }

  // Anomalies
  if (result.anomalies.length > 0) {
    const lines: string[] = [`Statistical anomalies (${result.anomalies.length} detected):`];
    for (const a of result.anomalies.slice(0, 6)) {
      lines.push(`  ${a.rowLabel}: ${a.field} = ${formatValue(a.value)} (${a.severity}) — ${a.reason}`);
    }
    sections.push(lines.join("\n"));
  }

  // Quality issues
  if (result.qualityIssues.length > 0) {
    const lines: string[] = ["Data quality notes:"];
    for (const issue of result.qualityIssues.slice(0, 6)) {
      lines.push(`  ${issue.message}`);
    }
    sections.push(lines.join("\n"));
  }

  if (result.intent === "executive_summary") {
    sections.push(composeExecutiveBriefSynthesis(result));
  }

  return sections.join("\n\n");
}

function composeExecutiveBriefSynthesis(result: AnalysisResult): string {
  const lines: string[] = ["--- Executive Brief ---"];

  const strengths: string[] = [];
  const weaknesses: string[] = [];
  const risks: string[] = [];
  const opportunities: string[] = [];
  const recommendations: string[] = [];

  const marginComps = result.comparisons.filter(c => c.items.some(i => i.metrics["Profit Margin"] !== undefined));
  const revComps = result.comparisons.filter(c => c.items.some(i => i.metrics["Revenue"] !== undefined));

  for (const comp of marginComps) {
    const sorted = [...comp.items].sort((a, b) => (b.metrics["Profit Margin"] ?? 0) - (a.metrics["Profit Margin"] ?? 0));
    if (sorted.length >= 2) {
      const top = sorted[0];
      const bottom = sorted[sorted.length - 1];
      strengths.push(`${top.group} leads ${comp.dimension} in profit margin at ${formatPercent(top.metrics["Profit Margin"])}`);
      if (bottom.metrics["Profit Margin"] !== undefined && bottom.metrics["Profit Margin"] < 0.3) {
        weaknesses.push(`${bottom.group} has the lowest ${comp.dimension} margin at ${formatPercent(bottom.metrics["Profit Margin"])}`);
      }
    }
  }

  for (const comp of revComps) {
    const sorted = [...comp.items].sort((a, b) => (b.metrics["Revenue"] ?? 0) - (a.metrics["Revenue"] ?? 0));
    if (sorted.length >= 2 && strengths.length < 3) {
      strengths.push(`${sorted[0].group} is the top ${comp.dimension} by revenue at ${formatValue(sorted[0].metrics["Revenue"])}`);
    }
  }

  for (const risk of result.riskFindings) {
    risks.push(`${risk.orderId} (${risk.classification.replace(/_/g, " ")}): ${risk.mainRisk}, impact ${formatValue(risk.financialImpact)}`);
  }
  if (result.anomalies.length > 0) {
    risks.push(`${result.anomalies.length} statistical anomalies detected requiring review`);
  }

  for (const trend of result.trends) {
    if (trend.direction === "up") {
      strengths.push(`${trend.field} trending up ${formatPercent(trend.percentChange)} over the period`);
    } else if (trend.direction === "down") {
      weaknesses.push(`${trend.field} trending down ${formatPercent(trend.percentChange)} over the period`);
    }
  }

  for (const corr of result.correlations) {
    if (corr.direction === "negative" && corr.strength === "strong") {
      opportunities.push(`Strong negative correlation between ${corr.x} and ${corr.y} (r=${Math.round(corr.r * 100) / 100}) — investigate whether optimizing ${corr.x} could improve ${corr.y}`);
    }
  }

  if (result.discountBands.length > 0) {
    const highDisc = result.discountBands.find(b => b.negativeProfitOrderCount > 0);
    if (highDisc) {
      opportunities.push(`${highDisc.band} discount band has ${highDisc.negativeProfitOrderCount} loss-making orders — review discount authorization controls`);
    }
  }

  for (const comp of marginComps) {
    const lowMargin = comp.items.filter(i => (i.metrics["Profit Margin"] ?? 1) < 0.3);
    for (const item of lowMargin.slice(0, 2)) {
      opportunities.push(`${item.group} margin at ${formatPercent(item.metrics["Profit Margin"])} has room for cost or pricing optimization`);
    }
  }

  if (strengths.length > 0) {
    recommendations.push(`Leverage top-performing segments: ${strengths.slice(0, 2).map(s => s.split(" leads ")[0] || s.split(" is the ")[0]).join(", ")} — evidence: highest margins and revenue contribution`);
  }
  if (risks.length > 0) {
    recommendations.push(`Investigate flagged transactions: ${result.riskFindings.map(r => r.orderId).join(", ")} — evidence: confirmed/potential losses totalling ${formatValue(result.riskFindings.reduce((s, r) => s + r.financialImpact, 0))}`);
  }
  if (weaknesses.length > 0) {
    recommendations.push(`Review underperforming areas: ${weaknesses.slice(0, 2).map(w => w.split(" has ")[0]).join(", ")} — evidence: below-average margins`);
  }
  if (result.qualityIssues.length > 0) {
    recommendations.push(`Address ${result.qualityIssues.length} data quality issues — evidence: negative values, extreme discounts, or missing data flagged in quality checks`);
  }
  if (result.correlations.some(c => c.sensitivityR !== undefined)) {
    const sensitive = result.correlations.find(c => c.sensitivityR !== undefined);
    if (sensitive) {
      recommendations.push(`Validate discount-margin relationship beyond outliers — evidence: correlation shifts from r=${Math.round(sensitive.r * 100) / 100} to r=${Math.round(sensitive.sensitivityR! * 100) / 100} excluding ${sensitive.sensitivityExcluded}`);
    }
  }

  lines.push("");
  lines.push("Strengths:");
  for (const s of strengths.slice(0, 3)) lines.push(`  - ${s}`);
  if (strengths.length === 0) lines.push("  - No clear strengths identified from available data");

  lines.push("");
  lines.push("Weaknesses:");
  for (const w of weaknesses.slice(0, 3)) lines.push(`  - ${w}`);
  if (weaknesses.length === 0) lines.push("  - No clear weaknesses identified from available data");

  lines.push("");
  lines.push("Risks:");
  for (const r of risks.slice(0, 3)) lines.push(`  - ${r}`);
  if (risks.length === 0) lines.push("  - No significant risks identified");

  lines.push("");
  lines.push("Opportunities:");
  for (const o of opportunities.slice(0, 3)) lines.push(`  - ${o}`);
  if (opportunities.length === 0) lines.push("  - No clear opportunities identified from available data");

  lines.push("");
  lines.push("Prioritized Recommendations:");
  for (let i = 0; i < Math.min(recommendations.length, 5); i++) {
    lines.push(`  ${i + 1}. ${recommendations[i]}`);
  }
  if (recommendations.length === 0) lines.push("  - Insufficient data for specific recommendations");

  return lines.join("\n");
}

function formatPercent(value: number | null | undefined): string {
  if (value === null || value === undefined || !Number.isFinite(value)) {
    return "not available";
  }

  return `${Math.round(value * 1000) / 10}%`;
}

function formatValue(value: number): string {
  if (Math.abs(value) >= 1_000_000) {
    return `${Math.round((value / 1_000_000) * 100) / 100}M`;
  }

  if (Math.abs(value) >= 1_000) {
    return `${Math.round((value / 1_000) * 10) / 10}K`;
  }

  return `${Math.round(value * 100) / 100}`;
}

// Only computed when the question is actually about dependence/concentration — summing shares and
// an HHI on every plain comparison would be noise nobody asked for. Negative or zero totals make a
// "share of total" meaningless (e.g. a loss-making group could show as a >100% "share" of a small
// negative total), so that case is called out explicitly instead of emitting a misleading number.
const concentrationIntentPattern = /concentrat|too (?:reliant|dependent)|overly dependent|diversif|dominant|reliance|hhi|herfindahl/i;

function createConcentrationEvidence(result: AnalysisResult): string[] {
  if (!concentrationIntentPattern.test(result.objective)) {
    return [];
  }

  const lines: string[] = [];

  for (const comparison of result.comparisons.filter((item) => item.filters.length === 0 && item.items.length >= 3)) {
    const primaryMetric = Object.keys(comparison.items[0]?.metrics ?? {})[0];

    if (!primaryMetric) {
      continue;
    }

    const total = comparison.items.reduce((sumTotal, item) => sumTotal + (item.metrics[primaryMetric] ?? 0), 0);

    if (total <= 0) {
      lines.push(`${comparison.dimension} concentration for ${primaryMetric} is not mathematically meaningful here because the total ${primaryMetric} across these groups is ${total === 0 ? "zero" : "negative"}.`);
      continue;
    }

    const shares = comparison.items.map((item) => Math.max(item.metrics[primaryMetric] ?? 0, 0) / total);
    const topN = Math.min(5, comparison.items.length);
    const topShare = shares.slice(0, topN).reduce((shareTotal, share) => shareTotal + share, 0);
    const hhi = herfindahlIndex(shares);
    lines.push(`${comparison.dimension} concentration for ${primaryMetric}: the top ${topN} of ${comparison.items.length} groups hold ${formatPercent(topShare)} of total ${primaryMetric}; Herfindahl-Hirschman Index is ${Math.round(hhi)} (0-10000 scale; higher means more concentrated, under ~1500 is generally considered unconcentrated).`);
  }

  return lines;
}

export function createFormattedEvidence(result: AnalysisResult): string[] {
  const hasFilteredComparison = result.comparisons.some((comparison) => comparison.filters.length > 0);
  const evidence: string[] = [`Dataset contains ${result.rowCount} data rows and ${result.columnCount} columns.`];

  if (!hasFilteredComparison && result.overallOrderCount !== null) {
    evidence.push(`Total Orders (distinct order identifier count): ${result.overallOrderCount}.`);
  }

  if (!hasFilteredComparison) {
    for (const metric of result.metrics.filter((item) => item.id.startsWith("sum_")).slice(0, 6)) {
      evidence.push(`${metric.label}: ${formatValue(metric.value)}.`);
    }

    // Always surface the exact dataset-wide margin from the unrounded sums, rather than leaving
    // the model to recompute it from the abbreviated "1.23M" / "408K" totals above — that
    // recomputation is where imprecise margins like "33.2%" (vs. the true 33.30%) come from.
    // Revenue/profit fields are detected generically by name pattern, not a literal "Revenue"/
    // "Profit" column name, so this holds for any dataset that uses different column names.
    const sumMetricFields = result.metrics.filter((item) => item.id.startsWith("sum_")).map((item) => item.field);
    const revenueField = findRevenueField(sumMetricFields);
    const profitField = findProfitField(sumMetricFields);
    const totalRevenue = revenueField ? result.metrics.find((item) => item.id === `sum_${revenueField}`)?.value : undefined;
    const totalProfit = profitField ? result.metrics.find((item) => item.id === `sum_${profitField}`)?.value : undefined;

    if (totalRevenue !== undefined && totalProfit !== undefined && totalRevenue !== 0) {
      evidence.push(`Overall ${profitField} Margin, computed exactly as SUM(${profitField})/SUM(${revenueField}): ${formatPercent(totalProfit / totalRevenue)}. Use this exact figure for "overall"/"total" margin questions rather than recomputing it from rounded totals.`);
    }
  }

  // The cap here used to be 4, which silently dropped every comparison past the first one or two
  // named dimensions (e.g. a "compare regions AND customer segments" question would show regions
  // but drop customer segments entirely, since each dimension's revenue/profit/cost/margin bundle
  // alone is 3-5 comparison entries). A multi-dimension question is explicitly named by the user
  // (capped at a handful of dimensions upstream in the heuristics), never a combinatorial
  // explosion, so a generous cap here is safe — items-per-comparison (below) is what actually
  // bounds evidence size.
  for (const comparison of result.comparisons.slice(0, 30)) {
    const scope = comparison.filters.length > 0 ? ` within ${comparison.filters.map((filter) => `${filter.field} ${filter.operator === "equals" ? "=" : filter.operator} ${filter.value}`).join(", ")}` : "";
    for (const item of comparison.items.slice(0, 5)) {
      const metrics = Object.entries(item.metrics)
        .map(([name, value]) => `${name}: ${name.toLowerCase().includes("margin") || name.toLowerCase().includes("%") ? formatPercent(value) : formatValue(value)}`)
        .join(", ");
      const primaryMetricName = Object.keys(item.metrics)[0] ?? "value";
      evidence.push(`${comparison.dimension} ${item.group}${scope} ranks #${item.rank}: ${metrics}${item.contributionPercent !== undefined ? `, ${formatPercent(item.contributionPercent)} of total ${primaryMetricName}` : ""}.`);
    }
  }

  for (const cross of result.crossComparisons.slice(0, 4)) {
    for (const item of cross.items.slice(0, 10)) {
      const metrics = Object.entries(item.metrics)
        .map(([name, value]) => `${name}: ${name.toLowerCase().includes("margin") || name.toLowerCase().includes("%") ? formatPercent(value) : formatValue(value)}`)
        .join(", ");
      evidence.push(`${cross.dimensionA} ${item.groupA} / ${cross.dimensionB} ${item.groupB}: ${metrics}.`);
    }
  }

  for (const trend of result.trends) {
    evidence.push(`${trend.field} changed from ${formatValue(trend.firstValue)} to ${formatValue(trend.latestValue)} (${formatValue(trend.absoluteChange)}, ${formatPercent(trend.percentChange)}) across ${trend.dateField}.`);

    // The summary line above only covers the first/last point — a "strongest/weakest period" or
    // "period-over-period growth" question needs every individual period's value, which wasn't
    // being surfaced at all before this.
    if (trend.points.length > 1) {
      const periodLines = trend.points.map((point, index) => {
        if (index === 0) {
          return `${point.period}: ${formatValue(point.value)}`;
        }

        const previous = trend.points[index - 1].value;
        const change = previous !== 0 ? formatPercent((point.value - previous) / previous) : "not available";
        return `${point.period}: ${formatValue(point.value)} (change from prior period: ${change})`;
      });
      evidence.push(`${trend.field} by period: ${periodLines.join("; ")}.`);
    }

    if (trend.largestIncrease) {
      evidence.push(`Largest ${trend.field} increase was ${formatValue(trend.largestIncrease.change)} from ${trend.largestIncrease.from} to ${trend.largestIncrease.to}.`);
    }

    if (trend.largestDecrease) {
      evidence.push(`Largest ${trend.field} decrease was ${formatValue(trend.largestDecrease.change)} from ${trend.largestDecrease.from} to ${trend.largestDecrease.to}.`);
    }
  }

  for (const anomaly of result.anomalies.slice(0, 6)) {
    evidence.push(`${anomaly.severity} anomaly: ${anomaly.rowLabel} has ${anomaly.field} ${formatValue(anomaly.value)} because ${anomaly.reason}.`);
  }

  for (const correlation of result.correlations.slice(0, 5)) {
    let line = `${correlation.x} and ${correlation.y}: Pearson r ${Math.round(correlation.r * 100) / 100}, ${correlation.strength} ${correlation.direction}, ${correlation.observations} observations. Correlation does not prove causation.`;
    if (correlation.sensitivityR !== undefined && correlation.sensitivityExcluded) {
      line += ` Sensitivity check excluding ${correlation.sensitivityExcluded}: r = ${Math.round(correlation.sensitivityR * 100) / 100} (${correlation.sensitivityObservations} observations). Product mix, cost structure, order size and other variables may also influence the relationship.`;
    }
    evidence.push(line);
  }

  for (const driver of result.drivers.slice(0, 3)) {
    evidence.push(`${driver.metric} total change: ${formatValue(driver.totalChange)} by ${driver.dimension}.`);
    for (const contributor of driver.contributors.slice(0, 5)) {
      evidence.push(`${contributor.group} contribution to ${driver.metric} change: ${formatValue(contributor.contribution)} (${formatPercent(contributor.contributionPercent)}).`);
    }
  }

  for (const issue of result.qualityIssues.slice(0, 8)) {
    evidence.push(`Data quality: ${issue.message}`);
  }

  if (result.discountBands.length > 0) {
    evidence.push("Discount bands (fixed thresholds 0-10%, >10-20%, >20-30%, >30%):");

    for (const band of result.discountBands) {
      const averageDiscount = band.averageDiscount === null ? "not available" : `${Math.round(band.averageDiscount * 10) / 10}%`;
      evidence.push(
        `${band.band}: ${band.orderCount} orders, average discount ${averageDiscount}, revenue ${formatValue(band.totalRevenue)}, profit ${formatValue(band.totalProfit)}, weighted margin ${formatPercent(band.weightedMargin)}, ${band.negativeProfitOrderCount} negative-profit order${band.negativeProfitOrderCount === 1 ? "" : "s"}.`
      );
    }
  }

  for (const finding of result.riskFindings) {
    const fields = Object.entries(finding.record)
      .filter(([key]) => key !== finding.orderId)
      .map(([key, value]) => `${key}: ${value}`)
      .join(", ");
    evidence.push(
      `Risk finding ${finding.orderId} [${finding.classification.replace(/_/g, " ")}]: ${finding.evidence}. Financial impact: ${formatValue(finding.financialImpact)}. Record: ${fields}.`
    );
  }

  for (const concentration of result.lossConcentration) {
    evidence.push(`Negative-profit concentration by ${concentration.dimension}:`);

    for (const item of concentration.items.slice(0, 8)) {
      evidence.push(
        `${concentration.dimension} ${item.group}: ${item.negativeProfitOrderCount} negative-profit order${item.negativeProfitOrderCount === 1 ? "" : "s"} (${item.orderIds.slice(0, 5).join(", ")}), total negative profit ${formatValue(item.totalNegativeProfit)}, share of total negative-profit exposure ${formatPercent(item.shareOfNegativeProfitExposure)}, revenue in those orders ${formatValue(item.totalRevenue)}.`
      );
    }
  }

  evidence.push(...createConcentrationEvidence(result));

  return evidence;
}

const MAX_LLM_EVIDENCE_LINES = 60;

function createCompactEvidence(result: AnalysisResult): string[] {
  const full = createFormattedEvidence(result);
  if (full.length <= MAX_LLM_EVIDENCE_LINES) return full;

  const compact = full.slice(0, MAX_LLM_EVIDENCE_LINES);
  compact.push(`(${full.length - MAX_LLM_EVIDENCE_LINES} additional evidence lines omitted for brevity. The dataset was fully analyzed — summarize what is shown and note that more detail exists.)`);
  return compact;
}

function createInterpreterPrompt(input: AnalyzeInput, plan: AnalysisPlan, result: AnalysisResult): string {
  return JSON.stringify(
    {
      userQuestion: input.prompt,
      plan,
      formattedEvidence: createCompactEvidence(result),
      insights: result.insights,
      conversationHistory: input.conversationHistory.slice(-6),
      instruction: "Write the final analyst response. Use only numbers exactly as supplied in formattedEvidence or insights. Do not use raw decimals for percentages."
    },
    null,
    2
  );
}

function operationFreeResponse(plan: AnalysisPlan): string {
  return plan.objective || "I cannot perform that analysis from the selected data.";
}

// Safety net: the chat surface renders plain text with no markdown parser, so strip common
// markdown artifacts in case the interpreter LLM doesn't fully follow the no-markdown instruction.
function stripMarkdownArtifacts(text: string): string {
  return text
    .split("\n")
    .map((line) => {
      const trimmed = line.trim();

      // Horizontal rules / markdown table separator rows, e.g. "---" or "|---|---|".
      if (/^[|:\-\s]+$/.test(trimmed) && /[-|]/.test(trimmed)) {
        return "";
      }

      // Markdown bullet lines: "- Total Revenue: 1.23M" -> "Total Revenue: 1.23M".
      if (/^[-*]\s+\S/.test(trimmed)) {
        return trimmed.replace(/^[-*]\s+/, "");
      }

      // Markdown table rows: "| Metric | Value |" -> "Metric: Value".
      if (trimmed.startsWith("|") && trimmed.endsWith("|")) {
        const cells = trimmed
          .slice(1, -1)
          .split("|")
          .map((cell) => cell.trim())
          .filter((cell) => cell.length > 0);

        return cells.join(": ");
      }

      return line;
    })
    .filter((line, index, lines) => line !== "" || (index > 0 && lines[index - 1] !== ""))
    .join("\n")
    .replace(/\*\*(.+?)\*\*/g, "$1")
    .replace(/^#{1,6}\s*/gm, "")
    .replace(/ {2,}$/gm, "")
    .trim();
}

function nextAnalysisState(input: AnalyzeInput, plan: AnalysisPlan, result: AnalysisResult): AnalysisState {
  const firstOperation = plan.operations[0];
  const firstComparison = result.comparisons[0];
  // Carry the focus group forward (sticky) unless this turn names a different one, so a follow-up
  // like "What about profit?" keeps investigating the same group the conversation is already about.
  const focusGroup = resolveFocusGroup(input.prompt, input.dataset, input.dataContext.dataProfile) ?? input.analysisState?.lastFocusGroup ?? null;

  return {
    lastIntent: plan.intent,
    lastMetric: firstOperation?.metrics[0] ?? result.trends[0]?.field ?? result.metrics[0]?.field ?? null,
    lastDimension: firstOperation?.dimensions[0] ?? firstComparison?.dimension ?? null,
    lastFilters: firstOperation?.filters ?? [],
    lastComparedGroups: firstComparison?.items.slice(0, 4).map((item) => item.group) ?? [],
    lastAnalysisSummary: result.insights[0]?.evidence ?? null,
    lastFocusGroup: focusGroup
  };
}

export interface StageTiming {
  stage: string;
  durationMs: number;
}

export async function analyzeDataset(input: AnalyzeInput): Promise<AnalyzeOutput> {
  const startedAt = Date.now();
  const stageTimings: StageTiming[] = [];
  const time = (stage: string, start: number) => {
    const duration = Date.now() - start;
    stageTimings.push({ stage, durationMs: duration });
    return duration;
  };

  logAnalysisRequest(input);

  let t0 = Date.now();
  const planned = await createAnalysisPlan(input);
  time("planning", t0);

  t0 = Date.now();
  const result = executeAnalysisPlan(planned.plan, input.dataset, fieldTypes(input.dataContext));
  time("deterministic_execution", t0);

  logAnalysisResult(input.requestId, result);

  t0 = Date.now();
  const evidence = createFormattedEvidence(result);
  time("evidence_construction", t0);

  let response = fallbackNarrative(result);
  let provider = planned.provider;
  let model = planned.model;
  let fallbackUsed = planned.fallbackUsed;
  let latencyMs = planned.latencyMs;

  if (planned.plan.operations.length === 0) {
    response = operationFreeResponse(planned.plan);
  } else {
    t0 = Date.now();
    try {
      const routed = await routeLLMRequest({
        requestId: input.requestId,
        temperature: 0.2,
        maxTokens: INTERPRETER_MAX_TOKENS,
        messages: [
          { role: "system", content: analystInterpreterSystemPrompt },
          { role: "user", content: createInterpreterPrompt(input, planned.plan, result) }
        ]
      });

      time("interpreter_llm", t0);

      const trimmedContent = routed.content.trim();

      if (trimmedContent.length > 0) {
        response = trimmedContent;
        provider = routed.provider;
        model = routed.model;
        fallbackUsed = routed.fallbackUsed;
        latencyMs += routed.latencyMs;
      } else {
        console.warn(`[Vizora analyst] requestId=${input.requestId} interpreter returned empty content; using deterministic response`);
        provider = "deterministic";
        model = "fallback-narrative";
      }
    } catch (error) {
      time("interpreter_llm", t0);
      console.warn(`[Vizora analyst] requestId=${input.requestId} interpreter LLM failed; using deterministic response`, error instanceof Error ? error.message : error);
      provider = "deterministic";
      model = "fallback-narrative";
    }
  }

  const totalMs = Date.now() - startedAt;
  console.log(`[Vizora analyst] requestId=${input.requestId} stage_timings`, {
    totalMs,
    stages: stageTimings,
    evidenceLines: evidence.length,
    operationCount: planned.plan.operations.length,
    provider,
    usedHeuristicPlan: planned.usedHeuristicPlan
  });

  return {
    response: stripMarkdownArtifacts(response),
    plan: planned.plan,
    result,
    analysisState: nextAnalysisState(input, planned.plan, result),
    provider,
    model,
    fallbackUsed,
    latencyMs: latencyMs || totalMs,
    usedHeuristicPlan: planned.usedHeuristicPlan,
    stageTimings
  };
}
