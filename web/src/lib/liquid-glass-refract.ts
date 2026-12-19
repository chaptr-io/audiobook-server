const LIQUID_GLASS_REFRACT_KEY = 'audiobook_liquid_glass_refract';

export function isLiquidGlassRefractSupported(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  return (
    ('chrome' in window || /\bChrome\//.test(navigator.userAgent)) &&
    !/\bFirefox\//.test(navigator.userAgent)
  );
}

export function readLiquidGlassRefractEnabled(): boolean {
  if (!isLiquidGlassRefractSupported()) return false;
  try {
    return window.localStorage.getItem(LIQUID_GLASS_REFRACT_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setLiquidGlassRefractEnabled(enabled: boolean): void {
  if (typeof document === 'undefined') return;
  try {
    window.localStorage.setItem(LIQUID_GLASS_REFRACT_KEY, enabled ? 'on' : 'off');
  } catch {
    // Ignore storage errors in restricted contexts
  }
  if (enabled && isLiquidGlassRefractSupported()) {
    document.documentElement.dataset.liquidGlassRefract = 'true';
  } else {
    delete document.documentElement.dataset.liquidGlassRefract;
  }
}

export function initLiquidGlassRefract(): void {
  if (typeof document === 'undefined') return;
  if (readLiquidGlassRefractEnabled()) {
    document.documentElement.dataset.liquidGlassRefract = 'true';
  } else {
    delete document.documentElement.dataset.liquidGlassRefract;
  }
}
