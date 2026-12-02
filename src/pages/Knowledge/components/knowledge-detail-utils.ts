import { useTranslation } from 'react-i18next';

/** Formats ISO times as a medium date and short time in the UI language. */
export function useDetailTimeFormatter(): (value: string | null | undefined) => string {
  const { i18n } = useTranslation();
  const locale = i18n?.language;
  return (value) => {
    const time = value ? Date.parse(value) : Number.NaN;
    if (!Number.isFinite(time)) return '-';
    try {
      return new Date(time).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
    } catch {
      return new Date(time).toLocaleString();
    }
  };
}

/** Runs a menu action after the Radix menu has closed and returned focus, so a sheet or dialog it opens keeps focus. */
export function afterMenuClose(action: () => void): () => void {
  return () => { window.setTimeout(action, 0); };
}
