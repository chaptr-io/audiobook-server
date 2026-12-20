export type SchedulePresetMode = 'interval' | 'daily' | 'weekly' | 'cron';

export interface ScheduleBuilderConfig {
  mode: SchedulePresetMode;
  intervalHours?: number;
  hour?: number;
  minute?: number;
  daysOfWeek?: number[]; // 0 = Sunday .. 6 = Saturday
}

interface ParsedCron {
  minutes: Set<number>;
  hours: Set<number>;
  daysOfMonth: Set<number>;
  months: Set<number>;
  daysOfWeek: Set<number>;
  domWildcard: boolean;
  dowWildcard: boolean;
}

function parseField(
  raw: string,
  min: number,
  max: number,
  normalize?: (v: number) => number
): Set<number> | null {
  const result = new Set<number>();
  const parts = raw.split(',');
  for (const part of parts) {
    const trimmed = part.trim();
    if (!trimmed) return null;

    const stepSplit = trimmed.split('/');
    if (stepSplit.length > 2) return null;
    const rangePart = stepSplit[0]!;
    let step = 1;
    if (stepSplit.length === 2) {
      if (!/^\d+$/.test(stepSplit[1]!)) return null;
      step = Number.parseInt(stepSplit[1]!, 10);
      if (step < 1 || step > max - min + 1) return null;
    }

    let start: number;
    let end: number;

    if (rangePart === '*') {
      start = min;
      end = max;
    } else if (rangePart.includes('-')) {
      const bounds = rangePart.split('-');
      if (bounds.length !== 2 || !/^\d+$/.test(bounds[0]!) || !/^\d+$/.test(bounds[1]!)) {
        return null;
      }
      start = Number.parseInt(bounds[0]!, 10);
      end = Number.parseInt(bounds[1]!, 10);
      if (start < min || end > max || start > end) return null;
    } else {
      if (!/^\d+$/.test(rangePart)) return null;
      start = Number.parseInt(rangePart, 10);
      if (start < min || start > max) return null;
      end = stepSplit.length === 2 ? max : start;
    }

    for (let v = start; v <= end; v += step) {
      result.add(normalize ? normalize(v) : v);
    }
  }

  return result.size > 0 ? result : null;
}

export function parseCronExpression(expr: string): ParsedCron | null {
  const fields = expr.trim().split(/\s+/);
  if (fields.length !== 5) return null;

  const [minRaw, hourRaw, domRaw, monthRaw, dowRaw] = fields as [
    string,
    string,
    string,
    string,
    string,
  ];

  const minutes = parseField(minRaw, 0, 59);
  const hours = parseField(hourRaw, 0, 23);
  const daysOfMonth = parseField(domRaw, 1, 31);
  const months = parseField(monthRaw, 1, 12);
  const daysOfWeek = parseField(dowRaw, 0, 7, (v) => (v === 7 ? 0 : v));

  if (!minutes || !hours || !daysOfMonth || !months || !daysOfWeek) {
    return null;
  }

  return {
    minutes,
    hours,
    daysOfMonth,
    months,
    daysOfWeek,
    domWildcard: domRaw === '*',
    dowWildcard: dowRaw === '*',
  };
}

export function validateCronExpression(
  expr: string
): { valid: true } | { valid: false; error: string } {
  const trimmed = expr.trim();
  if (!trimmed) {
    return { valid: false, error: 'Cron expression cannot be empty' };
  }
  const fields = trimmed.split(/\s+/);
  if (fields.length !== 5) {
    return {
      valid: false,
      error: 'Cron expression must have exactly 5 fields (min hour dom month dow)',
    };
  }
  const parsed = parseCronExpression(trimmed);
  if (!parsed) {
    return { valid: false, error: 'Invalid cron expression syntax or out-of-range values' };
  }
  if (!getNextCronDate(trimmed)) {
    return { valid: false, error: 'Cron expression never matches any calendar date' };
  }
  return { valid: true };
}

function matchesDay(parsed: ParsedCron, date: Date): boolean {
  const domMatch = parsed.daysOfMonth.has(date.getDate());
  const dowMatch = parsed.daysOfWeek.has(date.getDay());
  if (parsed.domWildcard && parsed.dowWildcard) return true;
  if (parsed.domWildcard) return dowMatch;
  if (parsed.dowWildcard) return domMatch;
  // Standard cron semantics: when both DOM and DOW are restricted, either matching suffices.
  return domMatch || dowMatch;
}

