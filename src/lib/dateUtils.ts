import { format } from 'date-fns';

/**
 * Extracts a canonical YYYY-MM-DD key from either a date string ('2026-12-15')
 * or an ISO timestamp ('2026-12-15T00:00:00+00:00').
 */
export function toDateKey(value?: string | null): string {
  if (!value || typeof value !== 'string') return '';
  const trimmed = value.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) return trimmed;
  const d = new Date(trimmed);
  if (!isNaN(d.getTime())) {
    return format(d, 'yyyy-MM-dd');
  }
  const match = trimmed.match(/^(\d{4}-\d{2}-\d{2})/);
  return match ? match[1] : '';
}

/**
 * Safely parses date-only ('YYYY-MM-DD') or full ISO strings into a valid Date,
 * returning null instead of Invalid Date on malformed inputs.
 */
export function safeParseDate(value?: string | null): Date | null {
  if (!value || typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const iso = /^\d{4}-\d{2}-\d{2}$/.test(trimmed) ? `${trimmed}T00:00:00` : trimmed;
  const parsed = new Date(iso);
  return isNaN(parsed.getTime()) ? null : parsed;
}

/**
 * Safely formats a date string with date-fns without ever throwing RangeError.
 */
export function safeFormatDate(
  value?: string | null,
  pattern = 'dd/MM/yyyy',
  fallback = '',
): string {
  const parsed = safeParseDate(value);
  if (!parsed) return fallback;
  try {
    return format(parsed, pattern);
  } catch {
    return fallback;
  }
}
