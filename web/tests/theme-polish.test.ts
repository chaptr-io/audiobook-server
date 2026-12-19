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

  test('interactive header glass controls isolate and promote GPU layers without trapping fixed descendants on div wrappers', () => {
    const css = readWebSrc('index.css');
    const neutralStart = css.indexOf(
      '/* Apple Liquid Glass controls inside top header, sticky toolbars, and player controls */'
    );
    const neutralEnd = css.indexOf(
      '/* Matching Apple Liquid Glass refraction & specular rim for translucent accent-tinted header/player buttons */',
      neutralStart
    );
    const accentEnd = css.indexOf(
      '/* App-wide Material 3 Expressive Filled Button defaults for solid primary & semantic CTAs (all chrome styles) */',
      neutralEnd
    );
    expect(neutralStart).toBeGreaterThan(-1);
    expect(neutralEnd).toBeGreaterThan(neutralStart);
    expect(accentEnd).toBeGreaterThan(neutralEnd);

    const neutralSection = css.slice(neutralStart, neutralEnd);
    const accentSection = css.slice(neutralEnd, accentEnd);

    expect(neutralSection).toContain('isolation: isolate;');
    expect(neutralSection).toContain(':is(button, a, input, textarea, select):where(');
    expect(neutralSection).toContain('transform: translateZ(0);');
    expect(neutralSection).toContain('backface-visibility: hidden;');

    expect(accentSection).toContain('isolation: isolate;');
    expect(accentSection).toContain('transform: translateZ(0);');
    expect(accentSection).toContain('backface-visibility: hidden;');
  });
});
