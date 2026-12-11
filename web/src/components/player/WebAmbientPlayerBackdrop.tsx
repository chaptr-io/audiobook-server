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
      style={{ contain: 'strict' }}
    >
      {/* Orb 1: Primary color — upper-left & top-center wash */}
      <div
        className="ambient-orb-1 absolute -left-[22%] -top-[14%] h-[78vw] w-[78vw] max-h-[480px] max-w-[480px] rounded-full transition-[background,opacity] duration-700 motion-reduce:transition-none"
        style={{
          animationPlayState: playState,
          opacity: orbOpacity,
          background: palette
            ? `radial-gradient(circle, ${toRgbaCss(palette.primary, 0.52)} 0%, ${toRgbaCss(palette.primary, 0.22)} 38%, transparent 70%)`
            : 'transparent',
        }}
      />

      {/* Orb 2: Secondary color — upper-right & behind cover */}
      <div
        className="ambient-orb-2 absolute -right-[18%] -top-[6%] h-[74vw] w-[74vw] max-h-[450px] max-w-[450px] rounded-full transition-[background,opacity] duration-700 motion-reduce:transition-none"
        style={{
          animationPlayState: playState,
          opacity: orbOpacity,
          background: palette
            ? `radial-gradient(circle, ${toRgbaCss(palette.secondary, 0.44)} 0%, ${toRgbaCss(palette.secondary, 0.16)} 40%, transparent 70%)`
            : 'transparent',
        }}
      />

      {/* Orb 3: Accent color — behind cover center-lower halo */}
      <div
        className="ambient-orb-3 absolute left-1/2 top-[12%] h-[68vw] w-[68vw] max-h-[410px] max-w-[410px] -translate-x-1/2 rounded-full transition-[background,opacity] duration-700 motion-reduce:transition-none"
        style={{
          animationPlayState: playState,
          opacity: orbOpacity,
          background: palette
            ? `radial-gradient(circle, ${toRgbaCss(palette.accent, 0.34)} 0%, ${toRgbaCss(palette.accent, 0.12)} 42%, transparent 70%)`
            : 'transparent',
        }}
      />

      {/* Vertical scrim keeps lower controls & scrubber crisp across dark and light themes */}
      <div className="absolute inset-0 bg-gradient-to-b from-stone-950/15 via-stone-950/75 to-stone-950" />
    </div>
  );
}
