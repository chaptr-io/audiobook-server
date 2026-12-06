import type { DownloadEntry, DownloadStatus } from '../context/DownloadsContext';
import type { BookSummary } from '../types/api';

export interface SeriesDownloadSummary {
  availableBooks: BookSummary[];
  missingCount: number;
  downloadedBooks: BookSummary[];
  activeBooks: BookSummary[];
  remainingBooks: BookSummary[];
  finishedRemainingCount: number;
  targetBooks: BookSummary[];
  targetBytes: number;
  allDownloaded: boolean;
  isDownloading: boolean;
  activeCompletedCount: number;
  activeTotalCount: number;
  activePercent: number;
}

export function isActiveDownloadStatus(status: DownloadStatus | null | undefined): boolean {
  return status === 'downloading' || status === 'queued' || status === 'saving';
}

export function summarizeSeriesDownloads(
  books: BookSummary[],
  getDownload: (bookId: string) => DownloadEntry | null,
  skipFinished: boolean
): SeriesDownloadSummary {
  const availableBooks = books.filter((b) => !b.missingAt);
  const missingCount = books.length - availableBooks.length;

  const downloadedBooks: BookSummary[] = [];
  const activeBooks: BookSummary[] = [];
  const remainingBooks: BookSummary[] = [];

  for (const book of availableBooks) {
    const status = getDownload(book.id)?.status;
    if (status === 'downloaded') {
      downloadedBooks.push(book);
    } else if (isActiveDownloadStatus(status)) {
      activeBooks.push(book);
    } else {
      remainingBooks.push(book);
    }
  }

  const finishedRemainingCount = remainingBooks.filter((b) =>
    Boolean(b.progress?.isFinished)
  ).length;
  const targetBooks = skipFinished
    ? remainingBooks.filter((b) => !b.progress?.isFinished)
    : remainingBooks;
  const targetBytes = targetBooks.reduce((sum, b) => sum + Math.max(0, b.sizeBytes ?? 0), 0);

  const allDownloaded =
    availableBooks.length > 0 && downloadedBooks.length === availableBooks.length;
  const isDownloading = activeBooks.length > 0;
  const activeCompletedCount = downloadedBooks.length;
  const activeTotalCount = downloadedBooks.length + activeBooks.length;

  let activePercent = 0;
  if (isDownloading) {
    let bytesDone = 0;
    let bytesTotal = 0;
    for (const book of downloadedBooks) {
      const dl = getDownload(book.id);
      const size = Math.max(0, dl?.totalBytes || book.sizeBytes || 0);
      bytesDone += size;
      bytesTotal += size;
    }
    for (const book of activeBooks) {
      const dl = getDownload(book.id);
      const size = Math.max(0, dl?.totalBytes || book.sizeBytes || 0);
      const done =
        size > 0
          ? Math.min(size, Math.max(0, dl?.bytesDownloaded ?? 0))
          : Math.max(0, dl?.bytesDownloaded ?? 0);
      bytesDone += done;
      bytesTotal += size;
    }
    activePercent = bytesTotal > 0 ? Math.min(100, Math.round((bytesDone / bytesTotal) * 100)) : 0;
  }

  return {
    availableBooks,
    missingCount,
    downloadedBooks,
    activeBooks,
    remainingBooks,
    finishedRemainingCount,
    targetBooks,
    targetBytes,
    allDownloaded,
    isDownloading,
    activeCompletedCount,
    activeTotalCount,
    activePercent,
  };
}
