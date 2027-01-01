import type { BatchJobKind, ScanProgress } from '../types/api';

export const JOB_LABELS: Record<BatchJobKind, string> = {
  embed: 'Quick Embed Metadata',
  quick_match: 'Quick Match',
  rescan: 'Re-Scan',
  match_authors: 'Match Authors',
  merge_authors: 'Merge Duplicate Authors',
  merge_narrators: 'Merge Duplicate Narrators',
  check_series_audible: 'Check Series on Audible',
  check_authors_audible: 'Check Authors on Audible',
  check_narrators_audible: 'Check Narrators on Audible',
  import_file_metadata: 'Import File Metadata',
  check_file_metadata: 'Check File Metadata',
  analyze_loudness: 'Analyze Loudness',
  detect_silence: 'Detect Silence Chapters',
  identify_audio: 'Identify from Audio',
  align_ebook: 'Align Ebook & Audio',
  organize: 'Organize Files',
  move_library: 'Move to Library',
  import: 'Import from Inbox',
  inbox_scan: 'Scan Inbox',
  inbox_split: 'Split Inbox Folder',
  backup: 'Database Backup',
  backup_restore: 'Restore Backup',
  hardcover_sync: 'Sync to Hardcover',
  server_sync: 'Server Sync',
  batch_delete: 'Delete Audiobooks',
  recycle_restore: 'Restore from Recycle Bin',
  recycle_delete: 'Delete from Recycle Bin',
  inbox_delete: 'Delete Inbox Items',
  prune_missing: 'Purge Missing Items',
  convert: 'Merge / Convert Audio',
  refresh_ratings: 'Refresh Ratings',
  scheduled_task: 'Scheduled Task',
};

export function formatScanCompletedSummary(scan: ScanProgress): string {
  const parts: string[] = [];
  if (scan.booksAdded > 0) parts.push(`+${scan.booksAdded} added`);
  if (scan.booksUpdated > 0) parts.push(`${scan.booksUpdated} updated`);
  if (scan.booksMissing > 0) parts.push(`${scan.booksMissing} missing`);
  if (parts.length === 0) {
    return scan.tracksSkipped > 0
      ? `Up to date • ${scan.tracksSkipped} skipped`
      : 'Library up to date';
  }
  return parts.join(' • ');
}
