import type { DataProfile } from "../../types/dataProfile";

interface ColumnItemProps {
  column: DataProfile["columns"][number];
}

export function ColumnItem({ column }: ColumnItemProps) {
  return (
    <div className="column-item">
      <span className="column-name" title={column.name}>
        {column.name}
      </span>
      <span className="datatype-pill">{column.type.toUpperCase()}</span>
    </div>
  );
}

