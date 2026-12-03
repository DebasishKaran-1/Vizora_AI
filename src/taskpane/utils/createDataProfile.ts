import type { CellValue, DataProfile } from "../types/dataProfile";
import { detectDataType } from "./detectDataType";

interface CreateDataProfileInput {
  worksheetName: string;
  rangeAddress: string;
  values: CellValue[][];
  numberFormats?: string[][];
  rowCount: number;
  columnCount: number;
}

function fallbackColumnName(index: number): string {
  return `Column ${index + 1}`;
}

export function createDataProfile(input: CreateDataProfileInput): DataProfile {
  const headers = input.values[0] ?? [];
  const dataRows = input.values.slice(1);
  const dataFormats = input.numberFormats?.slice(1) ?? [];

  const columns = Array.from({ length: input.columnCount }, (_, columnIndex) => {
    const rawHeader = headers[columnIndex];
    const name = rawHeader === null || rawHeader === "" ? fallbackColumnName(columnIndex) : String(rawHeader);
    const columnValues = dataRows.map((row) => row[columnIndex] ?? null);
    const columnFormats = dataFormats.map((row) => row[columnIndex] ?? "");

    return {
      name,
      type: detectDataType(columnValues, columnFormats)
    };
  });

  return {
    worksheetName: input.worksheetName,
    rangeAddress: input.rangeAddress,
    rowCount: input.rowCount,
    columnCount: input.columnCount,
    columns
  };
}
