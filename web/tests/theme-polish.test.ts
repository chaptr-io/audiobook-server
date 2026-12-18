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
    expect(playerBar).toContain('var(--color-stone-300');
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

  test('index.css defines Prominent Tinted Glass CTA tokens for dark and light modes and excludes non-CTA roles', () => {
    const css = readWebSrc('index.css');
    const lightBlockMatch = css.match(/html\.light\s*\{([\s\S]*?)\n\}/);
    expect(lightBlockMatch).not.toBeNull();
    const lightBlock = lightBlockMatch![1]!;

    for (const token of [
      '--glass-cta-fill-alpha',
      '--glass-cta-hover-alpha',
      '--glass-cta-rim-top-alpha',
      '--glass-cta-glow-alpha',
    ]) {
      expect(css).toContain(token);
      expect(lightBlock).toContain(token);
    }

    expect(css).toContain(
      'html:not([data-chrome-style="classic"]):not([data-header-chrome]) :is(button, a).bg-amber-500'
    );
    expect(css).toContain('[role="switch"]');
    expect(css).toContain('html[data-shadows="none"]:not([data-chrome-style="classic"])');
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
});
