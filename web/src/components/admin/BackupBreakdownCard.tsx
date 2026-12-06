import {
  ChevronDown,
  ChevronRight,
  Database,
  FileJson,
  HardDrive,
  Image as ImageIcon,
  Info,
} from 'lucide-react';
import { useState } from 'react';
import { formatBytes } from '../../lib/format';
import type {
  BackupArchiveBreakdown,
  BackupDbCategoryId,
  LiveBackupBreakdown,
} from '../../types/api';

const CATEGORY_COLOR: Record<BackupDbCategoryId | 'covers', string> = {
  covers: 'bg-amber-400',
  catalog: 'bg-sky-400',
  listening: 'bg-emerald-400',
  history: 'bg-violet-400',
  users_settings: 'bg-rose-400',
  other: 'bg-stone-400',
};

function formatPercent(part: number, total: number): string {
  if (total <= 0 || part <= 0) return '0%';
  const pct = (part / total) * 100;
  if (pct < 0.1) return '<0.1%';
  if (pct < 10) return `${pct.toFixed(1)}%`;
  return `${Math.round(pct)}%`;
}

interface BarSegment {
  key: string;
  label: string;
  bytes: number;
  colorClass: string;
}

function ProportionBar({ segments, totalBytes }: { segments: BarSegment[]; totalBytes: number }) {
  const visible = segments.filter((s) => s.bytes > 0);
  if (totalBytes <= 0 || visible.length === 0) {
    return <div className="h-2 w-full overflow-hidden rounded-full bg-stone-800" />;
  }

  return (
    <div
      className="flex h-2.5 w-full overflow-hidden rounded-full bg-stone-800/90"
      role="img"
      aria-label="Backup storage breakdown bar"
    >
      {visible.map((seg) => {
        const widthPct = Math.max((seg.bytes / totalBytes) * 100, 0.8);
        return (
          <div
            key={seg.key}
            style={{ width: `${widthPct}%` }}
            className={`${seg.colorClass} transition-all duration-200 first:rounded-l-full last:rounded-r-full`}
            title={`${seg.label}: ${formatBytes(seg.bytes)} (${formatPercent(seg.bytes, totalBytes)})`}
          />
        );
      })}
    </div>
  );
}

interface BackupBreakdownCardProps {
  breakdown: LiveBackupBreakdown;
  includeCovers: boolean;
}

