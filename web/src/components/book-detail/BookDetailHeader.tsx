import { Download } from 'lucide-react';
import { type DownloadEntry, useDownloadsStore } from '../../context/DownloadsContext';
import { triggerOpenClientFolder, type ResolvedClientTarget } from '../../lib/client-paths';
import { isEpubEbook } from '../../lib/ebook-formats';
import type {
  AudibleRegion,
  BookDetail,
  BookSummary,
  CustomSearchLink,
  SearchLinkLayoutItem,
} from '../../types/api';
import { BookExternalLinksMenu } from '../library/BookExternalLinksMenu';
import { BookManageMenu } from '../library/BookManageMenu';
import { PageHeader } from '../ui/PageHeader';

interface BookDetailHeaderProps {
  displayBook: BookDetail;
  detail: BookDetail | null;
  hasFullDetail: boolean;
  isAdmin: boolean;
  canDownload: boolean;
  isFinished: boolean;
  progressPct: number;
  dl: DownloadEntry | null;
  downloadPercent: number;
  isOnline: boolean;
  audibleRegion: AudibleRegion;
  onAudibleRegionChange: (region: AudibleRegion) => void;
  customSearchLinks: CustomSearchLink[];
  searchLinksLayout: SearchLinkLayoutItem[] | null;
  onCustomSearchLinksChange: (links: CustomSearchLink[]) => void;
  editing: boolean;
  onToggleEdit: () => void;
  onDeleteBook?: (book: BookSummary) => void;
  isQuickMatching: boolean;
  canCancelQuickMatch: boolean;
  isCancellingQuickMatch: boolean;
  onQuickMatchBook?: (book: BookSummary) => void;
  onCancelQuickMatchBook?: (bookId: string) => void;
  onOpenMatchMetadata: () => void;
  onRemoveDownload: () => void;
  onUpdateDownload: () => void;
  onAddToCollection: () => void;
  ebooks: BookDetail['ebooks'];
  ebookBusy: boolean;
  onUploadEbook?: () => void;
  onAlignEbook?: (ebook: BookDetail['ebooks'][number]) => void;
  onRemoveEbook?: (ebook: BookDetail['ebooks'][number]) => void;
  isEmbedding: boolean;
  embedPercent: number;
  onOpenEmbedModal: () => void;
  onConvertBook?: (book: BookSummary) => void;
  isAnalyzingLoudness: boolean;
  onRefreshRating: () => Promise<void>;
  onAnalyzeLoudness: () => Promise<void>;
  onOrganizeBook?: (book: BookSummary) => void;
  clientTarget: ResolvedClientTarget | null;
}

