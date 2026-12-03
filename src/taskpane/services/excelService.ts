import type { CellValue, DataProfile } from "../types/dataProfile";
import type { AnalysisResult } from "../../shared/analysis/analysisResult";
import type { SelectedDataset } from "../../shared/analysis/analysisPlan";
import type { SpreadsheetAction } from "../utils/spreadsheetActionHeuristics";
import { buildAutoChartPlan } from "../../shared/analysis/autoChartPlan";
import { createRequestId, trace } from "../utils/trace";

export interface SelectedRangeData {
  worksheetName: string;
  rangeAddress: string;
  values: CellValue[][];
  text: string[][];
  numberFormats: string[][];
  rowCount: number;
  columnCount: number;
}

// Minimal CSV-field splitter (handles quoted fields with embedded commas/escaped quotes) used to
// repair a selection where an entire delimited row landed in one cell instead of real columns.
function splitCsvLine(line: string): string[] {
  const result: string[] = [];
  let current = "";
  let inQuotes = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];

    if (inQuotes) {
      if (char === "\"" && line[index + 1] === "\"") {
        current += "\"";
        index += 1;
      } else if (char === "\"") {
        inQuotes = false;
      } else {
        current += char;
      }
    } else if (char === "\"") {
      inQuotes = true;
    } else if (char === ",") {
      result.push(current);
      current = "";
    } else {
      current += char;
    }
  }

  result.push(current);
  return result;
}

// Blank header cells become placeholder names elsewhere in the app; here we detect the raw shape
// directly: every row's first cell holds comma-separated text, and every other column is blank —
// the signature of pasting delimited text into a single column instead of real cells.
export function looksLikeUnsplitColumn(data: Pick<SelectedRangeData, "values" | "rowCount" | "columnCount">): boolean {
  if (data.columnCount < 2 || data.rowCount < 2 || data.values.length === 0) {
    return false;
  }

  const firstColumnHasCommas = data.values.every((row) => typeof row[0] === "string" && row[0].includes(","));
  const restColumnsBlank = data.values.every((row) => row.slice(1).every((value) => value === null || value === ""));

  return firstColumnHasCommas && restColumnsBlank;
}

export interface RepairResult {
  rowCount: number;
  columnCount: number;
}

// Splits the single delimited column back into real cells, expanding the range to the right as
// needed — the same outcome as Excel's own Data > Text to Columns, performed programmatically.
export async function repairDelimitedColumn(data: Pick<SelectedRangeData, "values" | "rowCount" | "columnCount">): Promise<RepairResult> {
  const requestId = createRequestId("vz_fix");
  const startedAt = Date.now();
  trace(requestId, "excel-repair-start");

  const parsedRows = data.values.map((row) => splitCsvLine(String(row[0] ?? "")));
  const maxColumns = Math.max(data.columnCount, ...parsedRows.map((row) => row.length));
  const paddedRows = parsedRows.map((row) => {
    const padded = [...row];
    while (padded.length < maxColumns) {
      padded.push("");
    }
    return padded;
  });

  try {
    const result = await Excel.run(async (context) => {
      const range = context.workbook.getSelectedRange();
      range.load(["rowCount", "columnCount"]);
      await context.sync();

      if (range.rowCount !== paddedRows.length) {
        throw new Error("The selection changed before the repair could be applied. Re-select the data and try again.");
      }

      const extraColumns = maxColumns - range.columnCount;
      const targetRange = extraColumns > 0 ? range.getResizedRange(0, extraColumns) : range;
      targetRange.values = paddedRows;
      await context.sync();

      return { rowCount: paddedRows.length, columnCount: maxColumns };
    });

    trace(requestId, "excel-repair-success", { elapsedMs: Date.now() - startedAt, rows: result.rowCount, columns: result.columnCount });
    return result;
  } catch (error) {
    trace(requestId, "excel-repair-failed", { elapsedMs: Date.now() - startedAt, errorMessage: error instanceof Error ? error.message : String(error) });
    throw error instanceof Error ? error : new Error("Unable to split the selected data into columns.");
  }
}

