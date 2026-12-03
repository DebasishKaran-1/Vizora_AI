import { useEffect, useMemo, useState } from "react";
import type { DataProfile } from "../../types/dataProfile";
import { ChevronIcon, CloseIcon, RefreshIcon, TableIcon } from "../icons";
import { ColumnItem } from "./ColumnItem";

interface DataContextProps {
  dataProfile: DataProfile | null;
  error: string | null;
  isLoading: boolean;
  onReadSelectedRange: () => void;
  onClearContext: () => void;
}

export function DataContext({ dataProfile, error, isLoading, onReadSelectedRange, onClearContext }: DataContextProps) {
  const [isContextExpanded, setIsContextExpanded] = useState(true);
  const [hasFreshContext, setHasFreshContext] = useState(false);
  const visibleColumns = useMemo(() => dataProfile?.columns.slice(0, 4) ?? [], [dataProfile]);
  const hiddenColumnCount = dataProfile ? Math.max(0, dataProfile.columns.length - visibleColumns.length) : 0;

  useEffect(() => {
    if (!dataProfile) {
      return;
    }

    setHasFreshContext(true);
    const timeout = window.setTimeout(() => setHasFreshContext(false), 420);

    return () => window.clearTimeout(timeout);
  }, [dataProfile]);

  return (
    <section className={hasFreshContext ? "context-panel context-panel-fresh" : "context-panel"} aria-labelledby="context-title">
      <div className="context-topline">
        <div className="eyebrow-row">
          <TableIcon className="small-icon" />
          <span id="context-title">Context</span>
        </div>
        {dataProfile ? (
          <div className="context-actions">
            <button
              className="context-icon-button"
              type="button"
              aria-label="Refresh Excel context"
              title="Refresh Excel context"
              onClick={(event) => {
                event.stopPropagation();
                onReadSelectedRange();
              }}
              disabled={isLoading}
            >
              <RefreshIcon className={isLoading ? "small-icon spinning" : "small-icon"} />
            </button>
            <button
              className="context-icon-button"
              type="button"
              aria-label="Clear context"
              title="Clear context"
              onClick={(event) => {
                event.stopPropagation();
                onClearContext();
              }}
            >
              <CloseIcon className="small-icon" />
            </button>
            <button
              className="context-icon-button"
              type="button"
              aria-label={isContextExpanded ? "Collapse Excel context" : "Expand Excel context"}
              aria-expanded={isContextExpanded}
              title={isContextExpanded ? "Collapse context" : "Expand context"}
              onClick={(event) => {
                event.stopPropagation();
                setIsContextExpanded((previous) => !previous);
              }}
            >
              <ChevronIcon className={isContextExpanded ? "chevron-icon expanded" : "chevron-icon"} />
            </button>
          </div>
        ) : null}
      </div>

      {dataProfile ? (
        <>
          <div className={isContextExpanded ? "context-summary expanded" : "context-summary collapsed"}>
            <span className="context-source" data-range={dataProfile.rangeAddress}>
              {dataProfile.worksheetName}
            </span>
            <span className="context-range">{dataProfile.rangeAddress}</span>
            <span className="context-meta">
              {dataProfile.rowCount} rows · {dataProfile.columnCount} columns
            </span>
            {isContextExpanded ? (
              <span className="context-tag-row" aria-label="Detected columns">
                {visibleColumns.map((column, index) => (
                  <span className="context-tag" title={column.name} key={`${column.name}-${index}`}>
                    {column.name}
                  </span>
                ))}
                {hiddenColumnCount > 0 ? <span className="context-tag context-tag-more">+{hiddenColumnCount}</span> : null}
              </span>
            ) : null}
          </div>

          <div className={isContextExpanded ? "context-expand-wrapper expanded" : "context-expand-wrapper collapsed"}>
            <div className="context-expand-inner">
              <div className="context-details-heading">Fields</div>
              <div className="field-list">
                {dataProfile.columns.map((column, index) => (
                  <ColumnItem column={column} key={`${column.name}-${index}`} />
                ))}
              </div>
            </div>
          </div>
        </>
      ) : (
        <div className="context-empty">
          <h2>Give Vizora spreadsheet context</h2>
          <p>Select cells to analyze, or use the entire sheet.</p>
        </div>
      )}

      {error ? <p className="context-inline-message error">Couldn’t read that selection. Try selecting a data range again.</p> : null}

      {!dataProfile ? (
        <div className="context-empty-action">
          <button className="read-selection-button" type="button" onClick={onReadSelectedRange} disabled={isLoading}>
            <RefreshIcon className={isLoading ? "small-icon spinning" : "small-icon"} />
            <span>{isLoading ? "Reading selection..." : "Use current selection"}</span>
          </button>
          <span className="context-action-hint">Or select specific cells first</span>
        </div>
      ) : null}
    </section>
  );
}