export function BookDetailHeader({
  displayBook,
  detail,
  hasFullDetail,
  isAdmin,
  canDownload,
  isFinished,
  progressPct,
  dl,
  downloadPercent,
  isOnline,
  audibleRegion,
  onAudibleRegionChange,
  customSearchLinks,
  searchLinksLayout,
  onCustomSearchLinksChange,
  editing,
  onToggleEdit,
  onDeleteBook,
  isQuickMatching,
  canCancelQuickMatch,
  isCancellingQuickMatch,
  onQuickMatchBook,
  onCancelQuickMatchBook,
  onOpenMatchMetadata,
  onRemoveDownload,
  onUpdateDownload,
  onAddToCollection,
  ebooks,
  ebookBusy,
  onUploadEbook,
  onAlignEbook,
  onRemoveEbook,
  isEmbedding,
  embedPercent,
  onOpenEmbedModal,
  onConvertBook,
  isAnalyzingLoudness,
  onRefreshRating,
  onAnalyzeLoudness,
  onOrganizeBook,
  clientTarget,
}: BookDetailHeaderProps) {
  return (
    <PageHeader
      singleRow
      innerClassName="mx-auto max-w-6xl"
      controlsClassName="flex shrink-0 items-center gap-1.5 sm:gap-2"
      left={
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
            <h1 className="line-clamp-2 text-base font-bold leading-snug text-stone-100 sm:text-lg lg:line-clamp-1">
              {displayBook.title}
            </h1>
            {(isFinished || progressPct > 0) && (
              <span className="shrink-0 whitespace-nowrap text-xs font-medium text-stone-400">
                {isFinished ? 'Finished' : `${progressPct}%`}
              </span>
            )}
            {dl?.status === 'downloaded' && (
              <span
                title="Downloaded on this device"
                aria-label="Downloaded on this device"
                className="theme-accent-2-pill inline-flex h-5 w-5 shrink-0 items-center justify-center self-center rounded-md"
              >
                <Download className="h-3 w-3" />
              </span>
            )}
            {displayBook.explicit && (
              <span
                title="Explicit content"
                className="self-center rounded-md bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wide text-rose-300 ring-1 ring-rose-500/35"
              >
                Explicit
              </span>
            )}
            {displayBook.abridged && (
              <span className="self-center rounded-md bg-stone-800 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-stone-300 ring-1 ring-stone-700">
                Abridged
              </span>
            )}
            {displayBook.dramatized && (
              <span
                title="Dramatized / full-cast adaptation"
                className="self-center rounded-md bg-violet-500/20 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-violet-300 ring-1 ring-violet-500/35"
              >
                Dramatized
              </span>
            )}
          </div>
        </div>
      }
      controls={
        <>
          <BookExternalLinksMenu
            book={displayBook}
            region={audibleRegion}
            onRegionChange={onAudibleRegionChange}
            customSearchLinks={customSearchLinks}
            searchLinksLayout={searchLinksLayout}
            onCustomSearchLinksChange={onCustomSearchLinksChange}
            align="right"
            size="sm"
            iconOnlyOnMobile
          />

          <BookManageMenu
            book={detail ?? displayBook}
            isAdmin={isAdmin}
            disabled={!hasFullDetail}
            editing={editing}
            onToggleEdit={onToggleEdit}
            onDelete={onDeleteBook && detail ? () => onDeleteBook(detail) : undefined}
            isQuickMatching={isQuickMatching}
            canCancelQuickMatch={canCancelQuickMatch}
            isCancellingQuickMatch={isCancellingQuickMatch}
            align="right"
            size="sm"
            iconOnlyOnMobile
            canDownload={canDownload}
            downloadStatus={dl?.status ?? null}
            downloadPercent={downloadPercent}
            downloadUpdateAvailable={dl?.syncStatus === 'update_available'}
            isOnline={isOnline}
            onDownloadBook={() => {
              void useDownloadsStore.getState().downloadBook(displayBook.id);
            }}
            onCancelDownload={() => {
              void useDownloadsStore.getState().cancelDownload(displayBook.id);
            }}
            onRemoveDownload={onRemoveDownload}
            onUpdateDownload={onUpdateDownload}
            onAddToCollection={onAddToCollection}
            ebooks={ebooks}
            ebookBusy={ebookBusy}
            onUploadEbook={isAdmin ? onUploadEbook : undefined}
            onAlignEbook={isAdmin ? onAlignEbook : undefined}
            onRemoveEbook={isAdmin ? onRemoveEbook : undefined}
            onQuickMatch={
              onQuickMatchBook && detail
                ? () => {
                    onQuickMatchBook(detail);
                  }
                : undefined
            }
            onCancelQuickMatch={
              onCancelQuickMatchBook && detail ? () => onCancelQuickMatchBook(detail.id) : undefined
            }
            onOpenMatchMetadata={onOpenMatchMetadata}
            isEmbedding={isEmbedding}
            embedPercent={embedPercent}
            trackCount={detail?.tracks.length ?? 0}
            onEmbedMetadata={
              detail && ((detail.tracks.length ?? 0) > 0 || ebooks.some((eb) => isEpubEbook(eb)))
                ? onOpenEmbedModal
                : undefined
            }
            onConvert={
              onConvertBook && detail && !detail.missingAt ? () => onConvertBook(detail) : undefined
            }
            isAnalyzingLoudness={isAnalyzingLoudness}
            onRefreshRating={onRefreshRating}
            onAnalyzeLoudness={onAnalyzeLoudness}
            onOrganize={
              onOrganizeBook && detail && !detail.missingAt
                ? () => onOrganizeBook(detail)
                : undefined
            }
            clientTarget={clientTarget}
            onOpenClientFolder={triggerOpenClientFolder}
          />
        </>
      }
    />
  );
}