/**
 * Computes the next matching Date strictly after `fromDate` in server local time.
 * Uses UTC epoch stepping for minute increments and enforces strict forward progress
 * across DST transitions. Searches up to 8 years ahead to cover 8-year leap-day gaps (e.g. 2096 -> 2104).
 */
export function getNextCronDate(expr: string, fromDate: Date = new Date()): Date | null {
  const parsed = parseCronExpression(expr);
  if (!parsed) return null;

  const fromMs = fromDate.getTime();
  const candidate = new Date(Math.floor(fromMs / 60_000) * 60_000 + 60_000);
  const maxYear = candidate.getFullYear() + 8;

  while (candidate.getFullYear() <= maxYear) {
    const prevMs = candidate.getTime();

    // Check month (1-12)
    if (!parsed.months.has(candidate.getMonth() + 1)) {
      candidate.setMonth(candidate.getMonth() + 1, 1);
      candidate.setHours(0, 0, 0, 0);
      if (candidate.getTime() <= prevMs) {
        candidate.setTime(prevMs + 60_000);
      }
      continue;
    }

    // Check day of month / day of week
    if (!matchesDay(parsed, candidate)) {
      candidate.setDate(candidate.getDate() + 1);
      candidate.setHours(0, 0, 0, 0);
      if (candidate.getTime() <= prevMs) {
        candidate.setTime(prevMs + 60_000);
      }
      continue;
    }

    // Check hour
    if (!parsed.hours.has(candidate.getHours())) {
      candidate.setHours(candidate.getHours() + 1, 0, 0, 0);
      if (candidate.getTime() <= prevMs) {
        candidate.setTime(prevMs + 60_000);
      }
      continue;
    }

    // Check minute
    if (!parsed.minutes.has(candidate.getMinutes())) {
      candidate.setTime(prevMs + 60_000);
      continue;
    }

    if (candidate.getTime() <= fromMs) {
      candidate.setTime(fromMs + 60_000 - (fromMs % 60_000));
      continue;
    }

    return candidate;
  }

  return null;
}

export function buildCronFromConfig(config: ScheduleBuilderConfig, fallbackCron?: string): string {
  const minute = Math.max(0, Math.min(59, Math.floor(config.minute ?? 0)));
  const hour = Math.max(0, Math.min(23, Math.floor(config.hour ?? 3)));

  switch (config.mode) {
    case 'interval': {
      const hours = Math.max(1, Math.min(24, Math.floor(config.intervalHours ?? 6)));
      if (hours === 1) return `${minute} * * * *`;
      if (hours === 24) return `${minute} ${hour} * * *`;
      return `${minute} */${hours} * * *`;
    }
    case 'daily':
      return `${minute} ${hour} * * *`;
    case 'weekly': {
      const days = Array.from(
        new Set(
          (config.daysOfWeek ?? [0]).map((d) => Math.floor(d)).filter((d) => d >= 0 && d <= 6)
        )
      ).sort((a, b) => a - b);
      const dow = days.length > 0 ? days.join(',') : '0';
      return `${minute} ${hour} * * ${dow}`;
    }
    case 'cron':
      return (fallbackCron ?? '0 3 * * *').trim();
  }
}

const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function formatTime(hour: number, minute: number): string {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export function describeCronExpression(
  expr: string,
  config?: ScheduleBuilderConfig | null
): string {
  if (config) {
    const minute = config.minute ?? 0;
    const hour = config.hour ?? 3;
    if (config.mode === 'interval') {
      const h = config.intervalHours ?? 6;
      return h === 1 ? 'Every hour' : `Every ${h} hours`;
    }
    if (config.mode === 'daily') {
      return `Daily at ${formatTime(hour, minute)}`;
    }
    if (config.mode === 'weekly') {
      const days = (config.daysOfWeek ?? [0])
        .filter((d) => d >= 0 && d <= 6)
        .sort((a, b) => a - b)
        .map((d) => DAY_NAMES[d]);
      return `Weekly on ${days.join(', ') || 'Sun'} at ${formatTime(hour, minute)}`;
    }
  }
  return `Cron: ${expr}`;
}
