import { describe, expect, test } from 'bun:test';
import { readCssBundle } from './helpers/read-css-bundle';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getActivityHeatmapTier } from '../src/components/stats/ActivityHeatmap';

const WEB_SRC_DIR = join(import.meta.dir, '..', 'src');

function readWebSrc(relPath: string): string {
  if (relPath === 'index.css') return readCssBundle();
  return readFileSync(join(WEB_SRC_DIR, relPath), 'utf8');
}

describe('getActivityHeatmapTier', () => {
  test('maps daily listening seconds to expected 0-4 intensity tiers', () => {
    expect(getActivityHeatmapTier(-5)).toBe(0);
    expect(getActivityHeatmapTier(0)).toBe(0);
    expect(getActivityHeatmapTier(Number.NaN)).toBe(0);
    expect(getActivityHeatmapTier(60)).toBe(1);
    expect(getActivityHeatmapTier(1199)).toBe(1);
    expect(getActivityHeatmapTier(1200)).toBe(2);
    expect(getActivityHeatmapTier(3599)).toBe(2);
    expect(getActivityHeatmapTier(3600)).toBe(3);
    expect(getActivityHeatmapTier(8999)).toBe(3);
    expect(getActivityHeatmapTier(9000)).toBe(4);
  });
});

describe('light-mode CSS semantic tokens and theme regression guards', () => {
  test('index.css defines html.light semantic overrides, heatmap vars, shadow vars, and themed Tiptap rules', () => {
    const css = readWebSrc('index.css');
    const lightBlockMatch = css.match(/html\.light\s*\{([\s\S]*?)\n\}/);
    expect(lightBlockMatch).not.toBeNull();
    const lightBlock = lightBlockMatch![1]!;

    const requiredLightVars = [
      '--color-emerald-300',
      '--color-emerald-500',
      '--color-rose-300',
      '--color-rose-600',
      '--color-rose-950',
      '--color-red-300',
      '--color-sky-300',
      '--color-violet-300',
      '--color-teal-300',
      '--color-indigo-300',
      '--color-orange-300',
      '--theme-sheet-shadow',
      '--theme-cover-shadow',
      '--heatmap-1-bg',
      '--heatmap-2-bg',
      '--heatmap-3-bg',
      '--heatmap-4-bg',
    ];

    for (const varName of requiredLightVars) {
      expect(lightBlock).toContain(varName);
    }

    const tiptapHrMatch = css.match(/\.rich-editor-content \.tiptap hr\s*\{([^}]*)\}/);
    expect(tiptapHrMatch).not.toBeNull();
    expect(tiptapHrMatch![1]).toContain('var(--color-stone-');
    expect(tiptapHrMatch![1]).not.toContain('border-color: #292524;');

    const tiptapPlaceholderMatch = css.match(
      /\.rich-editor-content \.tiptap p\.is-editor-empty:first-child::before\s*\{([^}]*)\}/
    );
    expect(tiptapPlaceholderMatch).not.toBeNull();
    expect(tiptapPlaceholderMatch![1]).toContain('var(--color-stone-');
    expect(tiptapPlaceholderMatch![1]).not.toContain('color: #78716c;');

    expect(css).toContain('dialog > .shadow-2xl');
    expect(css).toContain('.ui-modal-panel.shadow-2xl');
    expect(css).toMatch(/:not\([^)]*\bdialog,\s*\.ui-modal-panel,/);
    expect(css).toMatch(
      /@media \(prefers-reduced-motion: no-preference\)\s*\{[\s\S]*::view-transition-old\(root\)/
    );
  });

  test('player sliders, trend chart, author placeholders, and scan modal avoid eliminated hardcoded colors', () => {
    const scrubber = readWebSrc('components/player/ThumbOnlyScrubber.tsx');
    expect(scrubber).not.toContain('bg-[#292524]');

    const speedPanel = readWebSrc('components/player/controls/SpeedControlPanel.tsx');
    expect(speedPanel).not.toContain('#f59e0b ${');
    expect(speedPanel).toContain('var(--color-amber-500');
    expect(speedPanel).toContain('var(--color-stone-800');

    const playerBar = readWebSrc('components/player/PlayerBar.tsx');
    expect(playerBar).not.toContain('to right, #d6d3d1');
    expect(playerBar).not.toContain('rgba(0,0,0,0.65)');
    expect(playerBar).toContain('var(--color-amber-500');
    expect(playerBar).toContain('var(--color-stone-800');
    expect(playerBar).toContain('theme-sheet-shadow');

    const trendChart = readWebSrc('components/stats/charts/TrendChart.tsx');
    expect(trendChart).not.toContain('rgb(245 158 11)');
    expect(trendChart).not.toContain('rgb(52 211 153)');
    expect(trendChart).toContain('var(--theme-accent');

    const authorsGrid = readWebSrc('components/library/AuthorsGridView.tsx');
    expect(authorsGrid).not.toContain('fill="#1c1917"');
    expect(authorsGrid).not.toContain('fill="#57534e"');
    expect(authorsGrid).toContain('var(--color-stone-900');
    expect(authorsGrid).toContain('var(--color-stone-600');

    const scanModal = readWebSrc('components/admin/ScanModeModal.tsx');
    expect(scanModal).not.toContain('slate-900');
    expect(scanModal).not.toContain('indigo-600');
  });

  test('index.css places -webkit-backdrop-filter before standard backdrop-filter so LightningCSS keeps standard backdrop-filter in production builds', () => {
    const css = readWebSrc('index.css');
    expect(css).not.toMatch(/(?<!-)backdrop-filter:[^;]+;\s*-webkit-backdrop-filter:/);
  });

  test('index.css defines Material 3 Expressive Filled Button defaults across all chrome styles and excludes non-CTA roles', () => {
    const css = readWebSrc('index.css');

    expect(css).toContain(
      ':is(button, a).bg-amber-500 {\n  --m3-btn-bg: var(--color-amber-500);\n}'
    );
    expect(css).toContain('background-color: var(--m3-btn-bg);');
    expect(css).toContain('background-image: none;');
    expect(css).toContain('box-shadow: none;');
    expect(css).toContain('[role="switch"]');
    expect(css).toContain('[data-no-m3-button]');
    expect(css).toContain('html:not([data-radius="sharp"])');
    expect(css).toContain('border-radius: 9999px;');
    expect(css).toContain('border-radius: 0.75rem;');
    expect(css).toContain('.m3-btn-morph');
    expect(css).toContain('color-mix(in oklab, var(--m3-btn-bg) 92%, currentColor)');
  });

  test('index.css does not override position on fixed/absolute glass surfaces like native-chrome-glass-backdrop', () => {
    const css = readWebSrc('index.css');
    const positionRelativeRules = css.matchAll(
      /([^{}]+)\{[^}]*\bposition\s*:\s*relative\b[^}]*\}/g
    );
    for (const match of positionRelativeRules) {
      const selector = match[1] ?? '';
      expect(selector).not.toContain('.native-chrome-glass-backdrop');
      expect(selector).not.toContain('.ambient-glass-bar');
      expect(selector).not.toContain('.ambient-glass-popover');
    }
  });

  test('ambient-glass-popover keeps a legible frosted opacity floor and PlayerBar popovers use topLayer', () => {
    const css = readWebSrc('index.css');
    expect(css).toContain('clamp(86%, calc(var(--header-glass-opacity, 18%) + 68%), 96%)');

    const playerBar = readWebSrc('components/player/PlayerBar.tsx');
    expect(playerBar.match(/topLayer:\s*true/g)?.length).toBe(4);
    expect(playerBar.match(/popover="manual"/g)?.length).toBe(3);

    const downloadChip = readWebSrc('components/player/controls/PlayerDownloadChip.tsx');
    expect(downloadChip).toContain('popover="manual"');
  });

  test('header glass controls keep live backdrop refraction, translucent fills, symmetric GPU compositing, and low-specificity panel borders', () => {
    const css = readWebSrc('index.css');
    const neutralStart = css.indexOf(
      '/* Apple Liquid Glass controls inside top header, sticky toolbars, and player controls.'
    );
    const neutralEnd = css.indexOf(
      '/* Matching Apple Liquid Glass specular rim for translucent accent-tinted header/player buttons.',
      neutralStart
    );
    const refractionStart = css.indexOf(
      '/* Live Liquid Glass backdrop refraction & symmetric GPU compositing for floating header/toolbar pills. */',
      neutralEnd
    );
    const refractionEnd = css.indexOf(
      '/* App-wide Material 3 Expressive Filled Button defaults for solid primary & semantic CTAs (all chrome styles) */',
      refractionStart
    );
    const pillStart = css.indexOf(
      '/* Pill/capsule silhouette for glass buttons when Pill shape is enabled */',
      refractionEnd
    );
    const pillEnd = css.indexOf(
      '/* Apple Liquid Glass popover (e.g. global search, library switcher, player menus) */',
      pillStart
    );
    expect(neutralStart).toBeGreaterThan(-1);
    expect(neutralEnd).toBeGreaterThan(neutralStart);
    expect(refractionStart).toBeGreaterThan(neutralEnd);
    expect(refractionEnd).toBeGreaterThan(refractionStart);
    expect(pillStart).toBeGreaterThan(refractionEnd);
    expect(pillEnd).toBeGreaterThan(pillStart);

    const neutralSection = css.slice(neutralStart, neutralEnd);
    const accentSection = css.slice(neutralEnd, refractionStart);
    const refractionSection = css.slice(refractionStart, refractionEnd);
    const pillSection = css.slice(pillStart, pillEnd);

    // Must match resting bg-* classes only (not hover:bg-* via [class*="bg-..."])
    for (const section of [neutralSection, accentSection, refractionSection, pillSection]) {
      expect(section).not.toMatch(/\[class\*="bg-/);
    }

    // Descendants inside neutral or accent glass div wrappers (e.g. CardSizeStepper, ViewModeToggle,
    // LibraryFilterPopover, BrowseViewMenu) must not get duplicate glass styling
    for (const section of [neutralSection, accentSection, refractionSection]) {
      expect(section).toContain(
        '[data-ambient-chrome="true"]\n      div[class*="rounded-"]:where('
      );
      expect(section).toContain('[class^="bg-amber-"],');
    }
    expect(neutralSection).toContain('isolation: isolate;');
    expect(accentSection).toContain('isolation: isolate;');

    // Neutral controls keep translucent --header-glass-opacity fills (rest and +14% hover/focus)
    expect(neutralSection).toContain('var(--header-glass-opacity, 18%)');
    expect(neutralSection).toContain('calc(var(--header-glass-opacity, 18%) + 14%)');
    expect(neutralSection).not.toContain('clamp(76%,');
    expect(neutralSection).not.toContain('clamp(84%,');
    expect(neutralSection).not.toContain('backdrop-filter: none;');

    // Accent controls let their translucent Tailwind accent fill shine through without opaque clamps
    expect(accentSection).not.toContain('clamp(78%,');
    expect(accentSection).not.toContain('clamp(84%,');
    expect(accentSection).not.toContain('background-color:');
    expect(accentSection).not.toContain('backdrop-filter: none;');

    // Floating header/toolbar controls restore live refraction + symmetric GPU compositing while
    // excluding nested controls inside player glass bars (which already establish a Backdrop Root)
    expect(refractionSection).toContain(':not(.ambient-glass-bar *)');
    expect(refractionSection).toContain('[data-mobile-mini-player-surface="true"] *');
    expect(refractionSection).toContain(
      '-webkit-backdrop-filter: blur(var(--header-glass-blur, 16px))'
    );
    expect(refractionSection).toContain('backdrop-filter: blur(var(--header-glass-blur, 16px))');
    expect(refractionSection).toContain('saturate(var(--header-glass-saturation, 180%))');
    expect(refractionSection).toContain(
      'brightness(calc(var(--header-glass-brightness, 1.1) * var(--header-glass-brightness-scale, 1)))'
    );
    expect(refractionSection).toContain('contrast(var(--header-glass-contrast, 100%))');
    expect(refractionSection).toContain('transform: translateZ(0);');
    expect(refractionSection).toContain('-webkit-backface-visibility: hidden;');
    expect(refractionSection).toContain('backface-visibility: hidden;');

    // data-border-panels rules must use a single selector-list :not(...) so they cannot out-specify
    // Liquid Glass header button borders
    const panelsStart = css.indexOf(
      '/* Panels & dividers borders (excludes cards, inputs, modals, popovers, headers, sidebar chrome) */'
    );
    const panelsEnd = css.indexOf(
      '/* Cards borders (inset rim is driven by --theme-card-rim in theme-style.ts) */',
      panelsStart
    );
    expect(panelsStart).toBeGreaterThan(-1);
    expect(panelsEnd).toBeGreaterThan(panelsStart);
    const panelsSection = css.slice(panelsStart, panelsEnd);
    expect(panelsSection.match(/:not\(\s*\.theme-card-elevation,/g)?.length).toBe(4);
    expect(panelsSection).not.toContain('):not(input)');

    // CoverLightbox buttons sit inside a backdrop-blur-md dialog and should not nest backdrop-blur
    const coverLightbox = readWebSrc('components/ui/CoverLightbox.tsx');
    expect(coverLightbox.match(/backdrop-blur/g)?.length).toBe(1);
  });

  test('docked mini-player and bottom nav bars use vertical top sheen (never diagonal) so stacked glass surfaces stay seamless', () => {
    const css = readWebSrc('index.css');
    const dockedStart = css.indexOf('/* Apple Liquid Glass docked bottom navigation bar */');
    const dockedEnd = css.indexOf(
      '/* Apple iOS 26 Floating Liquid Glass Mobile Bottom Navigation & Mini-Player (opt-in PoC) */',
      dockedStart
    );
    expect(dockedStart).toBeGreaterThan(-1);
    expect(dockedEnd).toBeGreaterThan(dockedStart);
    const dockedSection = css.slice(dockedStart, dockedEnd);
    expect(dockedSection.match(/linear-gradient\(\s*180deg,/g)?.length).toBe(2);
    expect(dockedSection).not.toMatch(/linear-gradient\(\s*135deg/);
  });

  test('theme-card-elevation sets position: relative so its ::after rim shadow cannot escape to <main>', () => {
    const css = readWebSrc('index.css');
    const cardElevationMatch = css.match(/\.theme-card-elevation\s*\{([^}]*)\}/);
    expect(cardElevationMatch).not.toBeNull();
    expect(cardElevationMatch![1]).toContain('position: relative;');
  });

  test('disjoint per-component data-border-* rules control headers, sidebar, panels, cards, inputs, modals, and popovers while keeping subtle sidebar section dividers visible', () => {
    const css = readWebSrc('index.css');
    for (const key of ['cards', 'inputs', 'modals', 'popovers', 'headers', 'sidebar']) {
      expect(css).toContain(`html[data-border-${key}="none"]`);
      expect(css).toContain(`html[data-border-${key}="subtle"]`);
    }
    expect(css).toContain('html[data-border-panels="subtle"]');
    expect(css).toContain('html[data-borders="minimal"][data-border-panels="none"]');
    expect(css).toContain('html:not([data-borders="minimal"])[data-border-panels="none"]');
    expect(css).toContain('html[data-border-headers="none"] header[data-ambient-chrome="true"]');
    expect(css).toContain('html[data-border-headers="none"] [data-sticky-page-header="true"]');
    expect(css).toContain(
      'html[data-border-sidebar="none"] [data-desktop-sidebar-sticky="true"]::after'
    );
    expect(css).toContain('html[data-border-sidebar="none"] [data-mobile-bottom-nav="true"]');
    expect(css).toMatch(
      /\[data-nav-menu-border="off"\]\s*\):not\(\[data-border-sidebar="none"\]\)\s*header\[data-ambient-chrome="true"\]::after/
    );
    expect(css).toMatch(
      /\[data-nav-menu-border="off"\]\s*\):not\(\[data-border-sidebar="none"\]\)\s*header\[data-ambient-chrome="true"\]\[data-sidebar-collapsed="true"\]::after/
    );
    expect(css).not.toMatch(/html\[data-borders="subtle"\]\s*\[data-desktop-sidebar="true"\]/);
    expect(css).toContain('html[data-borders="minimal"][data-border-panels="none"]');
    expect(css).toContain('.border-dashed');
  });

  test('data-shadows="none" preserves --theme-modal-shadow on modal panels', () => {
    const css = readWebSrc('index.css');
    const noneIdx = css.indexOf('html[data-shadows="none"]\n  :is(.shadow-xs');
    const modalIdx = css.indexOf(
      'html[data-shadows="none"]\n  :is(\n    .theme-modal-shadow,\n    dialog > .shadow-2xl,'
    );
    expect(noneIdx).toBeGreaterThan(-1);
    expect(modalIdx).toBeGreaterThan(noneIdx);
    const modalSlice = css.slice(modalIdx, modalIdx + 220);
    expect(modalSlice).toContain('[role="dialog"] > .shadow-2xl');
    expect(modalSlice).toContain('.ui-modal-panel.shadow-2xl');
    expect(modalSlice).toContain('box-shadow: var(--theme-modal-shadow);');
  });

  test('classic translucent headers defer backdrop-filter until scrolled, avoid blur(24px) & sidebar blur, and scope mixed-chrome rules', () => {
    const css = readWebSrc('index.css');
    const sectionStart = css.indexOf(
      '/* Classic chrome mode restoration for top header & page headers */'
    );
    const sectionEnd = css.indexOf(
      '/* ── Global & per-theme surface/elevation style overrides ─────────────────── */',
      sectionStart
    );
    expect(sectionStart).toBeGreaterThan(-1);
    expect(sectionEnd).toBeGreaterThan(sectionStart);

    const section = css.slice(sectionStart, sectionEnd);

    // No 24px blur remains in classic translucent header/sidebar rules
    expect(section).not.toContain('blur(24px)');

    // Base rest rules disable backdrop-filter and scrolled rules enable blur(12px)
    expect(section).toMatch(
      /html\[data-chrome-style="classic"\] header\[data-ambient-chrome="true"\]\s*\{[^}]*-webkit-backdrop-filter:\s*none;\s*backdrop-filter:\s*none;/
    );
    expect(section).toMatch(
      /html\[data-chrome-style="classic"\]:not\(\[data-top-header-backdrop\]\)\[data-page-scrolled="true"\]\s+header\[data-ambient-chrome="true"\]\s*\{[^}]*-webkit-backdrop-filter:\s*blur\(12px\);\s*backdrop-filter:\s*blur\(12px\);/
    );
    expect(section).toMatch(
      /html\[data-chrome-style="classic"\] \[data-sticky-page-header="true"\]\s*\{[^}]*-webkit-backdrop-filter:\s*none;\s*backdrop-filter:\s*none;/
    );
    expect(section).toMatch(
      /html\[data-chrome-style="classic"\]:not\(\[data-sticky-header-backdrop\]\)\[data-page-scrolled="true"\]\s+\[data-sticky-page-header="true"\]\s*\{[^}]*-webkit-backdrop-filter:\s*blur\(12px\);\s*backdrop-filter:\s*blur\(12px\);/
    );
    expect(section).toMatch(
      /html\[data-top-header-backdrop="translucent"\] header\[data-ambient-chrome="true"\]\s*\{[^}]*-webkit-backdrop-filter:\s*none;\s*backdrop-filter:\s*none;/
    );
    expect(section).toMatch(
      /html\[data-top-header-backdrop="translucent"\]\[data-page-scrolled="true"\]\s+header\[data-ambient-chrome="true"\]\s*\{[^}]*-webkit-backdrop-filter:\s*blur\(12px\);\s*backdrop-filter:\s*blur\(12px\);/
    );
    expect(section).toMatch(
      /html\[data-sticky-header-backdrop="translucent"\] \[data-sticky-page-header="true"\]\s*\{[^}]*-webkit-backdrop-filter:\s*none;\s*backdrop-filter:\s*none;/
    );
    expect(section).toMatch(
      /html\[data-sticky-header-backdrop="translucent"\]\[data-page-scrolled="true"\]\s+\[data-sticky-page-header="true"\]\s*\{[^}]*-webkit-backdrop-filter:\s*blur\(12px\);\s*backdrop-filter:\s*blur\(12px\);/
    );
    expect(section).toMatch(
      /html\[data-top-header-backdrop="translucent"\]\[data-sticky-header-backdrop="translucent"\]\s+\[data-sticky-page-header="true"\]::before\s*\{[^}]*-webkit-backdrop-filter:\s*none;\s*backdrop-filter:\s*none;/
    );
    expect(section).toMatch(
      /html\[data-top-header-backdrop="translucent"\]\[data-sticky-header-backdrop="translucent"\]\[data-page-scrolled="true"\]\s+\[data-sticky-page-header="true"\]::before\s*\{[^}]*-webkit-backdrop-filter:\s*blur\(12px\);\s*backdrop-filter:\s*blur\(12px\);/
    );

    // Desktop sidebar translucent rules omit backdrop-filter entirely
    expect(section).toMatch(
      /\[data-desktop-sidebar="true"\]\s*\{[^}]*-webkit-backdrop-filter:\s*none;\s*backdrop-filter:\s*none;/
    );
    expect(section).toMatch(
      /html\[data-top-header-backdrop="translucent"\]\[data-sticky-header-backdrop="translucent"\]:has\(\s*\[data-sticky-page-header="true"\]\s*\)\s+\[data-desktop-sidebar-sticky="true"\]::before\s*\{[^}]*-webkit-backdrop-filter:\s*none;\s*backdrop-filter:\s*none;/
    );
    expect(section).toMatch(
      /html\[data-top-header-backdrop="hidden"\]\[data-bottom-chrome="classic"\]\s+\[data-desktop-sidebar-sticky="true"\]::before\s*\{[^}]*-webkit-backdrop-filter:\s*none;\s*backdrop-filter:\s*none;/
    );

    // Non-hidden classic page headers reset will-change
    expect(section).toMatch(
      /html\[data-sticky-header-backdrop\]:not\(\[data-sticky-header-backdrop="hidden"\]\)[\s\S]*?opacity:\s*1;\s*will-change:\s*auto;/
    );

    // Mixed-chrome page header fade and pointer-events pass-through rules exclude classic headers
    const fadeStart = section.indexOf(
      '/* Smoothly fade page header titles & non-interactive metadata as you scroll over content */'
    );
    expect(fadeStart).toBeGreaterThan(-1);
    const fadeSection = section.slice(fadeStart);
    expect(
      fadeSection.match(
        /html:not\(\[data-chrome-style="classic"\]\):not\(\[data-header-chrome\]\)/g
      )?.length
    ).toBe(4);
    expect(fadeSection).not.toMatch(
      /html:not\(\[data-chrome-style="classic"\]\)(?!:not\(\[data-header-chrome\]\))/
    );
  });
});
