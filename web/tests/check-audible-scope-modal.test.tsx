import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { CheckAudibleScopeModal } from '../src/components/library/CheckAudibleScopeModal';
import type { ScheduledTask } from '../src/types/api';

function makeSchedule(overrides: Partial<ScheduledTask> = {}): ScheduledTask {
  return {
    id: 'sched-1',
    name: 'Weekly Audible Series Check',
    taskType: 'audible_series_check',
    enabled: true,
    cronExpression: '0 3 * * 0',
    scheduleConfig: { mode: 'weekly', hour: 3, minute: 0, daysOfWeek: [0] },
    scheduleDescription: 'Weekly on Sun at 3:00 AM',
    options: { libraryId: null },
    isRunning: false,
    lastRunAt: null,
    lastStatus: null,
    lastSummary: null,
    nextRunAt: '2026-12-13T03:00:00.000Z',
    createdAt: '2026-12-01T00:00:00.000Z',
    updatedAt: '2026-12-01T00:00:00.000Z',
    ...overrides,
  };
}

describe('CheckAudibleScopeModal', () => {
  it('renders nothing when closed', () => {
    const html = renderToStaticMarkup(
      <CheckAudibleScopeModal
        open={false}
        subject="series"
        libraryId="lib-1"
        libraryName="Sci-Fi"
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );
    expect(html).toBe('');
  });

  it('starts with no option selected and disables confirm until a choice is made', () => {
    const html = renderToStaticMarkup(
      <CheckAudibleScopeModal
        open={true}
        subject="series"
        libraryId="lib-1"
        libraryName="Sci-Fi"
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );

    expect(html).toContain('Check Providers');
    expect(html).toContain('What this check does');
    expect(html).toContain('Hardcover');
    expect(html).toContain('All libraries');
    expect(html).toContain('Current library only');
    expect(html).toContain('Only check series in &quot;Sci-Fi&quot;.');
    expect(html).not.toMatch(/<input[^>]*checked=""[^>]*value="all"/);
    expect(html).not.toMatch(/<input[^>]*checked=""[^>]*value="current"/);
    expect(html).not.toMatch(/<input[^>]*disabled=""[^>]*value="current"/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Check Providers<\/button>/);
  });

  it('disables the current library option when libraryId is null', () => {
    const html = renderToStaticMarkup(
      <CheckAudibleScopeModal
        open={true}
        subject="authors"
        libraryId={null}
        libraryName={null}
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );

    expect(html).toContain('missing author books');
    expect(html).not.toContain('What this check does');
    expect(html).not.toMatch(/<input[^>]*checked=""[^>]*value="all"/);
    expect(html).toMatch(/<input[^>]*disabled=""[^>]*value="current"/);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Check Audible<\/button>/);
    expect(html).not.toContain('Scheduled Audible check');
  });

  it('displays configured Audible schedules and ignores non-Audible schedules', () => {
    const html = renderToStaticMarkup(
      <CheckAudibleScopeModal
        open={true}
        subject="series"
        libraryId="lib-1"
        libraryName="scifi"
        audibleSchedules={[
          makeSchedule({
            id: 'sched-paused',
            name: 'Sci-Fi Check',
            enabled: false,
            scheduleDescription: 'Daily at 4:00 AM',
            options: { libraryId: 'lib-1' },
            nextRunAt: null,
          }),
          makeSchedule({
            id: 'sched-active',
            name: 'Weekly Audible Check',
            enabled: true,
            scheduleDescription: 'Weekly on Sun at 3:00 AM',
            options: { libraryId: null },
          }),
          makeSchedule({
            id: 'sched-scan',
            name: 'Nightly Scan',
            taskType: 'library_scan',
          }),
        ]}
        onClose={() => {}}
        onConfirm={() => {}}
      />
    );

    expect(html).toContain('Scheduled Audible checks');
    expect(html).toContain('Weekly Audible Check');
    expect(html).toContain('Active');
    expect(html).toContain('Weekly on Sun at 3:00 AM');
    expect(html).toContain('Sci-Fi Check');
    expect(html).toContain('Paused');
    expect(html).toContain('Daily at 4:00 AM · scifi');
    expect(html).not.toContain('Nightly Scan');
    // Active schedules sort before paused ones
    expect(html.indexOf('Weekly Audible Check')).toBeLessThan(html.indexOf('Sci-Fi Check'));
  });
});
