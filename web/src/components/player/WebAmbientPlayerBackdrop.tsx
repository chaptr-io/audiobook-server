import { type CoverAmbientPalette, toRgbaCss } from '../../lib/cover-palette';

export interface WebAmbientPlayerBackdropProps {
  palette: CoverAmbientPalette | null;
  isPlaying: boolean;
}

/**
 * Animated multi-orb cover-palette backdrop for the Mobile Now Playing sheet,
 * mirroring the Android AmbientPlayerBackdrop aura.
 */
export function WebAmbientPlayerBackdrop({ palette, isPlaying }: WebAmbientPlayerBackdropProps) {
  const playState = isPlaying ? 'running' : 'paused';
  const orbOpacity = palette ? 'var(--ambient-orb-opacity, 1)' : 0;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-0 overflow-hidden bg-stone-950 select-none"
    >
      {/* Orb 1: Primary color — upper-left & top-center wash */}
      <div
        className="ambient-orb-1 absolute -left-[22%] -top-[14%] h-[68vw] w-[68vw] max-h-[420px] max-w-[420px] rounded-full blur-2xl transition-[background,opacity] duration-700 motion-reduce:transition-none"
        style={{
          animationPlayState: playState,
          opacity: orbOpacity,
          background: palette
            ? `radial-gradient(circle, ${toRgbaCss(palette.primary, 0.58)} 0%, ${toRgbaCss(palette.primary, 0.26)} 48%, transparent 72%)`
            : 'transparent',
        }}
      />

      {/* Orb 2: Secondary color — upper-right & behind cover */}
      <div
        className="ambient-orb-2 absolute -right-[18%] -top-[6%] h-[64vw] w-[64vw] max-h-[390px] max-w-[390px] rounded-full blur-2xl transition-[background,opacity] duration-700 motion-reduce:transition-none"
        style={{
          animationPlayState: playState,
          opacity: orbOpacity,
          background: palette
            ? `radial-gradient(circle, ${toRgbaCss(palette.secondary, 0.5)} 0%, ${toRgbaCss(palette.secondary, 0.2)} 50%, transparent 72%)`
            : 'transparent',
        }}
      />

      {/* Orb 3: Accent color — behind cover center-lower halo */}
      <div
        className="ambient-orb-3 absolute left-1/2 top-[12%] h-[58vw] w-[58vw] max-h-[350px] max-w-[350px] -translate-x-1/2 rounded-full blur-2xl transition-[background,opacity] duration-700 motion-reduce:transition-none"
        style={{
          animationPlayState: playState,
          opacity: orbOpacity,
          background: palette
            ? `radial-gradient(circle, ${toRgbaCss(palette.accent, 0.38)} 0%, ${toRgbaCss(palette.accent, 0.15)} 55%, transparent 72%)`
            : 'transparent',
        }}
      />

      {/* Vertical scrim keeps lower controls & scrubber crisp across dark and light themes */}
      <div className="absolute inset-0 bg-gradient-to-b from-stone-950/15 via-stone-950/75 to-stone-950" />
    </div>
  );
}
