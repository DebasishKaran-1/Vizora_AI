export type DataType = "number" | "text" | "date" | "boolean" | "unknown";

export interface DataProfile {
  worksheetName: string;
  rangeAddress: string;
  rowCount: number;
  columnCount: number;
  columns: {
    name: string;
    type: DataType;
  }[];
}

export type CellValue = string | number | boolean | null;

