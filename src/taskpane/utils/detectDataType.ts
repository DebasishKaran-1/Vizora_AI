import type { CellValue, DataType } from "../types/dataProfile";

function isBlank(value: CellValue): boolean {
  return value === null || value === "";
}

function isDateLikeString(value: string): boolean {
  const trimmed = value.trim();

  if (!trimmed || !/[/-]/.test(trimmed)) {
    return false;
  }

  // Day-first dates ("23/01/26", the common Excel/international format this app's own test data
  // and the format shown throughout this session uses) are NOT reliably recognized by Date.parse,
  // which assumes US month-first order: once the day exceeds 12 it returns NaN ("16/04/26" fails),
  // so a whole day-first date column could get type-detected as "text" instead of "date" — which
  // silently breaks every trend/time-series feature for it. Check the shape explicitly first.
  const slashOrDashMatch = trimmed.match(/^(\d{1,4})[/-](\d{1,2})[/-](\d{1,4})$/);

  if (slashOrDashMatch) {
    const [, first, middle, last] = slashOrDashMatch;
    const middleNum = Number(middle);

    if (middleNum < 1 || middleNum > 12) {
      return false;
    }

    // Whichever of the outer two parts is 4 digits is the year; the other must be a valid day.
    const outerIsYear = first.length === 4 || last.length === 4 ? (first.length === 4 ? "first" : "last") : null;
    const day = Number(outerIsYear === "first" ? last : first);
    return day >= 1 && day <= 31;
  }

  const timestamp = Date.parse(trimmed);
  return Number.isFinite(timestamp);
}

function detectSingleValueType(value: CellValue): DataType {
  if (isBlank(value)) {
    return "unknown";
  }

  if (typeof value === "boolean") {
    return "boolean";
  }

  if (typeof value === "number") {
    // There is no reliable way to tell a genuine Excel date/datetime serial number apart from an
    // ordinary decimal (e.g. a currency amount like 2562.15, well within the plausible date-serial
    // range) by magnitude alone — almost every revenue/profit/cost column with cents would get
    // misread as a date column. The one real signal, the cell's own number format, is already
    // checked before this per-value fallback runs (see the numericDateFormatCount check in
    // detectDataType below); a bare number with no corroborating date format is just a number.
    return "number";
  }

  const textValue = String(value);
  const normalized = textValue.trim().toLowerCase();

  if (normalized === "true" || normalized === "false") {
    return "boolean";
  }

  if (isDateLikeString(textValue)) {
    return "date";
  }

  if (normalized !== "" && Number.isFinite(Number(normalized))) {
    return "number";
  }

  return "text";
}

function normalizeNumberFormat(format: string): string {
  return format
    .toLowerCase()
    .replace(/\[[^\]]*]/g, "")
    .replace(/"[^"]*"/g, "")
    .split(";")[0]
    .trim();
}

function isDateNumberFormat(format: string): boolean {
  const normalizedFormat = normalizeNumberFormat(format);

  if (!normalizedFormat) {
    return false;
  }

  const hasDateToken = /(^|[^a-z])[dmy]+([^a-z]|$)/i.test(normalizedFormat) || normalizedFormat.includes("mmm");
  const hasTimeToken = /(^|[^a-z])[hs]+([^a-z]|$)/i.test(normalizedFormat) && normalizedFormat.includes(":");

  return hasDateToken || hasTimeToken;
}

export function detectDataType(values: CellValue[], numberFormats: string[] = []): DataType {
  const numericDateFormatCount = values.filter((value, index) => typeof value === "number" && isDateNumberFormat(numberFormats[index] ?? "")).length;
  const numericValueCount = values.filter((value) => typeof value === "number").length;

  if (numericValueCount > 0 && numericDateFormatCount / numericValueCount >= 0.6) {
    return "date";
  }

  const detectedTypes = values.map(detectSingleValueType).filter((type) => type !== "unknown");

  if (detectedTypes.length === 0) {
    return "unknown";
  }

  const counts = detectedTypes.reduce<Record<DataType, number>>(
    (result, type) => ({
      ...result,
      [type]: result[type] + 1
    }),
    {
      number: 0,
      text: 0,
      date: 0,
      boolean: 0,
      unknown: 0
    }
  );

  return detectedTypes.reduce<DataType>((bestType, type) => {
    return counts[type] > counts[bestType] ? type : bestType;
  }, detectedTypes[0]);
}
