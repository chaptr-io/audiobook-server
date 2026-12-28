import { Popover } from '@base-ui/react/popover';
import { ImagePlus, Link2, Loader2, Search } from 'lucide-react';
import { type ChangeEvent, type FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { ApiError, api } from '../../lib/api';
import { handleMenuItemsKeyDown, useFloatingViewportPadding } from '../../lib/floating-viewport';
import type { BookDetail, BookSummary } from '../../types/api';
import { ClearableInput, type ClearableInputElement } from '../ui/ClearableInput';
import { ScrollableMenuArea } from '../ui/ScrollableMenuArea';
import { CoverImageSearchModal } from './CoverImageSearchModal';

export interface BookCoverControlsProps {
  detail: BookDetail;
  onCoverUpdated: (
    updatedSummary: BookSummary,
    sidecarWritten: boolean,
    statusText: string
  ) => void;
  onStatusMsg: (msg: string | null) => void;
}

type CoverPopoverMode = 'menu' | 'url';

export function BookCoverControls({ detail, onCoverUpdated, onStatusMsg }: BookCoverControlsProps) {
  const [uploadingCover, setUploadingCover] = useState(false);
  const [popoverOpen, setPopoverOpen] = useState(false);
  const [popoverMode, setPopoverMode] = useState<CoverPopoverMode>('menu');
  const [coverSearchOpen, setCoverSearchOpen] = useState(false);
  const [coverUrlInput, setCoverUrlInput] = useState('');
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const popupRef = useRef<HTMLDivElement | null>(null);
  const urlInputRef = useRef<ClearableInputElement | null>(null);
  const collisionPadding = useFloatingViewportPadding(popoverOpen, 8);

  const closePopover = useCallback(() => {
    setPopoverOpen(false);
    setPopoverMode('menu');
  }, []);

  const handleOpenChange = useCallback(
    (nextOpen: boolean) => {
      if (uploadingCover && nextOpen) return;
      if (nextOpen) {
        setPopoverMode('menu');
        setPopoverOpen(true);
      } else {
        closePopover();
      }
    },
    [closePopover, uploadingCover]
  );

  // Reset popover state if navigated to a different book
  useEffect(() => {
    setPopoverOpen(false);
    setPopoverMode('menu');
    setCoverUrlInput('');
  }, [detail.id]);

  // Move focus to URL input when switching from the menu to the URL form
  useEffect(() => {
    if (popoverOpen && popoverMode === 'url') {
      urlInputRef.current?.focus();
    }
  }, [popoverMode, popoverOpen]);

  const handleCoverUpload = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setUploadingCover(true);
    onStatusMsg(null);
    try {
      const res = await api.uploadCover(detail.id, file, true);
      const updatedSummary: BookSummary = {
        ...detail,
        hasCover: true,
        coverUrl: res.coverUrl,
        coverPalette: res.coverPalette ?? null,
      };
      onCoverUpdated(
        updatedSummary,
        Boolean(res.sidecarWritten),
        res.sidecarWritten
          ? 'Cover updated and saved alongside audiobook.'
          : 'Cover updated in cache.'
      );
    } catch (err) {
      onStatusMsg(err instanceof ApiError ? err.message : 'Cover upload failed');
    } finally {
      setUploadingCover(false);
      e.target.value = '';
    }
  };

  const handleCoverFromUrl = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = coverUrlInput.trim();
    if (!trimmed) return;
    setUploadingCover(true);
    onStatusMsg(null);
    try {
      const res = await api.importBookCoverFromUrl(detail.id, trimmed, true);
      const updatedSummary: BookSummary = {
        ...detail,
        hasCover: true,
        coverUrl: res.coverUrl,
        coverPalette: res.coverPalette ?? null,
      };
      setCoverUrlInput('');
      closePopover();
      onCoverUpdated(
        updatedSummary,
        Boolean(res.sidecarWritten),
        res.sidecarWritten
          ? 'Cover imported from URL and saved alongside audiobook.'
          : 'Cover imported from URL into cache.'
      );
    } catch (err) {
      onStatusMsg(err instanceof ApiError ? err.message : 'Failed to import cover from URL');
    } finally {
      setUploadingCover(false);
    }
  };

  return (
    <>
      <input
        ref={fileInputRef}
        id="book-cover-upload"
        name="cover"
        type="file"
        accept="image/jpeg,image/png,image/webp"
        onChange={handleCoverUpload}
        className="hidden"
      />
      <Popover.Root open={popoverOpen} onOpenChange={handleOpenChange} modal={false}>
        <Popover.Trigger
          disabled={uploadingCover}
          title="Change cover"
          aria-label="Change cover"
          aria-haspopup={popoverMode === 'url' && popoverOpen ? 'dialog' : 'menu'}
          className="absolute bottom-3 right-3 z-10 flex h-8 w-8 cursor-pointer items-center justify-center rounded-full bg-stone-950/80 text-stone-100 shadow-lg ring-1 ring-stone-700/60 backdrop-blur-sm transition hover:bg-amber-500 hover:text-stone-950 disabled:cursor-not-allowed disabled:opacity-50"
        >
          {uploadingCover ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <ImagePlus className="h-4 w-4" />
          )}
        </Popover.Trigger>

        {popoverOpen && (
          <Popover.Portal>
            <Popover.Positioner
              side="top"
              align="end"
              sideOffset={8}
              collisionPadding={collisionPadding}
              className="z-[64]"
            >
              {popoverMode === 'menu' ? (
                <Popover.Popup
                  ref={popupRef}
                  role="menu"
                  aria-label="Change cover options"
                  initialFocus={popupRef}
                  onKeyDown={(e) => handleMenuItemsKeyDown(e, popupRef.current)}
                  className="animate-popover-in flex max-h-[var(--available-height)] min-w-[10.5rem] flex-col overflow-hidden rounded-xl border border-stone-700 bg-stone-950/95 theme-popover-shadow backdrop-blur outline-none"
                >
                  <ScrollableMenuArea surface="950" className="p-1">
                    <button
                      type="button"
                      role="menuitem"
                      disabled={uploadingCover}
                      onClick={() => {
                        closePopover();
                        fileInputRef.current?.click();
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-stone-100 transition hover:bg-amber-500 hover:text-stone-950 focus:bg-amber-500 focus:text-stone-950 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <ImagePlus className="h-3.5 w-3.5 shrink-0" />
                      Upload image
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={uploadingCover}
                      onClick={() => setPopoverMode('url')}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-stone-100 transition hover:bg-amber-500 hover:text-stone-950 focus:bg-amber-500 focus:text-stone-950 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Link2 className="h-3.5 w-3.5 shrink-0" />
                      Import from URL
                    </button>
                    <button
                      type="button"
                      role="menuitem"
                      disabled={uploadingCover}
                      onClick={() => {
                        closePopover();
                        setCoverSearchOpen(true);
                      }}
                      className="flex w-full cursor-pointer items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-xs font-medium text-stone-100 transition hover:bg-amber-500 hover:text-stone-950 focus:bg-amber-500 focus:text-stone-950 focus:outline-none disabled:cursor-not-allowed disabled:opacity-50"
                    >
                      <Search className="h-3.5 w-3.5 shrink-0" />
                      Search images
                    </button>
                  </ScrollableMenuArea>
                </Popover.Popup>
              ) : (
                <Popover.Popup
                  role="dialog"
                  aria-label="Import cover from URL"
                  className="animate-popover-in flex max-h-[var(--available-height)] w-72 max-w-[calc(100vw-2rem)] flex-col overflow-hidden rounded-xl border border-stone-700 bg-stone-950/95 theme-popover-shadow backdrop-blur outline-none"
                >
                  <ScrollableMenuArea surface="950" className="p-2">
                    <form
                      onSubmit={(e) => void handleCoverFromUrl(e)}
                      className="flex items-center gap-1.5"
                    >
                      <ClearableInput
                        ref={urlInputRef}
                        id="book-cover-url"
                        name="coverUrl"
                        type="url"
                        aria-label="Cover image URL"
                        clearSize="sm"
                        value={coverUrlInput}
                        onChange={(e) => setCoverUrlInput(e.target.value)}
                        onClear={() => setCoverUrlInput('')}
                        clearLabel="Clear cover URL"
                        placeholder="https://... (JPEG/PNG/WebP)"
                        required
                        wrapperClassName="min-w-0 flex-1"
                        className="max-h-28 w-full !overflow-y-auto break-all rounded-lg border border-stone-700 bg-stone-900 px-2.5 py-1.5 text-xs text-stone-100 outline-none focus:border-amber-500"
                      />
                      <button
                        type="submit"
                        disabled={uploadingCover || !coverUrlInput.trim()}
                        className="shrink-0 cursor-pointer rounded-lg bg-amber-500 px-2.5 py-1.5 text-xs font-semibold text-stone-950 transition hover:bg-amber-400 disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        {uploadingCover ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          'Fetch'
                        )}
                      </button>
                    </form>
                  </ScrollableMenuArea>
                </Popover.Popup>
              )}
            </Popover.Positioner>
          </Popover.Portal>
        )}
      </Popover.Root>
      {coverSearchOpen && (
        <CoverImageSearchModal
          detail={detail}
          onClose={() => setCoverSearchOpen(false)}
          onCoverUpdated={onCoverUpdated}
          onStatusMsg={onStatusMsg}
        />
      )}
    </>
  );
}