function normalizeValues(values: unknown[][]): CellValue[][] {
  return values.map((row) =>
    row.map((value) => {
      if (typeof value === "string" || typeof value === "number" || typeof value === "boolean" || value === null) {
        return value;
      }

      return value === undefined ? null : String(value);
    })
  );
}

export async function getSelectedRangeData(): Promise<SelectedRangeData> {
  const requestId = createRequestId("vz_sel");
  const startedAt = Date.now();
  trace(requestId, "excel-read-start");

  try {
    const result = await Excel.run(async (context) => {
      let range = context.workbook.getSelectedRange();
      range.load(["address", "values", "text", "numberFormat", "rowCount", "columnCount"]);
      range.worksheet.load("name");

      await context.sync();

      const selectionIsEmpty = range.rowCount === 0 || range.columnCount === 0
        || normalizeValues(range.values).flat().every((value) => value === null || value === "")
        || (range.rowCount === 1 && range.columnCount === 1);

      if (selectionIsEmpty) {
        const usedRange = range.worksheet.getUsedRangeOrNullObject();
        usedRange.load(["address", "values", "text", "numberFormat", "rowCount", "columnCount", "isNullObject"]);
        await context.sync();

        if (usedRange.isNullObject || usedRange.rowCount === 0 || usedRange.columnCount === 0) {
          throw new Error("The selected range does not contain data.");
        }

        range = usedRange;
      }

      // Excel addresses include the sheet name. The sidebar displays the local A1 address.
      const localAddress = range.address.includes("!") ? range.address.split("!").pop() ?? range.address : range.address;

      return {
        worksheetName: range.worksheet.name,
        rangeAddress: localAddress,
        values: normalizeValues(range.values),
        text: range.text,
        numberFormats: range.numberFormat,
        rowCount: range.rowCount,
        columnCount: range.columnCount
      };
    });

    trace(requestId, "excel-read-success", { elapsedMs: Date.now() - startedAt, rows: result.rowCount, columns: result.columnCount });
    return result;
  } catch (error) {
    trace(requestId, "excel-read-failed", { elapsedMs: Date.now() - startedAt, errorMessage: error instanceof Error ? error.message : String(error) });

    if (error instanceof Error && error.message === "The selected range does not contain data.") {
      throw error;
    }

    throw new Error("Unable to read the selected range.");
  }
}

export interface ChartBuildResult {
  chartsCreated: number;
  sheetName: string;
  // One human-readable sentence per chart explaining what it shows and why that chart type fits —
  // shown in the chat reply so the user isn't just told a number of charts were added.
  summaries: string[];
}

interface ChartBlock {
  title: string;
  headers: [string, string];
  rows: [string, number][];
  kind: "trend" | "comparison";
  chartType: Excel.ChartType;
}

const chartsSheetName = "Vizora Charts";
const maxTrendChartPoints = 12;

// A daily (or otherwise fine-grained) trend can have far more points than are readable on one
// chart — a jagged line with a data label crammed onto every point. When there are more than
// maxTrendChartPoints, collapse consecutive points into that many even buckets (summing values),
// labeled by their period range, so the chart stays readable instead of visually "full."
function limitTrendPointsForChart(points: [string, number][]): [string, number][] {
  if (points.length <= maxTrendChartPoints) {
    return points;
  }

  const bucketSize = Math.ceil(points.length / maxTrendChartPoints);
  const buckets: [string, number][] = [];

  for (let start = 0; start < points.length; start += bucketSize) {
    const slice = points.slice(start, start + bucketSize);
    const total = slice.reduce((sum, [, value]) => sum + value, 0);
    const label = slice.length === 1 ? slice[0][0] : `${slice[0][0]} – ${slice[slice.length - 1][0]}`;
    buckets.push([label, total]);
  }

  return buckets;
}

function describeChartBlock(block: ChartBlock): string {
  const [dimensionLabel, metricLabel] = block.headers;

  if (block.kind === "trend") {
    return `"${block.title}" is a line chart — it's the right choice for a date-based field, so you can see how ${metricLabel} moved over time.`;
  }

  return `"${block.title}" is a bar chart — it's the right choice for comparing ${block.rows.length} distinct ${dimensionLabel} groups side by side, ranked by total ${metricLabel}.`;
}