export function BackupBreakdownCard({ breakdown, includeCovers }: BackupBreakdownCardProps) {
  const [expandedCategories, setExpandedCategories] = useState<Record<string, boolean>>({});

  const activeTotalBytes = includeCovers
    ? breakdown.estimatedUncompressedWithCoversBytes
    : breakdown.estimatedUncompressedDbOnlyBytes;

  const toggleCategory = (id: string) => {
    setExpandedCategories((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  const segments: BarSegment[] = [
    ...(includeCovers && breakdown.covers.sizeBytes > 0
      ? [
          {
            key: 'covers',
            label: 'Cached Cover Art',
            bytes: breakdown.covers.sizeBytes,
            colorClass: CATEGORY_COLOR.covers,
          },
        ]
      : []),
    ...breakdown.database.categories.map((cat) => ({
      key: cat.id,
      label: cat.label,
      bytes: cat.sizeBytes,
      colorClass: CATEGORY_COLOR[cat.id] ?? CATEGORY_COLOR.other,
    })),
  ];

  const reclaimableDbBytes = breakdown.database.walBytes + breakdown.database.freelistBytes;

  return (
    <div className="rounded-2xl border border-stone-800/90 bg-stone-900/50 p-5 shadow-xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-base font-semibold text-stone-100">
            <HardDrive className="h-4 w-4 text-amber-400" />
            What&apos;s Included in a Backup
          </h2>
          <p className="mt-0.5 text-xs text-stone-400">
            Live uncompressed breakdown of what will be packaged when you back up now (gzip
            compression shrinks the final <code className="text-stone-300">.tar.gz</code> further).
          </p>
        </div>
        <div className="text-right">
          <div className="text-sm font-semibold text-stone-100">
            {formatBytes(activeTotalBytes)}
          </div>
          <div className="text-[11px] text-stone-400">
            {includeCovers ? 'DB + Cover Art' : 'Database only'}
          </div>
        </div>
      </div>

      {/* Proportion bar */}
      <div className="mt-4">
        <ProportionBar segments={segments} totalBytes={activeTotalBytes} />
      </div>

      {/* Breakdown sections */}
      <div className="mt-4 space-y-2.5">
        {/* Cover Art Row */}
        <div
          className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-xs transition ${
            includeCovers
              ? 'border-stone-800 bg-stone-950/60 text-stone-200'
              : 'border-stone-800/60 bg-stone-950/30 text-stone-500'
          }`}
        >
          <div className="flex min-w-0 items-center gap-2.5">
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                includeCovers ? CATEGORY_COLOR.covers : 'bg-stone-700'
              }`}
            />
            <ImageIcon className="h-3.5 w-3.5 shrink-0 text-stone-400" />
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-medium">Cached Cover Art</span>
                <span className="font-mono text-[10px] text-stone-500">covers/</span>
                {!includeCovers && (
                  <span className="rounded-full bg-stone-800 px-2 py-0.5 text-[10px] font-medium text-stone-400">
                    Excluded
                  </span>
                )}
              </div>
              <div className="text-[11px] text-stone-400">
                {breakdown.covers.count.toLocaleString()}{' '}
                {breakdown.covers.count === 1 ? 'cover file' : 'cover files'}
                {!includeCovers && breakdown.covers.sizeBytes > 0
                  ? ` • saves ${formatBytes(breakdown.covers.sizeBytes)}`
                  : ''}
              </div>
            </div>
          </div>
          <div className="shrink-0 text-right tabular-nums">
            <div className={`font-medium ${includeCovers ? 'text-stone-100' : 'line-through'}`}>
              {formatBytes(breakdown.covers.sizeBytes)}
            </div>
            <div className="text-[10px] text-stone-500">
              {includeCovers ? formatPercent(breakdown.covers.sizeBytes, activeTotalBytes) : '0%'}
            </div>
          </div>
        </div>

        {/* SQLite Database Group */}
        <div className="overflow-hidden rounded-xl border border-stone-800 bg-stone-950/60">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-800/80 px-3.5 py-2.5 text-xs">
            <div className="flex min-w-0 items-center gap-2">
              <Database className="h-3.5 w-3.5 shrink-0 text-sky-400" />
              <span className="font-medium text-stone-100">SQLite Database</span>
              <span className="font-mono text-[10px] text-stone-500">audiobooks.sqlite</span>
            </div>
            <div className="shrink-0 text-right tabular-nums">
              <span className="font-medium text-stone-100">
                {formatBytes(breakdown.database.sizeBytes)}
              </span>
              <span className="ml-2 text-[11px] text-stone-400">
                ({formatPercent(breakdown.database.sizeBytes, activeTotalBytes)})
              </span>
            </div>
          </div>

          <div className="divide-y divide-stone-800/60">
            {breakdown.database.categories.map((cat) => {
              const isExpanded = Boolean(expandedCategories[cat.id]);
              const hasTables = cat.tables.length > 0;
              return (
                <div key={cat.id}>
                  <button
                    type="button"
                    onClick={() => hasTables && toggleCategory(cat.id)}
                    disabled={!hasTables}
                    className="flex w-full items-center justify-between gap-2 px-3.5 py-2 text-left text-xs transition hover:bg-stone-900/50 disabled:cursor-default disabled:hover:bg-transparent"
                  >
                    <div className="flex min-w-0 items-start gap-2.5">
                      <span
                        className={`mt-1 h-2 w-2 shrink-0 rounded-full ${
                          CATEGORY_COLOR[cat.id] ?? CATEGORY_COLOR.other
                        }`}
                      />
                      <div className="min-w-0">
                        <div className="flex items-center gap-1.5 font-medium text-stone-200">
                          {hasTables &&
                            (isExpanded ? (
                              <ChevronDown className="h-3 w-3 shrink-0 text-stone-500" />
                            ) : (
                              <ChevronRight className="h-3 w-3 shrink-0 text-stone-500" />
                            ))}
                          <span className="truncate">{cat.label}</span>
                          {cat.rowCount > 0 && (
                            <span className="text-[10px] font-normal text-stone-500">
                              ({cat.rowCount.toLocaleString()} {cat.rowCount === 1 ? 'row' : 'rows'}
                              )
                            </span>
                          )}
                        </div>
                        <div className="truncate text-[11px] text-stone-400">{cat.description}</div>
                      </div>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      <div className="font-medium text-stone-200">{formatBytes(cat.sizeBytes)}</div>
                      <div className="text-[10px] text-stone-500">
                        {formatPercent(cat.sizeBytes, activeTotalBytes)}
                      </div>
                    </div>
                  </button>

                  {isExpanded && hasTables && (
                    <div className="border-t border-stone-800/50 bg-stone-950/80 px-4 py-2">
                      <div className="space-y-1">
                        {cat.tables.map((tbl) => (
                          <div
                            key={tbl.name}
                            className="flex items-center justify-between gap-2 text-[11px] text-stone-400"
                          >
                            <div className="flex min-w-0 items-center gap-2">
                              <span className="truncate font-mono text-stone-300">{tbl.name}</span>
                              {tbl.rowCount > 0 && (
                                <span className="shrink-0 text-[10px] text-stone-500">
                                  {tbl.rowCount.toLocaleString()}{' '}
                                  {tbl.rowCount === 1 ? 'row' : 'rows'}
                                </span>
                              )}
                            </div>
                            <span className="shrink-0 font-mono tabular-nums text-stone-300">
                              {formatBytes(tbl.sizeBytes)}
                            </span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      {/* Excluded items footer */}
      <div className="mt-3 flex items-start gap-2 rounded-xl border border-stone-800/70 bg-stone-950/40 px-3 py-2 text-[11px] text-stone-400">
        <Info className="mt-0.5 h-3.5 w-3.5 shrink-0 text-stone-500" />
        <div className="space-y-0.5">
          <div>
            <span className="font-medium text-stone-300">Not included in backups:</span> audiobook
            media files in your libraries
            {breakdown.excluded.coverThumbsCount > 0
              ? `, regenerable cover thumbnails (${breakdown.excluded.coverThumbsCount.toLocaleString()} files, ${formatBytes(breakdown.excluded.coverThumbsSizeBytes)})`
              : ', regenerable cover thumbnails'}
            {reclaimableDbBytes > 0
              ? `, and ${formatBytes(reclaimableDbBytes)} of WAL/freelist space compacted during snapshot`
              : ''}
            .
          </div>
        </div>
      </div>
    </div>
  );
}

export function BackupArchiveBreakdownPanel({
  breakdown,
  includeCovers,
}: {
  breakdown: BackupArchiveBreakdown;
  includeCovers: boolean | null;
}) {
  const totalUncompressed = breakdown.uncompressedTotalBytes;
  const savedBytes = Math.max(0, totalUncompressed - breakdown.compressedTotalBytes);
  const savedPct =
    totalUncompressed > 0 && savedBytes > 0
      ? Math.round((savedBytes / totalUncompressed) * 100)
      : 0;

  const segments: BarSegment[] = [
    ...(breakdown.coversSizeBytes > 0
      ? [
          {
            key: 'covers',
            label: 'Cover Art',
            bytes: breakdown.coversSizeBytes,
            colorClass: CATEGORY_COLOR.covers,
          },
        ]
      : []),
    ...(breakdown.dbCategories && breakdown.dbCategories.length > 0
      ? breakdown.dbCategories.map((cat) => ({
          key: cat.id,
          label: cat.label,
          bytes: cat.sizeBytes,
          colorClass: CATEGORY_COLOR[cat.id] ?? CATEGORY_COLOR.other,
        }))
      : [
          {
            key: 'db',
            label: 'SQLite Database',
            bytes: breakdown.dbSizeBytes,
            colorClass: CATEGORY_COLOR.catalog,
          },
        ]),
  ];

  return (
    <div className="mt-3 space-y-2.5 rounded-xl border border-stone-800/80 bg-stone-900/60 p-3 text-xs">
      <ProportionBar segments={segments} totalBytes={totalUncompressed} />

      <div className="space-y-1.5">
        {/* Database row */}
        <div className="flex items-center justify-between gap-2 text-stone-200">
          <span className="flex items-center gap-2">
            <Database className="h-3.5 w-3.5 text-sky-400" />
            <span className="font-medium">SQLite Database</span>
            <span className="font-mono text-[10px] text-stone-500">audiobooks.sqlite</span>
          </span>
          <span className="tabular-nums text-stone-200">
            {formatBytes(breakdown.dbSizeBytes)}{' '}
            <span className="text-[11px] text-stone-400">
              ({formatPercent(breakdown.dbSizeBytes, totalUncompressed)})
            </span>
          </span>
        </div>

        {/* Optional per-category DB sub-rows */}
        {breakdown.dbCategories && breakdown.dbCategories.length > 0 && (
          <div className="ml-5 space-y-1 border-l border-stone-800 pl-3">
            {breakdown.dbCategories.map((cat) => (
              <div
                key={cat.id}
                className="flex items-center justify-between gap-2 text-[11px] text-stone-400"
              >
                <span className="flex min-w-0 items-center gap-1.5">
                  <span
                    className={`h-1.5 w-1.5 shrink-0 rounded-full ${
                      CATEGORY_COLOR[cat.id] ?? CATEGORY_COLOR.other
                    }`}
                  />
                  <span className="truncate">{cat.label}</span>
                  {cat.rowCount > 0 && (
                    <span className="shrink-0 text-[10px] text-stone-500">
                      ({cat.rowCount.toLocaleString()})
                    </span>
                  )}
                </span>
                <span className="shrink-0 tabular-nums text-stone-300">
                  {formatBytes(cat.sizeBytes)}
                </span>
              </div>
            ))}
          </div>
        )}

        {/* Covers row */}
        <div className="flex items-center justify-between gap-2 text-stone-200">
          <span className="flex items-center gap-2">
            <ImageIcon className="h-3.5 w-3.5 text-amber-400" />
            <span className="font-medium">Cover Art</span>
            <span className="text-[11px] text-stone-400">
              {includeCovers === false
                ? '(not included)'
                : `(${breakdown.coverCount.toLocaleString()} ${breakdown.coverCount === 1 ? 'file' : 'files'})`}
            </span>
          </span>
          <span className="tabular-nums text-stone-200">
            {formatBytes(breakdown.coversSizeBytes)}{' '}
            <span className="text-[11px] text-stone-400">
              ({formatPercent(breakdown.coversSizeBytes, totalUncompressed)})
            </span>
          </span>
        </div>

        {/* Manifest row */}
        {breakdown.manifestSizeBytes > 0 && (
          <div className="flex items-center justify-between gap-2 text-[11px] text-stone-400">
            <span className="flex items-center gap-2">
              <FileJson className="h-3.5 w-3.5 text-stone-500" />
              <span>Manifest</span>
              <span className="font-mono text-[10px] text-stone-500">manifest.json</span>
            </span>
            <span className="tabular-nums">{formatBytes(breakdown.manifestSizeBytes)}</span>
          </div>
        )}
      </div>

      {/* Uncompressed vs Compressed footer */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-800/80 pt-2 text-[11px] text-stone-400">
        <span>
          Uncompressed:{' '}
          <span className="font-medium text-stone-200">{formatBytes(totalUncompressed)}</span>
        </span>
        <span>
          Archive (<code className="text-stone-300">.tar.gz</code>):{' '}
          <span className="font-medium text-stone-200">
            {formatBytes(breakdown.compressedTotalBytes)}
          </span>
          {savedPct > 0 && (
            <span className="ml-1.5 rounded-full bg-emerald-500/15 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
              {savedPct}% smaller
            </span>
          )}
        </span>
      </div>
    </div>
  );
}
