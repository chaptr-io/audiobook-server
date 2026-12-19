import { useEffect, useState } from 'react';
import { usePageAmbientState } from '../../context/PageAmbientContext';
import {
  type CoverAmbientPalette,
  extractCoverPaletteFromUrl,
  getCachedCoverPalette,
  toRgbaCss,
} from '../../lib/cover-palette';
import { setPageAmbientStatusBarPalette } from '../../lib/status-bar-color';

export interface PageAmbientBackdropViewProps {
  coverSrc: string | null;
  precomputedPalette?: CoverAmbientPalette | null;
  enabled: boolean;
  intensity?: number;
  size?: number;
  position?: number;
}

function clampAlpha(value: number): number {
  return Math.max(0, Math.min(0.95, value));
}

/**
 * Pure presentation component for the top-of-page ambient cover-color gradient.
 * Sits at the top of the root shell (bleeding behind AppHeader & PageHeader) and
 * fades smoothly into the page background as you scroll.
 */
export function PageAmbientBackdropView({
  coverSrc,
  precomputedPalette = null,
  enabled,
  intensity = 100,
  size = 100,
  position = 0,
}: PageAmbientBackdropViewProps) {
  const [asyncResult, setAsyncResult] = useState<{
    src: string;
    palette: CoverAmbientPalette;
  } | null>(null);

  const syncPalette =
    enabled && coverSrc ? (precomputedPalette ?? getCachedCoverPalette(coverSrc)) : null;
  const asyncPalette =
    enabled && coverSrc && !syncPalette && asyncResult?.src === coverSrc
      ? asyncResult.palette
      : null;
  const palette = syncPalette ?? asyncPalette;

  useEffect(() => {
    if (!enabled || !coverSrc || syncPalette) {
      return;
    }

    let active = true;
    void extractCoverPaletteFromUrl(coverSrc).then((extracted) => {
      if (active) {
        setAsyncResult({ src: coverSrc, palette: extracted });
      }
    });

    return () => {
      active = false;
    };
  }, [coverSrc, enabled, syncPalette]);

  const intensityScale = Math.max(0, Math.min(2, intensity / 100));
  const sizeScale = Math.max(0.5, Math.min(1.8, size / 100));
  const verticalOffsetPx = Math.round((Math.max(-100, Math.min(100, position)) / 100) * 160);
  const backdropBaseHeightPx = Math.round(440 * sizeScale + Math.max(0, verticalOffsetPx));
  const hasWashTransform = verticalOffsetPx !== 0 || sizeScale !== 1;
  const isVisible = Boolean(enabled && coverSrc && palette && intensityScale > 0);
  const washOpacity = isVisible ? 'var(--page-ambient-opacity, 1)' : 0;

  useEffect(() => {
    if (!isVisible || !palette) {
      setPageAmbientStatusBarPalette(null);
      return;
    }

    let wasAboveFold: boolean | null = null;
    let rafId: number | null = null;
    const syncForScroll = () => {
      const scrollY = typeof window !== 'undefined' ? window.scrollY : 0;
      const isAboveFold = scrollY < 120;
      if (isAboveFold === wasAboveFold) return;
      wasAboveFold = isAboveFold;
      if (isAboveFold) {
        setPageAmbientStatusBarPalette(palette, intensityScale);
      } else {
        setPageAmbientStatusBarPalette(null);
      }
    };
    const onScroll = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(() => {
        rafId = null;
        syncForScroll();
      });
    };

    syncForScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', onScroll);
      if (rafId !== null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      setPageAmbientStatusBarPalette(null);
    };
  }, [intensityScale, isVisible, palette]);

  return (
    <>
      {enabled && (
        <div
          aria-hidden="true"
          data-testid="page-ambient-backdrop"
          data-active={isVisible ? 'true' : 'false'}
          className="pointer-events-none absolute inset-x-0 top-0 -z-10 overflow-hidden select-none"
          style={{
            height: `calc(${backdropBaseHeightPx}px + var(--app-header-height, 65px))`,
          }}
        >
          <div
            data-testid="page-ambient-washes"
            className="absolute inset-0"
            style={{
              opacity: washOpacity,
              ...(hasWashTransform
                ? {
                    transform: `translateY(${verticalOffsetPx}px) scaleY(${sizeScale})`,
                    transformOrigin: 'top center',
                  }
                : {}),
            }}
          >
            {/* Primary wash — broad upper-left / top-center color field */}
            <div
              data-testid="page-ambient-wash-primary"
              className="absolute -left-[16%] -top-[34%] h-[480px] w-[92%] rounded-full"
              style={{
                background: palette
                  ? `radial-gradient(ellipse closest-side at center, ${toRgbaCss(palette.primary, clampAlpha(0.56 * intensityScale))} 0%, ${toRgbaCss(palette.primary, clampAlpha(0.24 * intensityScale))} 62%, transparent 100%)`
                  : 'transparent',
              }}
            />

            {/* Secondary wash — upper-right complementary bloom */}
            <div
              data-testid="page-ambient-wash-secondary"
              className="absolute -right-[16%] -top-[30%] h-[460px] w-[84%] rounded-full"
              style={{
                background: palette
                  ? `radial-gradient(ellipse closest-side at center, ${toRgbaCss(palette.secondary, clampAlpha(0.46 * intensityScale))} 0%, ${toRgbaCss(palette.secondary, clampAlpha(0.18 * intensityScale))} 64%, transparent 100%)`
                  : 'transparent',
              }}
            />

            {/* Accent wash — softer center-top highlight for depth */}
            <div
              data-testid="page-ambient-wash-accent"
              className="absolute left-[10%] -top-[22%] h-[420px] w-[80%] rounded-full"
              style={{
                background: palette
                  ? `radial-gradient(ellipse closest-side at center, ${toRgbaCss(palette.accent, clampAlpha(0.34 * intensityScale))} 0%, ${toRgbaCss(palette.accent, clampAlpha(0.12 * intensityScale))} 65%, transparent 100%)`
                  : 'transparent',
              }}
            />
          </div>

          {/* Bottom fade into the page background instead of CSS mask-image to avoid
              Chromium/WebView masked RenderSurface tile tearing under backdrop-filter chrome */}
          <div
            data-testid="page-ambient-fade"
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'linear-gradient(to bottom, rgb(var(--theme-bg-rgb, 12 10 9) / 0) 0%, rgb(var(--theme-bg-rgb, 12 10 9) / 0) 38%, rgb(var(--theme-bg-rgb, 12 10 9) / 0.52) 70%, rgb(var(--theme-bg-rgb, 12 10 9) / 1) 100%)',
            }}
          />
        </div>
      )}
    </>
  );
}

/**
 * Connected top-of-page ambient backdrop driven by PageAmbientContext.
 */
export function PageAmbientBackdrop() {
  const { coverSrc, coverPalette, enabled, intensity, size, position } = usePageAmbientState();
  return (
    <PageAmbientBackdropView
      coverSrc={coverSrc}
      precomputedPalette={coverPalette}
      enabled={enabled}
      intensity={intensity}
      size={size}
      position={position}
    />
  );
}