// Writes a batch of chart blocks onto the dedicated "Vizora Charts" sheet (created on first use,
// cleared and reused after that) — kept separate from the user's own data so this never overwrites
// anything on their sheet. Shared by both the targeted (one analysis result) and the auto (whole
// dataset) chart builders below. The sheet name is a known constant, never read back off the
// worksheet object, so a freshly-added sheet proxy (whose properties aren't loaded) never throws
// a "property not available, call load()" error here. Clearing used-range cell content does NOT
// remove existing chart objects (they're floating, not part of the range), so without explicitly
// deleting them first, every re-run would pile new charts on top of the old ones.
async function writeChartBlocksToSheet(rawBlocks: ChartBlock[]): Promise<ChartBuildResult> {
  const blocks = rawBlocks.map((block) => (block.kind === "trend" ? { ...block, rows: limitTrendPointsForChart(block.rows) } : block));

  await Excel.run(async (context) => {
    const sheets = context.workbook.worksheets;
    sheets.load("items/name");
    await context.sync();

    const existing = sheets.items.find((candidate) => candidate.name === chartsSheetName);
    const sheet = existing ?? sheets.add(chartsSheetName);

    if (existing) {
      sheet.charts.load("items");
      await context.sync();
      sheet.charts.items.forEach((chart) => chart.delete());
      sheet.getUsedRangeOrNullObject().clear();
    }

    let cursorRow = 0;
    const rowStep = 20;

    for (const block of blocks) {
      const tableValues: (string | number)[][] = [block.headers, ...block.rows];
      const tableRange = sheet.getRangeByIndexes(cursorRow, 0, tableValues.length, block.headers.length);
      tableRange.values = tableValues;

      const chart = sheet.charts.add(block.chartType, tableRange, Excel.ChartSeriesBy.columns);
      // Charts only plot visible cells by default, and the backing table columns get hidden below
      // for a cleaner sheet — without this, every chart would render blank once hidden.
      chart.plotVisibleOnly = false;
      chart.title.text = block.title;
      chart.title.format.font.bold = true;
      chart.title.format.font.size = 13;
      chart.legend.visible = false;
      chart.axes.categoryAxis.title.text = block.headers[0];
      chart.axes.valueAxis.title.text = block.headers[1];

      const series = chart.series.getItemAt(0);
      series.hasDataLabels = block.rows.length <= 12;
      series.dataLabels.numberFormat = "#,##0";

      // A fixed, uniform size (instead of letting a wide cell-to-cell span dictate it) keeps every
      // chart's drawing surface predictable — still far smaller than the original auto-spanning
      // size that was laggy to scroll past, but comfortably readable.
      chart.setPosition(`D${cursorRow + 1}`);
      chart.height = 260;
      chart.width = 430;

      cursorRow += Math.max(rowStep, tableValues.length + 2);
    }

    // The backing data tables only exist so each chart has a real range to bind to — they're not
    // meant to be read, so hide the two columns they live in once every chart is built. This also
    // turns the sheet into a clean row of charts instead of chart+raw-numbers pairs.
    sheet.getRange("A:B").columnHidden = true;

    sheet.activate();
    await context.sync();
  });

  return { chartsCreated: blocks.length, sheetName: chartsSheetName, summaries: blocks.map(describeChartBlock) };
}

