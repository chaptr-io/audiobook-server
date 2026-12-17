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
 * Sits at the top of the root shell (bleeding behind AppHeader & StickyToolbar) and
 * fades smoothly into the page background as you scroll.
 */
export function PageAmbientBackdropView({
  coverSrc,
  enabled,
  intensity = 100,
  size = 100,
  position = 0,
}: PageAmbientBackdropViewProps) {
  const [palette, setPalette] = useState<CoverAmbientPalette | null>(() =>
    enabled ? getCachedCoverPalette(coverSrc) : null
  );

  useEffect(() => {
    if (!enabled || !coverSrc) {
      setPalette(null);
      return;
    }

    const cached = getCachedCoverPalette(coverSrc);
    if (cached) {
      setPalette(cached);
      return;
    }

    let active = true;
    void extractCoverPaletteFromUrl(coverSrc).then((extracted) => {
      if (active) {
        setPalette(extracted);
      }
    });

    return () => {
      active = false;
    };
  }, [coverSrc, enabled]);

  const intensityScale = Math.max(0, Math.min(2, intensity / 100));
  const sizeScale = Math.max(0.5, Math.min(1.8, size / 100));
  const verticalOffsetPx = Math.round((Math.max(-100, Math.min(100, position)) / 100) * 160);
  const backdropBaseHeightPx = Math.round(440 * sizeScale + Math.max(0, verticalOffsetPx));
  const isVisible = Boolean(enabled && coverSrc && palette && intensityScale > 0);
  const washOpacity = isVisible ? 'var(--page-ambient-opacity, 1)' : 0;

  useEffect(() => {
    if (!isVisible || !palette) {
      setPageAmbientStatusBarPalette(null);
      return;
    }

    const syncForScroll = () => {
      const scrollY = typeof window !== 'undefined' ? window.scrollY : 0;
      if (scrollY < 120) {
        setPageAmbientStatusBarPalette(palette, intensityScale);
      } else {
        setPageAmbientStatusBarPalette(null);
      }
    };

    syncForScroll();
    window.addEventListener('scroll', syncForScroll, { passive: true });
    return () => {
      window.removeEventListener('scroll', syncForScroll);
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
            maskImage:
              'linear-gradient(to bottom, black 0%, black 38%, rgba(0, 0, 0, 0.48) 70%, transparent 100%)',
            WebkitMaskImage:
              'linear-gradient(to bottom, black 0%, black 38%, rgba(0, 0, 0, 0.48) 70%, transparent 100%)',
          }}
        >
          <div
            data-testid="page-ambient-washes"
            className="absolute inset-0"
            style={{
              transform: `translateY(${verticalOffsetPx}px) scaleY(${sizeScale})`,
              transformOrigin: 'top center',
            }}
          >
            {/* Primary wash — broad upper-left / top-center color field */}
            <div
              data-testid="page-ambient-wash-primary"
              className="absolute -left-[16%] -top-[34%] h-[480px] w-[92%] rounded-full transition-[background,opacity] duration-500 motion-reduce:transition-none"
              style={{
                opacity: washOpacity,
                background: palette
                  ? `radial-gradient(ellipse at center, ${toRgbaCss(palette.primary, clampAlpha(0.56 * intensityScale))} 0%, ${toRgbaCss(palette.primary, clampAlpha(0.24 * intensityScale))} 44%, transparent 74%)`
                  : 'transparent',
              }}
            />

            {/* Secondary wash — upper-right complementary bloom */}
            <div
              data-testid="page-ambient-wash-secondary"
              className="absolute -right-[16%] -top-[30%] h-[460px] w-[84%] rounded-full transition-[background,opacity] duration-500 motion-reduce:transition-none"
              style={{
                opacity: washOpacity,
                background: palette
                  ? `radial-gradient(ellipse at center, ${toRgbaCss(palette.secondary, clampAlpha(0.46 * intensityScale))} 0%, ${toRgbaCss(palette.secondary, clampAlpha(0.18 * intensityScale))} 45%, transparent 74%)`
                  : 'transparent',
              }}
            />

            {/* Accent wash — softer center-top highlight for depth */}
            <div
              data-testid="page-ambient-wash-accent"
              className="absolute left-1/2 -top-[22%] h-[420px] w-[80%] -translate-x-1/2 rounded-full transition-[background,opacity] duration-500 motion-reduce:transition-none"
              style={{
                opacity: washOpacity,
                background: palette
                  ? `radial-gradient(ellipse at center, ${toRgbaCss(palette.accent, clampAlpha(0.34 * intensityScale))} 0%, ${toRgbaCss(palette.accent, clampAlpha(0.12 * intensityScale))} 46%, transparent 74%)`
                  : 'transparent',
              }}
            />
          </div>
        </div>
      )}

      {/* Tight borderless vertical fade behind the floating top header as you scroll */}
      <div
        aria-hidden="true"
        data-testid="page-header-scroll-scrim"
        className="page-header-scroll-scrim pointer-events-none fixed inset-x-0 top-0 z-[24] select-none"
        style={{
          height: 'calc(var(--app-sticky-top, 65px) + 20px)',
          opacity: 'var(--page-scrim-scroll-progress, 0)',
          background:
            'linear-gradient(to bottom, color-mix(in oklab, var(--theme-bg) 92%, transparent) 0%, color-mix(in oklab, var(--theme-bg) 62%, transparent) 42%, color-mix(in oklab, var(--theme-bg) 18%, transparent) 74%, transparent 100%)',
        }}
      />
    </>
  );
}

/**
 * Connected top-of-page ambient backdrop driven by PageAmbientContext.
 */
export function PageAmbientBackdrop() {
  const { coverSrc, enabled, intensity, size, position } = usePageAmbientState();
  return (
    <PageAmbientBackdropView
      coverSrc={coverSrc}
      enabled={enabled}
      intensity={intensity}
      size={size}
      position={position}
    />
  );
}
