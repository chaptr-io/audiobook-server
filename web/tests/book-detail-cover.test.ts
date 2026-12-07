import { describe, expect, it } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const BOOK_DETAIL_PAGE_PATH = join(import.meta.dir, '..', 'src', 'pages', 'BookDetailPage.tsx');
const BOOK_HERO_SECTION_PATH = join(
  import.meta.dir,
  '..',
  'src',
  'components',
  'book-detail',
  'BookHeroSection.tsx'
);

describe('BookDetailPage cover loading', () => {
  const source = readFileSync(BOOK_DETAIL_PAGE_PATH, 'utf8');
  const heroSource = readFileSync(BOOK_HERO_SECTION_PATH, 'utf8');

  it('uses cached thumb size with eager high-priority decoding for the hero BookCover', () => {
    const bookCoverTags = [...heroSource.matchAll(/<BookCover\b[\s\S]*?\/>/g)].map((m) => m[0]);
    expect(bookCoverTags.length).toBeGreaterThanOrEqual(1);

    for (const tag of bookCoverTags) {
      expect(tag).not.toContain('size="full"');
      expect(tag).toContain('size="thumb"');
      expect(tag).toContain('priority');
    }

    const heroCoverTag = bookCoverTags.find((tag) =>
      tag.includes('coverUrl={displayBook.coverUrl}')
    );
    expect(heroCoverTag).toBeDefined();
    expect(heroCoverTag).toContain('decoding="sync"');
    expect(heroCoverTag).toContain('bookId={displayBook.id}');
  });

  it('keeps full-resolution cover URL for CoverLightbox and preloads it on hover/focus', () => {
    expect(heroSource).toContain(
      "buildCoverUrl(displayBook.coverUrl, { version: coverVersion, size: 'full' })"
    );
    expect(heroSource).toMatch(/<LazyCoverLightbox[\s\S]*?src=\{fullCoverSrc\}/);
    expect(heroSource).toContain('onMouseEnter={() => preloadCoverUrls([fullCoverSrc])}');
    expect(heroSource).toContain('onFocus={() => preloadCoverUrls([fullCoverSrc])}');
  });

  it('lazy-loads heavy modals, panels, and collapsed admin accordions', () => {
    expect(source).not.toMatch(/^import\s+\{[^}]*AudibleMatchPanel[^}]*\}\s+from/m);
    expect(source).not.toMatch(/^import\s+\{[^}]*ChapterEditorModal[^}]*\}\s+from/m);
    expect(source).not.toMatch(/^import\s+\{[^}]*MetadataInspectorAccordion[^}]*\}\s+from/m);
    expect(source).not.toMatch(/^import\s+\{[^}]*BookHistoryModal[^}]*\}\s+from/m);
    expect(source).not.toMatch(/^import\s+\{[^}]*EmbedMetadataModal[^}]*\}\s+from/m);
    expect(source).toContain('LazyAudibleMatchPanel');
    expect(source).toContain('LazyChapterEditorModal');
    expect(source).toContain('LazyMetadataInspectorAccordion');
    expect(source).toContain('LazyBookHistoryAccordion');
  });
});
