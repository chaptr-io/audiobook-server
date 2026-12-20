import { describe, expect, test } from 'bun:test';
import {
  buildCronFromConfig,
  describeCronExpression,
  getNextCronDate,
  validateCronExpression,
} from '../src/lib/cron';

describe('cron helper', () => {
  test('validates 5-field cron expressions', () => {
    expect(validateCronExpression('0 3 * * *').valid).toBe(true);
    expect(validateCronExpression('*/15 */6 * * 0-5').valid).toBe(true);
    expect(validateCronExpression('0 4 * * 0,3,6').valid).toBe(true);
    expect(validateCronExpression('0 4 * * 7').valid).toBe(true);

    expect(validateCronExpression('').valid).toBe(false);
    expect(validateCronExpression('0 3 * *').valid).toBe(false);
    expect(validateCronExpression('60 3 * * *').valid).toBe(false);
    expect(validateCronExpression('0 24 * * *').valid).toBe(false);
    expect(validateCronExpression('0 3 32 * *').valid).toBe(false);
    expect(validateCronExpression('0 3 * 13 *').valid).toBe(false);
    expect(validateCronExpression('0 3 * * 8').valid).toBe(false);
  });

  test('computes next run date strictly after reference time', () => {
    const base = new Date(2026, 5, 15, 3, 0, 0, 0); // June 15, 2026 03:00:00 local
    const nextDaily = getNextCronDate('0 3 * * *', base);
    expect(nextDaily).not.toBeNull();
    expect(nextDaily!.getFullYear()).toBe(2026);
    expect(nextDaily!.getMonth()).toBe(5);
    expect(nextDaily!.getDate()).toBe(16);
    expect(nextDaily!.getHours()).toBe(3);
    expect(nextDaily!.getMinutes()).toBe(0);

    const nextStep = getNextCronDate('0 */6 * * *', base);
    expect(nextStep).not.toBeNull();
    expect(nextStep!.getDate()).toBe(15);
    expect(nextStep!.getHours()).toBe(6);
    expect(nextStep!.getMinutes()).toBe(0);
  });

  test('builds cron expressions from preset configs', () => {
    expect(buildCronFromConfig({ mode: 'interval', intervalHours: 6, minute: 15 })).toBe(
      '15 */6 * * *'
    );
    expect(buildCronFromConfig({ mode: 'interval', intervalHours: 1, minute: 0 })).toBe(
      '0 * * * *'
    );
    expect(buildCronFromConfig({ mode: 'daily', hour: 4, minute: 30 })).toBe('30 4 * * *');
    expect(buildCronFromConfig({ mode: 'weekly', daysOfWeek: [0, 3], hour: 2, minute: 0 })).toBe(
      '0 2 * * 0,3'
    );
  });

  test('describes preset schedules human-readably', () => {
    expect(describeCronExpression('0 */6 * * *', { mode: 'interval', intervalHours: 6 })).toBe(
      'Every 6 hours'
    );
    expect(describeCronExpression('30 4 * * *', { mode: 'daily', hour: 4, minute: 30 })).toBe(
      'Daily at 04:30'
    );
  });

  test('rejects impossible calendar dates and handles 8-year leap-day gap (2096 -> 2104)', () => {
    expect(validateCronExpression('0 0 31 2 *').valid).toBe(false);
    expect(validateCronExpression('0 0 31 4 *').valid).toBe(false);
    expect(validateCronExpression('0 0 29 2 *').valid).toBe(true);

    const after2096Leap = new Date(2096, 2, 1, 0, 0, 0, 0);
    const nextLeap = getNextCronDate('0 0 29 2 *', after2096Leap);
    expect(nextLeap).not.toBeNull();
    expect(nextLeap!.getFullYear()).toBe(2104);
    expect(nextLeap!.getMonth()).toBe(1);
    expect(nextLeap!.getDate()).toBe(29);
  });

  test('advances strictly forward across DST fall-back transitions without looping', () => {
    const zones = ['America/New_York', 'Europe/London', 'Australia/Lord_Howe'];
    for (const tz of zones) {
      const script = [
        "import { getNextCronDate } from './src/lib/cron';",
        'const samples = [',
        "  new Date('2026-10-25T00:30:00Z'),",
        "  new Date('2026-11-01T05:30:00Z'),",
        "  new Date('2026-04-04T15:00:00Z'),",
        '];',
        'for (const s of samples) {',
        '  let cur = s;',
        '  for (let i = 0; i < 6; i++) {',
        "    const next = getNextCronDate('0,30 * * * *', cur);",
        "    if (!next || next.getTime() <= cur.getTime()) throw new Error('non-monotonic DST step');",
        '    cur = next;',
        '  }',
        '}',
      ].join('\n');
      const res = Bun.spawnSync({
        cmd: [process.execPath, '-e', script],
        cwd: process.cwd(),
        env: { ...process.env, TZ: tz },
        stdout: 'pipe',
        stderr: 'pipe',
      });
      expect(res.exitCode, `TZ=${tz} stderr: ${res.stderr.toString()}`).toBe(0);
    }
  });
});
