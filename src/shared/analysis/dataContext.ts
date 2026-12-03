import type { CellValue, DataProfile, DataType } from "../../taskpane/types/dataProfile";

export interface FieldProfile {
  name: string;
  type: DataType;
  min?: number | string;
  max?: number | string;
  average?: number;
  uniqueCount?: number;
}

export type SampleRow = Record<string, CellValue>;

export interface PlannerConversationMessage {
  role: "user" | "assistant";
  content: string;
}

export interface PlannerDataContext {
  dataProfile: DataProfile;
  fieldProfiles: FieldProfile[];
  sampleRows: SampleRow[];
}
