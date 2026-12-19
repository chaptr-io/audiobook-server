import { describe, expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { getActivityHeatmapTier } from '../src/components/stats/ActivityHeatmap';

const WEB_SRC_DIR = join(import.meta.dir, '..', 'src');

function readWebSrc(relPath: string): string {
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
    expect(css).toContain(':not(dialog):not(.ui-modal-panel)');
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

  test('header glass controls avoid hover:bg-* substring matches, nested backdrop-filters, and Chromium partial-damage bleed on accent pills', () => {
    const css = readWebSrc('index.css');
    const neutralStart = css.indexOf(
      '/* Apple Liquid Glass controls inside top header, sticky toolbars, and player controls.'
    );
    const neutralEnd = css.indexOf(
      '/* Matching Apple Liquid Glass specular rim & frosted tinted surface for translucent accent-tinted header/player buttons.',
      neutralStart
    );
    const accentEnd = css.indexOf(
      '/* App-wide Material 3 Expressive Filled Button defaults for solid primary & semantic CTAs (all chrome styles) */',
      neutralEnd
    );
    const pillStart = css.indexOf(
      '/* Pill/capsule silhouette for glass buttons when Pill shape is enabled */',
      accentEnd
    );
    const pillEnd = css.indexOf(
      '/* Apple Liquid Glass homepage hero card when Page top glow is active */',
      pillStart
    );
    expect(neutralStart).toBeGreaterThan(-1);
    expect(neutralEnd).toBeGreaterThan(neutralStart);
    expect(accentEnd).toBeGreaterThan(neutralEnd);
    expect(pillStart).toBeGreaterThan(accentEnd);
    expect(pillEnd).toBeGreaterThan(pillStart);

    const neutralSection = css.slice(neutralStart, neutralEnd);
    const accentSection = css.slice(neutralEnd, accentEnd);
    const pillSection = css.slice(pillStart, pillEnd);

    // Must match resting bg-* classes only (not hover:bg-* via [class*="bg-..."])
    for (const section of [neutralSection, accentSection, pillSection]) {
      expect(section).not.toMatch(/\[class\*="bg-/);
    }

    // Neutral and accent header/toolbar pills both omit backdrop-filter blur to prevent Chromium
    // partial-damage retained-framebuffer bleed when hovering adjacent pills (e.g. Manage -> View)
    expect(neutralSection).toContain('isolation: isolate;');
    expect(neutralSection).toContain('-webkit-backdrop-filter: none;\n  backdrop-filter: none;');
    expect(neutralSection).not.toContain('backdrop-filter: blur(');
    // Descendants inside glass div wrappers (e.g. CardSizeStepper, ViewModeToggle) must not get duplicate glass styling
    expect(neutralSection).toContain(
      '[data-ambient-chrome="true"]\n      div[class*="rounded-"]:where('
    );

    // Translucent accent header/toolbar pills omit backdrop-filter blur and use frosted color-mix fill
    expect(accentSection).toContain('--glass-accent-tint');
    expect(accentSection).toContain('-webkit-backdrop-filter: none;');
    expect(accentSection).toContain('backdrop-filter: none;');
    expect(accentSection).not.toContain('backdrop-filter: blur(');

    // CoverLightbox buttons sit inside a backdrop-blur-md dialog and should not nest backdrop-blur
    const coverLightbox = readWebSrc('components/ui/CoverLightbox.tsx');
    expect(coverLightbox.match(/backdrop-blur/g)?.length).toBe(1);
  });

  test('theme-card-elevation sets position: relative so its ::after rim shadow cannot escape to <main>', () => {
    const css = readWebSrc('index.css');
    const cardElevationMatch = css.match(/\.theme-card-elevation\s*\{([^}]*)\}/);
    expect(cardElevationMatch).not.toBeNull();
    expect(cardElevationMatch![1]).toContain('position: relative;');
  });

  test('data-borders="none", "minimal", and "subtle" hide the desktop sidebar right divider, solid-chrome header continuation, and header bottom borders while keeping subtle sidebar section dividers visible', () => {
    const css = readWebSrc('index.css');
    for (const mode of ['none', 'minimal', 'subtle']) {
      expect(css).toContain(`html[data-borders="${mode}"] header[data-ambient-chrome="true"]`);
      expect(css).toContain(`html[data-borders="${mode}"] [data-sticky-page-header="true"]`);
      expect(css).toContain(
        `html[data-borders="${mode}"] [data-desktop-sidebar-sticky="true"]::after`
      );
    }
    expect(css).toMatch(
      /\[data-nav-menu-border="off"\]\s*\):not\(\[data-borders="none"\]\):not\(\[data-borders="minimal"\]\):not\(\[data-borders="subtle"\]\)\s*header\[data-ambient-chrome="true"\]::after/
    );
    expect(css).toMatch(
      /\[data-nav-menu-border="off"\]\s*\):not\(\[data-borders="none"\]\):not\(\[data-borders="minimal"\]\):not\(\[data-borders="subtle"\]\)\s*header\[data-ambient-chrome="true"\]\[data-sidebar-collapsed="true"\]::after/
    );
    expect(css).not.toMatch(/html\[data-borders="subtle"\]\s*\[data-desktop-sidebar="true"\]/);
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
      '/* Classic chrome mode restoration for top header & sticky page headers */'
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

    // Non-hidden classic sticky headers reset will-change
    expect(section).toMatch(
      /html\[data-sticky-header-backdrop\]:not\(\[data-sticky-header-backdrop="hidden"\]\)[\s\S]*?opacity:\s*1;\s*will-change:\s*auto;/
    );

    // Mixed-chrome sticky header fade and pointer-events pass-through rules exclude classic headers
    const fadeStart = section.indexOf(
      '/* Smoothly fade sticky page header titles & non-interactive metadata as you scroll over content */'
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
