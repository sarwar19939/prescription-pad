/**
 * Clinical shorthand parser for the Rx quick-command bar.
 *
 * Examples the parser understands:
 *   "1+0+1"            → schedule 1+0+1 (also accepts Bengali digits & decimals)
 *   "bd" / "am"        → schedule 1+0+1 / 1+0+0
 *   "tds"              → schedule 1+1+1
 *   "od"               → schedule 1+0+0
 *   "hs"               → schedule 0+0+1 (at bedtime)
 *   "qid"              → schedule 1+1+1+1
 *   "pc" / "ac" / "cc" → After Meal / Before Meal / With Meal
 *   "7d" / "10 days" / "2m" → "7 Days" / "10 Days" / "2 Months"
 * Combined: "bd pc 7d" fills all three fields at once.
 */
import type { MealTiming } from '@/types/schema';

export interface ShorthandResult {
  schedule?: string;
  meal_timing?: MealTiming;
  duration?: string;
}

const BN_TO_EN_DIGITS: Record<string, string> = {
  '০': '0', '১': '1', '২': '2', '৩': '3', '৪': '4',
  '৫': '5', '৬': '6', '৭': '7', '৮': '8', '৯': '9',
};

function normalizeDigits(input: string): string {
  return input.replace(/[০-৯]/g, (d) => BN_TO_EN_DIGITS[d] || d);
}

const SCHEDULE_WORDS: Record<string, string> = {
  bd: '1+0+1',
  bid: '1+0+1',
  tds: '1+1+1',
  tid: '1+1+1',
  od: '1+0+0',
  qd: '1+0+0',
  am: '1+0+0',
  hs: '0+0+1',
  pm: '0+0+1',
  qid: '1+1+1+1',
  sos: 'sos',
  stat: 'stat',
};

const MEAL_WORDS: Record<string, MealTiming> = {
  pc: 'After Meal',
  ac: 'Before Meal',
  cc: 'With Meal',
};

const DURATION_RE = /^(\d+(?:\.\d+)?)\s*(d|day|days|দিন|w|week|weeks|সপ্তাহ|m|month|months|mo|মাস)$/i;

function parseScheduleToken(token: string): string | undefined {
  const norm = normalizeDigits(token);
  // Numeric/decimal/fraction pattern like 1+0+1, 0.5+0+0.5, 1/2+0+1/2, 1+1+1+1
  const part = '(?:\\d+(?:\\.\\d+)?|\\d+/\\d+)';
  if (new RegExp(`^${part}\\+${part}(\\+${part}(\\+${part})?)?$`).test(norm)) return norm;
  return SCHEDULE_WORDS[norm.toLowerCase()];
}

function parseDurationToken(token: string): string | undefined {
  const match = DURATION_RE.exec(normalizeDigits(token));
  if (!match) return undefined;
  const n = match[1];
  const unitRaw = match[2].toLowerCase();
  if (unitRaw.startsWith('d') || unitRaw === 'দিন') return `${n} Days`;
  if (unitRaw.startsWith('w') || unitRaw === 'সপ্তাহ') return `${n} Weeks`;
  return `${n} Months`;
}

function parseMealToken(token: string): MealTiming | undefined {
  const t = token.toLowerCase();
  if (MEAL_WORDS[t]) return MEAL_WORDS[t];
  const direct: MealTiming[] = ['After Meal', 'Before Meal', 'With Meal', 'Anytime'];
  const hit = direct.find((m) => m.toLowerCase() === t);
  return hit;
}

/** Parse a free-text command into the fields it declares. */
export function parseShorthand(input: string): ShorthandResult {
  const result: ShorthandResult = {};
  const tokens = input.split(/[\s,]+/).map((t) => t.trim()).filter(Boolean);
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (result.schedule === undefined) {
      const schedule = parseScheduleToken(token);
      if (schedule) {
        result.schedule = schedule;
        continue;
      }
    }
    if (result.meal_timing === undefined) {
      const meal = parseMealToken(token);
      if (meal) {
        result.meal_timing = meal;
        continue;
      }
    }
    if (result.duration === undefined) {
      const single = parseDurationToken(token);
      if (single) {
        result.duration = single;
        continue;
      }
      if (i + 1 < tokens.length) {
        const joined = parseDurationToken(`${token}${tokens[i + 1]}`);
        if (joined) {
          result.duration = joined;
          i++;
          continue;
        }
      }
    }
  }
  return result;
}

/** True when a command string contains nothing the parser recognizes. */
export function isParsedEmpty(input: string): boolean {
  const r = parseShorthand(input);
  return !r.schedule && !r.meal_timing && !r.duration;
}
