import type { CellValue } from "../types/dataProfile";
import type { PlannerDataContext, SampleRow } from "../../shared/analysis/dataContext";
import { createDataProfile } from "./createDataProfile";

interface CreatePlannerDataContextInput {
  worksheetName: string;
  rangeAddress: string;
  values: CellValue[][];
  text?: string[][];
  numberFormats?: string[][];
  rowCount: number;
  columnCount: number;
}

function toFiniteNumber(value: CellValue): number | null {
  if (typeof value === "number" && Number.isFinite(value)) {
    return value;
  }

  return null;
}

function toDisplayValue(value: CellValue, displayValue?: string): CellValue {
  if (displayValue !== undefined && displayValue !== "") {
    return displayValue;
  }

  return value;
}

function createSampleRows(headers: string[], rows: CellValue[][], displayRows: string[][]): SampleRow[] {
  return rows.slice(0, 8).map((row, rowIndex) => {
    return headers.reduce<SampleRow>((result, header, columnIndex) => {
      result[header] = toDisplayValue(row[columnIndex] ?? null, displayRows[rowIndex]?.[columnIndex]);
      return result;
    }, {});
  });
}

export function createPlannerDataContext(input: CreatePlannerDataContextInput): PlannerDataContext {
  const dataProfile = createDataProfile(input);
  const dataRows = input.values.slice(1);
  const displayRows = input.text?.slice(1) ?? [];
  const headers = dataProfile.columns.map((column) => column.name);

  const fieldProfiles = dataProfile.columns.map((column, columnIndex) => {
    const values = dataRows.map((row) => row[columnIndex] ?? null).filter((value) => value !== null && value !== "");

    if (column.type === "number") {
      const numbers = values.map(toFiniteNumber).filter((value): value is number => value !== null);
      const total = numbers.reduce((sum, value) => sum + value, 0);

      return {
        name: column.name,
        type: column.type,
        min: numbers.length > 0 ? Math.min(...numbers) : undefined,
        max: numbers.length > 0 ? Math.max(...numbers) : undefined,
        average: numbers.length > 0 ? total / numbers.length : undefined
      };
    }

    if (column.type === "date") {
      const dateValues = values.map((value, rowIndex) => displayRows[rowIndex]?.[columnIndex] || String(value));

      return {
        name: column.name,
        type: column.type,
        min: dateValues.length > 0 ? dateValues.reduce((min, value) => (value < min ? value : min), dateValues[0]) : undefined,
        max: dateValues.length > 0 ? dateValues.reduce((max, value) => (value > max ? value : max), dateValues[0]) : undefined
      };
    }

    if (column.type === "text" || column.type === "boolean") {
      return {
        name: column.name,
        type: column.type,
        uniqueCount: new Set(values.map((value) => String(value))).size
      };
    }

    return {
      name: column.name,
      type: column.type
    };
  });

  return {
    dataProfile,
    fieldProfiles,
    sampleRows: createSampleRows(headers, dataRows, displayRows)
  };
}
