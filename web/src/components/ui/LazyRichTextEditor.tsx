import { lazy, Suspense } from 'react';
import { createMemoizedLoader } from '../../lib/route-preload';
import type { RichTextEditorProps } from './RichTextEditor';

export type { RichTextEditorProps };

const loadRichTextEditor = createMemoizedLoader(() => import('./RichTextEditor'));

const RichTextEditorImpl = lazy(() =>
  loadRichTextEditor().then((m) => ({ default: m.RichTextEditor }))
);

const FALLBACK_HEIGHT_CLASS: Record<4 | 5 | 6, string> = {
  4: 'min-h-[7.5rem]',
  5: 'min-h-[9rem]',
  6: 'min-h-[11rem]',
};

export function LazyRichTextEditor(props: RichTextEditorProps) {
  const heightClass = FALLBACK_HEIGHT_CLASS[props.rows ?? 5];

  return (
    <Suspense
      fallback={
        <div
          aria-hidden="true"
          className={`w-full animate-pulse rounded-lg border border-stone-700 bg-stone-950/90 ${heightClass}`}
        />
      }
    >
      <RichTextEditorImpl {...props} />
    </Suspense>
  );
}
