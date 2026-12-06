export const MEDIA_KEY_NAMES = new Set([
  'MediaPlayPause',
  'MediaPlay',
  'MediaPause',
  'MediaTrackNext',
  'MediaTrackPrevious',
  'MediaStop',
]);

interface FocusableButtonLike {
  tagName?: string;
  blur?: () => void;
}

export interface TouchFocusDocumentLike {
  activeElement: FocusableButtonLike | null;
  addEventListener(
    type: string,
    listener: (event: Event) => void,
    options?: boolean | AddEventListenerOptions
  ): void;
  removeEventListener(
    type: string,
    listener: (event: Event) => void,
    options?: boolean | EventListenerOptions
  ): void;
}

function blurFocusedButton(doc: TouchFocusDocumentLike): void {
  const active = doc.activeElement;
  if (active && active.tagName?.toUpperCase() === 'BUTTON' && typeof active.blur === 'function') {
    active.blur();
  }
}

/**
 * Prevents touch-tapped buttons from retaining DOM focus so later hardware
 * media keys (e.g. Bluetooth headset play/pause) do not trigger `:focus-visible`
 * outlines on the last tapped control, while preserving keyboard navigation.
 */
export function installTouchFocusGuards(
  doc: TouchFocusDocumentLike | null = typeof document !== 'undefined'
    ? (document as unknown as TouchFocusDocumentLike)
    : null
): () => void {
  if (!doc) return () => {};

  let lastPointerType: string | null = null;

  const onPointerDown = (event: Event) => {
    const pointerType = (event as PointerEvent).pointerType;
    lastPointerType = typeof pointerType === 'string' ? pointerType : null;
  };

  const onClick = () => {
    if (lastPointerType === 'touch') {
      blurFocusedButton(doc);
    }
    lastPointerType = null;
  };

  const onKeyDown = (event: Event) => {
    const key = (event as KeyboardEvent).key;
    if (typeof key === 'string' && MEDIA_KEY_NAMES.has(key)) {
      blurFocusedButton(doc);
      return;
    }
    lastPointerType = null;
  };

  doc.addEventListener('pointerdown', onPointerDown, true);
  doc.addEventListener('click', onClick, true);
  doc.addEventListener('keydown', onKeyDown, true);

  return () => {
    doc.removeEventListener('pointerdown', onPointerDown, true);
    doc.removeEventListener('click', onClick, true);
    doc.removeEventListener('keydown', onKeyDown, true);
  };
}