// Builds real native Excel charts (not a custom web visualization) from the comparisons/trends the
// analysis engine already computed for the prompt the user just asked about, so a targeted chart
// request (e.g. "chart revenue by region") charts exactly that result.
export async function buildChartsFromResult(result: Pick<AnalysisResult, "comparisons" | "trends">): Promise<ChartBuildResult> {
  const requestId = createRequestId("vz_chart");
  const startedAt = Date.now();
  trace(requestId, "excel-chart-start");

  const trendBlocks: ChartBlock[] = result.trends.slice(0, 1).map((trend) => ({
    title: `${trend.field} over time`,
    headers: ["Period", trend.field],
    rows: trend.points.map((point) => [point.period, point.value] as [string, number]),
    kind: "trend",
    chartType: Excel.ChartType.line
  }));

  const comparisonBlocks: ChartBlock[] = result.comparisons.slice(0, 2).map((comparison) => {
    const metricName = Object.keys(comparison.items[0]?.metrics ?? {})[0] ?? "Value";
    return {
      title: `${metricName} by ${comparison.dimension}`,
      headers: [comparison.dimension, metricName],
      rows: comparison.items.slice(0, 10).map((item) => [item.group, item.metrics[metricName] ?? 0] as [string, number]),
      kind: "comparison",
      chartType: Excel.ChartType.columnClustered
    };
  });

  const blocks = [...trendBlocks, ...comparisonBlocks].filter((block) => block.rows.length > 0);

  if (blocks.length === 0) {
    throw new Error("There isn't a ranked comparison or trend from the latest analysis to chart yet. Ask for a comparison, ranking, or trend first, then ask for a chart.");
  }

  try {
    const chartBuildResult = await writeChartBlocksToSheet(blocks);
    trace(requestId, "excel-chart-success", { elapsedMs: Date.now() - startedAt, charts: blocks.length });
    return chartBuildResult;
  } catch (error) {
    trace(requestId, "excel-chart-failed", { elapsedMs: Date.now() - startedAt, errorMessage: error instanceof Error ? error.message : String(error) });
    throw error instanceof Error ? error : new Error("Unable to create charts in Excel.");
  }
}

// Builds charts straight from the selected dataset itself (not from one LLM-chosen result), so a
// generic "make charts out of this data" request produces several meaningful breakdowns — every
// reasonable category-by-metric and trend combination the data actually supports — instead of a
// single chart that depended on whatever the analysis happened to pick.
export async function buildAutoChartsFromDataset(dataset: SelectedDataset, dataProfile: DataProfile): Promise<ChartBuildResult> {
  const requestId = createRequestId("vz_chart");
  const startedAt = Date.now();
  trace(requestId, "excel-autochart-start");

  const plan = buildAutoChartPlan(dataset, dataProfile);
  const blocks: ChartBlock[] = plan.map((block) => ({
    title: block.title,
    headers: block.headers,
    rows: block.rows,
    kind: block.kind,
    chartType: block.kind === "trend" ? Excel.ChartType.line : Excel.ChartType.columnClustered
  }));

  if (blocks.length === 0) {
    throw new Error(
      "There aren't enough distinct categories or numeric metrics in the selected data to build meaningful charts. Select a range with at least one category column (a handful of repeating values, not unique IDs) and one numeric column."
    );
  }

  try {
    const result = await writeChartBlocksToSheet(blocks);
    trace(requestId, "excel-autochart-success", { elapsedMs: Date.now() - startedAt, charts: blocks.length });
    return result;
  } catch (error) {
    trace(requestId, "excel-autochart-failed", { elapsedMs: Date.now() - startedAt, errorMessage: error instanceof Error ? error.message : String(error) });
    throw error instanceof Error ? error : new Error("Unable to create charts in Excel.");
  }
}

function parseNumeric(value: CellValue): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  if (typeof value === "string") {
    const normalized = value.replace(/[$₹,\s%]/g, "");
    const parsed = Number(normalized);
    return Number.isFinite(parsed) && normalized !== "" ? parsed : null;
  }

  return null;
}

const conditionalFormatFillColors: Record<string, string> = {
  red: "#FFC7CE",
  green: "#C6EFCE",
  yellow: "#FFEB9C",
  orange: "#FFD966",
  blue: "#BDD7EE"
};

