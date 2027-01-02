import i18n from './index';

export function localizeServerError(code: string | undefined, fallbackMessage: string): string {
  if (code) {
    const key = `batch:errors.${code}`;
    if (i18n.exists(key)) {
      const translated: unknown = i18n.t(key as never);
      if (typeof translated === 'string') return translated;
    }
  }
  return fallbackMessage;
}
