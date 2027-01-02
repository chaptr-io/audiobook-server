import type { ReaderSettingsValue } from '../../lib/reader-settings';

export function getReaderThemePalette(themeMode: ReaderSettingsValue['themeMode']): {
  bg: string;
  fg: string;
  link: string;
} {
  if (themeMode === 'sepia') {
    return { bg: '#f4ecd8', fg: '#3b2f22', link: '#9a5b13' };
  }
  if (themeMode === 'light') {
    return { bg: '#fafaf9', fg: '#1c1917', link: '#b45309' };
  }
  if (themeMode === 'dark') {
    return { bg: '#0c0a09', fg: '#e7e5e4', link: '#fbbf24' };
  }
  const rootStyle =
    typeof document !== 'undefined' ? getComputedStyle(document.documentElement) : null;
  const appBg = rootStyle?.getPropertyValue('--theme-bg').trim() || '#0c0a09';
  const appFg = rootStyle?.getPropertyValue('--theme-fg').trim() || '#f5f5f4';
  const appAccent = rootStyle?.getPropertyValue('--theme-accent').trim() || '#fbbf24';
  return { bg: appBg, fg: appFg, link: appAccent };
}

export function buildReaderCss(settings: ReaderSettingsValue): string {
  const palette = getReaderThemePalette(settings.themeMode);

  const fontStack =
    settings.fontFamily === 'sans'
      ? 'system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif'
      : settings.fontFamily === 'mono'
        ? 'ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace'
        : settings.fontFamily === 'serif'
          ? 'Georgia, "Iowan Old Style", "Palatino Linotype", Palatino, serif'
          : 'inherit';

  const padX =
    settings.marginSize === 'narrow' ? '4%' : settings.marginSize === 'wide' ? '14%' : '8%';

  return `
    html, body {
      background: ${palette.bg} !important;
      color: ${palette.fg} !important;
      ${settings.fontFamily !== 'publisher' ? `font-family: ${fontStack} !important;` : ''}
      font-size: ${settings.fontSize}% !important;
      line-height: ${settings.lineHeight} !important;
      touch-action: manipulation;
    }
    body {
      padding-left: ${padX} !important;
      padding-right: ${padX} !important;
    }
    a, a:link, a:visited {
      color: ${palette.link} !important;
    }
    img, svg {
      max-width: 100% !important;
      height: auto !important;
    }
    ::highlight(audiobook-read-along) {
      background-color: color-mix(in srgb, ${palette.link} 28%, transparent);
      color: inherit;
    }
  `;
}