// Executes one of the whitelisted spreadsheet actions (see spreadsheetActionHeuristics.ts) against
// the currently selected range, using native Excel JS APIs (sort, autofilter, removeDuplicates,
// conditional formatting) rather than hand-rolled cell manipulation wherever Excel already has a
// built-in, reliable operation for it.
export async function executeSpreadsheetAction(action: SpreadsheetAction): Promise<string> {
  const requestId = createRequestId("vz_act");
  const startedAt = Date.now();
  trace(requestId, "excel-action-start", { type: action.type });

  try {
    const summary = await Excel.run(async (context) => {
      const range = context.workbook.getSelectedRange();
      range.load(["rowCount", "columnCount", "values"]);
      await context.sync();

      const headers = range.values[0].map((value) => (value === null || value === "" ? "" : String(value)));
      const columnIndex = (name: string) => headers.indexOf(name);

      if (action.type === "sort") {
        const index = columnIndex(action.column);

        if (index === -1) {
          throw new Error(`Column "${action.column}" was not found in the selected data.`);
        }

        range.sort.apply([{ key: index, ascending: action.ascending }], false, true);
        await context.sync();
        return `Sorted by ${action.column}, ${action.ascending ? "ascending" : "descending"}.`;
      }

      if (action.type === "remove_duplicates") {
        const allColumns = Array.from({ length: range.columnCount }, (_, index) => index);
        const result = range.removeDuplicates(allColumns, true);
        result.load("removed");
        await context.sync();
        return `Removed ${result.removed} duplicate row${result.removed === 1 ? "" : "s"}.`;
      }

      if (action.type === "filter") {
        const index = columnIndex(action.column);

        if (index === -1) {
          throw new Error(`Column "${action.column}" was not found in the selected data.`);
        }

        const operatorSymbol: Record<typeof action.operator, string> = {
          equals: "=",
          notEquals: "<>",
          greaterThan: ">",
          lessThan: "<",
          greaterOrEqual: ">=",
          lessOrEqual: "<="
        };

        const worksheet = range.worksheet;
        worksheet.autoFilter.apply(range, index, { filterOn: Excel.FilterOn.custom, criterion1: `${operatorSymbol[action.operator]}${action.value}` });
        await context.sync();
        return `Filtered to rows where ${action.column} ${operatorSymbol[action.operator]} ${action.value}.`;
      }

      if (action.type === "conditional_format") {
        const index = columnIndex(action.column);

        if (index === -1) {
          throw new Error(`Column "${action.column}" was not found in the selected data.`);
        }

        const dataRange = range.getOffsetRange(1, 0).getResizedRange(-1, 0);
        const columnRange = dataRange.getColumn(index);
        const format = columnRange.conditionalFormats.add(Excel.ConditionalFormatType.cellValue);
        format.cellValue.format.fill.color = conditionalFormatFillColors[action.color] ?? conditionalFormatFillColors.red;
        format.cellValue.rule = {
          formula1: String(action.value),
          operator: action.rule === "greaterThan" ? Excel.ConditionalCellValueOperator.greaterThan : Excel.ConditionalCellValueOperator.lessThan
        };
        await context.sync();
        return `Highlighted ${action.column} ${action.rule === "greaterThan" ? "above" : "below"} ${action.value} in ${action.color}.`;
      }

      // add_calculated_column
      const leftIndex = columnIndex(action.left);
      const rightIndex = columnIndex(action.right);

      if (leftIndex === -1 || rightIndex === -1) {
        throw new Error(`Couldn't find both "${action.left}" and "${action.right}" in the selected data.`);
      }

      const newColumnValues: (string | number)[][] = [[action.name]];

      for (let rowIndex = 1; rowIndex < range.values.length; rowIndex += 1) {
        const leftValue = parseNumeric(range.values[rowIndex][leftIndex]);
        const rightValue = parseNumeric(range.values[rowIndex][rightIndex]);
        let result: string | number = "";

        if (leftValue !== null && rightValue !== null) {
          if (action.formula === "sum") {
            result = leftValue + rightValue;
          } else if (action.formula === "difference") {
            result = leftValue - rightValue;
          } else if (rightValue !== 0) {
            result = action.asPercent ? (leftValue / rightValue) * 100 : leftValue / rightValue;
          }
        }

        newColumnValues.push([result]);
      }

      const newColumnRange = range.getColumnsAfter(1);
      newColumnRange.values = newColumnValues;
      await context.sync();
      return `Added a "${action.name}" column.`;
    });

    trace(requestId, "excel-action-success", { elapsedMs: Date.now() - startedAt, type: action.type });
    return summary;
  } catch (error) {
    trace(requestId, "excel-action-failed", { elapsedMs: Date.now() - startedAt, type: action.type, errorMessage: error instanceof Error ? error.message : String(error) });
    throw error instanceof Error ? error : new Error("Unable to perform that action in Excel.");
  }
}
