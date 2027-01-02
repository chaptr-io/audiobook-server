import type { ReactNode } from 'react';
import type { MatchFieldDiffRow } from '../../lib/match-field-diff';

export interface MatchFieldDiffTableProps<K extends string> {
  rows: ReadonlyArray<MatchFieldDiffRow<K>>;
  isSelected: (key: K) => boolean;
  onToggle: (key: K) => void;
  currentHeader: string;
  incomingHeader: string;
  idPrefix: string;
  inputNamePrefix: string;
  variant?: 'table' | 'stacked';
  testId?: string;
  renderCurrentCell?: (row: MatchFieldDiffRow<K>, checked: boolean) => ReactNode;
  renderIncomingCell?: (row: MatchFieldDiffRow<K>, checked: boolean) => ReactNode;
}

function defaultCurrentCell<K extends string>(row: MatchFieldDiffRow<K>): ReactNode {
  if (!row.current) {
    return <span className="text-stone-600">—</span>;
  }
  return row.current;
}

function defaultIncomingCell<K extends string>(
  row: MatchFieldDiffRow<K>,
  checked: boolean
): ReactNode {
  if (row.incoming) {
    return row.incoming;
  }
  if (checked && row.current) {
    return <span className="text-amber-400/90">— (clears field)</span>;
  }
  return <span className="text-stone-600">—</span>;
}

export function MatchFieldDiffTable<K extends string>({
  rows,
  isSelected,
  onToggle,
  currentHeader,
  incomingHeader,
  idPrefix,
  inputNamePrefix,
  variant = 'table',
  testId,
  renderCurrentCell = defaultCurrentCell,
  renderIncomingCell = defaultIncomingCell,
}: MatchFieldDiffTableProps<K>) {
  if (variant === 'stacked') {
    return (
      <div
        className="overflow-hidden rounded-lg border border-stone-800/90 bg-stone-950/60"
        data-testid={testId}
      >
        <div className="grid grid-cols-2 divide-x divide-stone-800/90 border-b border-l-2 border-b-stone-800/90 border-l-transparent bg-stone-950/90 text-[10px] font-semibold uppercase tracking-wider">
          <span className="min-w-0 px-2.5 py-1.5 text-stone-400">{currentHeader}</span>
          <span className="min-w-0 px-2.5 py-1.5 text-amber-300">{incomingHeader}</span>
        </div>
        <div className="divide-y divide-stone-800/70">
          {rows.map((row) => {
            const checked = isSelected(row.key);
            const isCover = row.key === 'cover';
            const inputId = `${idPrefix}-${row.key}`;
            return (
              <div
                key={row.key}
                data-differs={row.differs ? 'true' : 'false'}
                className={`border-l-2 text-[11px] transition ${
                  checked
                    ? row.differs
                      ? 'border-l-amber-400 bg-amber-500/[0.06]'
                      : 'border-l-transparent bg-stone-900/30'
                    : 'border-l-transparent bg-stone-950/40 opacity-55'
                }`}
              >
                <div className="flex items-center justify-between gap-2 border-b border-stone-800/40 px-2.5 py-1.5">
                  <label
                    htmlFor={inputId}
                    className="flex min-w-0 cursor-pointer select-none items-center gap-1.5"
                  >
                    <input
                      id={inputId}
                      name={`${inputNamePrefix}.${row.key}`}
                      type="checkbox"
                      checked={checked}
                      onChange={() => onToggle(row.key)}
                      aria-label={`Apply ${row.label}`}
                      className="h-3.5 w-3.5 shrink-0 accent-amber-500"
                    />
                    <span
                      className={`truncate font-medium ${
                        checked
                          ? row.differs
                            ? 'text-stone-100'
                            : 'text-stone-300'
                          : 'text-stone-500'
                      }`}
                    >
                      {row.label}
                    </span>
                  </label>
                  <span
                    className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] leading-none ${
                      row.differs
                        ? 'bg-amber-500/20 font-semibold text-amber-300 ring-1 ring-amber-500/35'
                        : 'bg-stone-800/80 font-medium text-stone-400'
                    }`}
                  >
                    {row.differs ? 'Changed' : 'Same'}
                  </span>
                </div>

                <div className="grid grid-cols-2 divide-x divide-stone-800/70">
                  <div
                    className={`min-w-0 px-2.5 py-1.5 ${
                      row.mono ? 'font-mono text-[10px]' : ''
                    } text-stone-400`}
                  >
                    {renderCurrentCell(row, checked)}
                  </div>
                  <div
                    className={`flex min-w-0 flex-col ${
                      checked && !isCover ? 'px-2 py-1' : 'px-2.5 py-1.5'
                    } ${row.mono ? 'font-mono text-[10px]' : ''}`}
                  >
                    {renderIncomingCell(row, checked)}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div
      className="overflow-x-auto rounded-xl border border-stone-800 bg-stone-950/50"
      data-testid={testId}
    >
      <table className="w-full border-collapse text-left text-xs">
        <thead className="bg-stone-950 text-[11px] font-semibold text-stone-400">
          <tr className="border-b border-stone-800">
            <th className="w-10 px-3 py-2 text-center">Use</th>
            <th className="w-28 px-3 py-2">Field</th>
            <th className="px-3 py-2">{currentHeader}</th>
            <th className="px-3 py-2 text-amber-300">{incomingHeader}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => {
            const checked = isSelected(row.key);
            return (
              <tr
                key={row.key}
                onClick={() => onToggle(row.key)}
                className={`cursor-pointer border-b border-stone-800/40 transition last:border-b-0 ${
                  checked
                    ? 'bg-amber-500/[0.06] hover:bg-amber-500/10'
                    : 'opacity-60 hover:bg-stone-900/50'
                }`}
              >
                <td className="px-3 py-2 text-center align-top">
                  <input
                    id={`${idPrefix}-${row.key}`}
                    name={`${inputNamePrefix}.${row.key}`}
                    aria-label={`Apply ${row.label}`}
                    type="checkbox"
                    checked={checked}
                    onChange={() => onToggle(row.key)}
                    onClick={(e) => e.stopPropagation()}
                    className="mt-0.5 h-3.5 w-3.5 rounded border-stone-700 bg-stone-950 accent-amber-500"
                  />
                </td>
                <td className="px-3 py-2 align-top text-[11px] font-medium uppercase tracking-wider text-stone-400">
                  {row.label}
                </td>
                <td
                  className={`max-w-xs px-3 py-2 align-top text-stone-400 ${
                    row.mono ? 'font-mono' : ''
                  } ${row.multiline ? 'leading-relaxed' : 'break-words'}`}
                >
                  {renderCurrentCell(row, checked)}
                </td>
                <td
                  className={`max-w-xs px-3 py-2 align-top text-stone-100 ${
                    row.mono ? 'font-mono' : ''
                  } ${row.multiline ? 'leading-relaxed' : 'break-words'}`}
                >
                  {renderIncomingCell(row, checked)}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
