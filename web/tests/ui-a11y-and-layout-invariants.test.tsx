import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { GlobalSearchBar } from '../src/components/layout/GlobalSearchBar';
import { LibraryAlphaRail } from '../src/components/library/LibraryAlphaRail';
import { InfoPopover } from '../src/components/ui/InfoPopover';
import { Select } from '../src/components/ui/Select';
import { SortDropdown } from '../src/components/ui/SortDropdown';
import { StarRatingInput } from '../src/components/ui/StarRatingInput';
import { downloadBlobFile } from '../src/lib/download-blob';
import { handleMenuItemsKeyDown } from '../src/lib/floating-viewport';
import { applyVisualTheme, loadVisualThemePresets } from '../src/lib/themes';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const initialDom = setupDomEnvironment();
const { cleanup, fireEvent, render } = await import('@testing-library/react');
initialDom.cleanup();

const SRC_ROOT = join(import.meta.dir, '../src');
const readSrc = (relPath: string) => readFileSync(join(SRC_ROOT, relPath), 'utf8');

describe('UI static invariants — tokens, endpoints, and modal insets', () => {
  it('C1: contains zero undefined shadcn tokens in review, rating, and book card components', () => {
    const forbidden =
      /\b(?:bg|text|border|ring|placeholder:text)-(?:primary|primary-foreground|background|foreground|border|muted|muted-foreground|destructive)\b/;
    for (const file of [
      'components/book-detail/BookUserReviewSection.tsx',
      'components/ui/StarRatingInput.tsx',
      'components/library/BookCard.tsx',
    ]) {
      expect(readSrc(file)).not.toMatch(forbidden);
    }
  });

  it('C3: fetches inbox count from /api/inbox/count rather than nonexistent /api/admin/inbox/count', () => {
    const hookSrc = readSrc('hooks/useAppVersionAndInbox.ts');
    const inboxApiSrc = readSrc('lib/api/inbox.ts');
    expect(hookSrc).toContain('inboxApi.getInboxCount');
    expect(inboxApiSrc).toContain('/api/inbox/count');
    expect(hookSrc).not.toContain('/api/admin/inbox/count');
    expect(inboxApiSrc).not.toContain('/api/admin/inbox/count');
  });

  it('H5: avoids double-adding safe-inset-bottom and native-bottom-chrome-height on modals/sheets', () => {
    for (const file of [
      'components/player/PlayerSettingsModal.tsx',
      'components/player/FileInfoModal.tsx',
    ]) {
      const src = readSrc(file);
      expect(src).toContain(
        'pb-[max(var(--native-bottom-chrome-height,0px),var(--safe-inset-bottom,0px))]'
      );
      expect(src).not.toContain('calc(var(--safe-inset-bottom)+var(--native-bottom-chrome-height');
    }
    expect(readSrc('components/player/FileInfoModal.tsx')).toContain(
      'min-h-0 flex-1 overflow-y-auto'
    );
    expect(readSrc('components/layout/Sidebar.tsx')).toContain('modal-sheet-safe-bottom');
  });

  it('H6 & M5: protects unmount races in DownloadsContext/PlayerContext and cleans up ConvertAudioPage audio', () => {
    const dlSrc = readSrc('context/DownloadsContext.tsx');
    expect(dlSrc).toContain('if (!mountedRef.current) return;');
    expect(dlSrc).toContain('controller.abort()');

    const playerSrc = readSrc('context/PlayerContext.tsx');
    expect(playerSrc).toContain('playBookGenRef.current += 1;');
    expect(playerSrc).toContain('audioLoadGenRef.current += 1;');

    const convertSrc = readSrc('pages/ConvertAudioPage.tsx');
    expect(convertSrc).toContain("audio.removeAttribute('src')");
    expect(convertSrc).not.toContain("audioRef.current.src = ''");

    const tonesSrc = readSrc('lib/tones.ts');
    expect(tonesSrc).toContain('scheduleIdleSuspend');
    expect(tonesSrc).toContain('gainNode.disconnect()');
  });

  it('L5: includes meta description in index.html and static robots.txt', () => {
    const html = readFileSync(join(import.meta.dir, '../index.html'), 'utf8');
    expect(html).toContain('name="description"');
    const robots = readFileSync(join(import.meta.dir, '../public/robots.txt'), 'utf8');
    expect(robots).toContain('User-agent: *');
    expect(robots).toContain('Disallow: /');
  });
});

