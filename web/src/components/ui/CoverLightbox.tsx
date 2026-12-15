import { ExternalLink, X } from 'lucide-react';
import { type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { canNativeOpenImageExternally, nativeOpenImageExternally } from '../../lib/native-bridge';
import { useModalBackHandler } from '../../lib/useModalBackHandler';

interface CoverLightboxProps {
  src: string;
  title: string;
  subtitle?: string | null;
  onClose: () => void;
}

export function CoverLightbox({ src, title, subtitle, onClose }: CoverLightboxProps) {
  useModalBackHandler(onClose);
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const closeButtonRef = useRef<HTMLButtonElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [dimensions, setDimensions] = useState<{ width: number; height: number } | null>(null);
  const [imgError, setImgError] = useState(false);

  // Reset image metadata when src changes, and pick up dimensions if already cached
  useEffect(() => {
    setImgError(false);
    const img = imgRef.current;
    if (img?.complete && img.naturalWidth > 0 && img.naturalHeight > 0) {
      setDimensions({ width: img.naturalWidth, height: img.naturalHeight });
    } else {
      setDimensions(null);
    }
  }, [src]);

  // Open in the browser top layer (handles inert background, focus trap, and focus restoration)
  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    if (!dialog.open) {
      if (typeof dialog.showModal === 'function') {
        dialog.showModal();
      } else {
        dialog.setAttribute('open', '');
      }
    }
    closeButtonRef.current?.focus();

    return () => {
      if (dialog.open) {
        if (typeof dialog.close === 'function') {
          dialog.close();
        } else {
          dialog.removeAttribute('open');
        }
      }
    };
  }, []);

  // Close on native Escape / cancel event
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;

    const handleCancel = (e: Event) => {
      e.preventDefault();
      onClose();
    };

    dialog.addEventListener('cancel', handleCancel);
    return () => dialog.removeEventListener('cancel', handleCancel);
  }, [onClose]);

  const metaParts: string[] = [];
  if (subtitle) metaParts.push(subtitle);
  if (dimensions) metaParts.push(`${dimensions.width} × ${dimensions.height}`);

  const openExternallyLabel = canNativeOpenImageExternally()
    ? 'Open original cover image in external app'
    : 'Open original cover image in new tab';
  const openExternallyTitle = canNativeOpenImageExternally()
    ? 'Open original image in external app'
    : 'Open original image in new tab';

  const handleOpenOriginalClick = (e: MouseEvent<HTMLAnchorElement>) => {
    if (nativeOpenImageExternally(src, title)) {
      e.preventDefault();
    }
  };

  return createPortal(
    <dialog
      ref={dialogRef}
      aria-label={`${title} cover`}
      onClick={onClose}
      className="ui-modal-dialog fixed inset-0 m-0 h-dvh max-h-none w-dvw max-w-none flex-col border-0 bg-black/85 p-0 text-inherit backdrop-blur-md"
      style={{
        paddingTop: 'var(--safe-inset-top, 0px)',
        paddingBottom:
          'max(var(--native-bottom-chrome-height, 0px), var(--safe-inset-bottom, 0px))',
      }}
    >
      {/* Top bar */}
      <div className="flex shrink-0 items-center justify-between gap-4 px-4 py-3 sm:px-6 sm:py-4">
        <div onClick={(e) => e.stopPropagation()} className="min-w-0">
          <h2 className="truncate text-sm font-semibold text-white sm:text-base">{title}</h2>
          {metaParts.length > 0 && (
            <p className="truncate text-xs text-white/75">{metaParts.join(' • ')}</p>
          )}
        </div>

        <div onClick={(e) => e.stopPropagation()} className="flex shrink-0 items-center gap-2">
          <a
            href={src}
            target="_blank"
            rel="noopener noreferrer"
            onClick={handleOpenOriginalClick}
            aria-label={openExternallyLabel}
            title={openExternallyTitle}
            className="flex h-9 w-9 items-center justify-center rounded-full border border-stone-700/80 bg-stone-900/90 text-stone-300 shadow-lg backdrop-blur transition hover:border-stone-600 hover:bg-stone-800 hover:text-stone-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            <ExternalLink className="h-4 w-4" />
          </a>
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label="Close cover preview"
            title="Close (Esc)"
            className="flex h-9 w-9 items-center justify-center rounded-full border border-stone-700/80 bg-stone-900/90 text-stone-200 shadow-lg backdrop-blur transition hover:border-stone-600 hover:bg-stone-800 hover:text-stone-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-amber-400"
          >
            <X className="h-5 w-5" />
          </button>
        </div>
      </div>

      {/* Centered cover stage */}
      <div className="flex min-h-0 flex-1 items-center justify-center px-4 pb-6 pt-1 sm:px-8 sm:pb-8">
        {imgError ? (
          <div
            onClick={(e) => e.stopPropagation()}
            className="rounded-2xl border border-stone-800 bg-stone-900/95 px-6 py-5 text-sm text-stone-300 shadow-2xl"
          >
            Unable to load full-resolution cover image.
          </div>
        ) : (
          <img
            ref={imgRef}
            src={src}
            alt={title}
            decoding="async"
            onClick={(e) => e.stopPropagation()}
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight > 0) {
                setDimensions({ width: img.naturalWidth, height: img.naturalHeight });
              }
            }}
            onError={() => setImgError(true)}
            className="h-auto max-h-full min-h-0 w-auto max-w-full min-w-0 rounded-xl object-contain shadow-2xl shadow-black/80 ring-1 ring-white/10"
          />
        )}
      </div>
    </dialog>,
    document.body
  );
}
