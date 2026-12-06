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
});