describe('UI accessibility & interactive DOM invariants', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('H1: GlobalSearchBar renders native <input type="search" role="combobox"> isolated in a search form with autocomplete disabled', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter>
        <GlobalSearchBar
          activeLibraryId="lib-1"
          books={[]}
          seriesList={[]}
          authorsList={[]}
          narratorsList={[]}
          coverVersions={{}}
        />
      </MemoryRouter>
    );
    expect(html).toContain('<form role="search" autoComplete="off"');
    expect(html).toContain('<input');
    expect(html).toContain('id="global-search"');
    expect(html).toContain('role="combobox"');
    expect(html).toContain('autoComplete="off"');
    expect(html).not.toContain('<textarea');
  });

  it('H1: Select & SortDropdown include visible label in accessible name and expose listbox state', () => {
    const { getByRole } = render(
      <Select
        ariaLabel="Inbox grouping mode"
        value="series"
        onChange={() => {}}
        options={[
          { value: 'series', label: 'Group: Author / Series' },
          { value: 'flat', label: 'Flat list' },
        ]}
      />
    );
    const trigger = getByRole('combobox');
    expect(trigger.getAttribute('aria-label')).toBe('Inbox grouping mode: Group: Author / Series');

    fireEvent.click(trigger);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(getByRole('listbox')).toBeTruthy();

    cleanup();

    const sortRender = render(
      <SortDropdown
        ariaLabel="Sort books"
        value="title"
        direction="asc"
        onChange={() => {}}
        options={[
          { value: 'title', label: 'Title', defaultDirection: 'asc' },
          { value: 'author', label: 'Author', defaultDirection: 'asc' },
        ]}
      />
    );
    const sortTrigger = sortRender.getByRole('combobox');
    expect(sortTrigger.getAttribute('aria-label')).toBe('Sort books: Title');
    fireEvent.click(sortTrigger);
    expect(sortTrigger.getAttribute('aria-controls')).toBeTruthy();
    expect(sortTrigger.getAttribute('aria-activedescendant')).toBeTruthy();
  });

  it('H1: LibraryAlphaRail and InfoPopover meet >= 24x24px target sizing classes', () => {
    const railHtml = renderToStaticMarkup(
      <LibraryAlphaRail
        sortDir="asc"
        availableAlphaLetters={new Set(['A', 'B'])}
        activeAlphaJump={null}
        onJumpToLetter={() => {}}
      />
    );
    expect(railHtml).toContain('h-6 w-6');
    expect(railHtml).not.toContain('h-5 w-5');

    const infoHtml = renderToStaticMarkup(
      <InfoPopover label="About status" title="Status">
        Details
      </InfoPopover>
    );
    expect(infoHtml).toContain('h-6 w-6');
  });

  it('H3: applyVisualTheme sets high-contrast --theme-on-accent on light themes', async () => {
    await loadVisualThemePresets();
    applyVisualTheme('clean-light', document, null);
    expect(document.documentElement.classList.contains('light')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--theme-on-accent')).toBe('#ffffff');

    applyVisualTheme('warm-stone', document, null);
    expect(document.documentElement.classList.contains('dark')).toBe(true);
    expect(document.documentElement.style.getPropertyValue('--theme-on-accent')).toBe('#0c0a09');
  });

  it('H4: handleMenuItemsKeyDown cycles enabled menu items with ArrowDown, ArrowUp, Home, and End', () => {
    const menu = document.createElement('div');
    menu.setAttribute('role', 'menu');
    const b1 = document.createElement('button');
    b1.setAttribute('role', 'menuitem');
    const b2 = document.createElement('button');
    b2.setAttribute('role', 'menuitem');
    b2.disabled = true;
    const b3 = document.createElement('button');
    b3.setAttribute('role', 'menuitemcheckbox');
    menu.append(b1, b2, b3);
    document.body.appendChild(menu);

    const makeKeyEvt = (key: string) =>
      ({
        key,
        preventDefault: mock(() => {}),
        stopPropagation: mock(() => {}),
      }) as unknown as Parameters<typeof handleMenuItemsKeyDown>[0];

    handleMenuItemsKeyDown(makeKeyEvt('Home'), menu);
    expect(document.activeElement).toBe(b1);

    handleMenuItemsKeyDown(makeKeyEvt('ArrowDown'), menu);
    expect(document.activeElement).toBe(b3);

    handleMenuItemsKeyDown(makeKeyEvt('ArrowDown'), menu);
    expect(document.activeElement).toBe(b1);

    handleMenuItemsKeyDown(makeKeyEvt('End'), menu);
    expect(document.activeElement).toBe(b3);

    handleMenuItemsKeyDown(makeKeyEvt('Home'), menu);
    expect(document.activeElement).toBe(b1);

    menu.remove();
  });

  it('C1: StarRatingInput renders valid stone/amber theme classes', () => {
    const html = renderToStaticMarkup(<StarRatingInput value={3.5} onChange={() => {}} />);
    expect(html).toContain('text-stone-600');
    expect(html).toContain('text-amber-400');
    expect(html).toContain('focus-visible:ring-amber-500/60');
  });

  it('L4: downloadBlobFile defers URL.revokeObjectURL instead of revoking synchronously', () => {
    const origCreate = URL.createObjectURL;
    const origRevoke = URL.revokeObjectURL;
    const created: string[] = [];
    const revoked: string[] = [];
    URL.createObjectURL = () => {
      created.push('blob:test-url');
      return 'blob:test-url';
    };
    URL.revokeObjectURL = (url: string) => {
      revoked.push(url);
    };
    try {
      downloadBlobFile(new Blob(['hello']), 'test.txt', 50);
      expect(created).toEqual(['blob:test-url']);
      expect(revoked).toEqual([]);
    } finally {
      URL.createObjectURL = origCreate;
      URL.revokeObjectURL = origRevoke;
    }
  });
});
