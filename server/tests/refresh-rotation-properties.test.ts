import { describe, expect, test } from 'bun:test';
import {
  evaluateRefreshRotation,
  type RefreshRotationDecision,
  type RefreshSessionSnapshot,
} from '../src/lib/refresh-rotation';
import { assertModelHolds } from './helpers/property-checker';

/**
 * Exhaustive state-machine verification of `evaluateRefreshRotation`
 * (server/src/lib/refresh-rotation.ts).
 *
 * Models a session across active token rotation, grace-window replay (both
 * cached and post-restart fallback), reuse-detection revocation, TTL expiry,
 * disabled accounts, and cross-audience isolation (`native` vs `abs`).
 */
describe('evaluateRefreshRotation property model', () => {
  type Audience = 'native' | 'abs';
  type TokenSlot = 'current' | 'previous' | 'stale';
  type PresentParam = `${TokenSlot}:${Audience}`;

  const BASE_NOW_MS = 1_700_000_000_000;
  const TICK_MS = 10_000;
  const GRACE_TICKS = 1;
  const TTL_TICKS = 2;

  interface RefreshModelState extends Record<string, unknown> {
    hasPrev: boolean;
    /** Remaining ticks until prevTokenGraceUntil expires (0 = outside grace window). */
    graceTicks: number;
    /** Remaining ticks until in-memory grace cache expires (0 = cache miss / restarted). */
    graceCacheTicks: number;
    /** Remaining ticks until session expiresAt (0 = expired). */
    ttlTicks: number;
    revoked: boolean;
    userActive: boolean;
    /** Outcome of the immediately preceding presentToken step (or 'none' on non-token steps). */
    lastAction: RefreshRotationDecision['action'] | 'none';
    lastStatus: number | null;
  }

  function buildSessionSnapshot(
    state: RefreshModelState,
    sessionAudience: Audience
  ): RefreshSessionSnapshot {
    return {
      id: 'sess-1',
      userId: 'user-1',
      audience: sessionAudience,
      revokedAt: state.revoked ? new Date(BASE_NOW_MS - TICK_MS).toISOString() : null,
      expiresAt: new Date(BASE_NOW_MS + state.ttlTicks * TICK_MS).toISOString(),
      prevTokenGraceUntil:
        state.hasPrev && state.graceTicks > 0
          ? new Date(BASE_NOW_MS + state.graceTicks * TICK_MS).toISOString()
          : state.hasPrev
            ? new Date(BASE_NOW_MS - 1).toISOString()
            : null,
    };
  }

  function runModel(sessionAudience: Audience, inactiveActiveStatus: 401 | 403) {
    const sawActions = new Set<RefreshRotationDecision['action']>();
    const ALL_PRESENTS: readonly PresentParam[] = [
      'current:native',
      'current:abs',
      'previous:native',
      'previous:abs',
      'stale:native',
      'stale:abs',
    ];

    const report = assertModelHolds<RefreshModelState>({
      name: `evaluateRefreshRotation (${sessionAudience}, inactiveStatus=${inactiveActiveStatus})`,
      init: () => ({
        hasPrev: false,
        graceTicks: 0,
        graceCacheTicks: 0,
        ttlTicks: TTL_TICKS,
        revoked: false,
        userActive: true,
        lastAction: 'none',
        lastStatus: null,
      }),
      refuses: 'unchanged',
      assumptions: [
        'Discrete 10s ticks with graceTicks=1 and ttlTicks=2',
        'Single session checked against current, previous, and stale tokens on both native and abs audiences',
        'restartServer clears in-memory graceCacheTicks while preserving DB prevTokenGraceUntil',
      ],
      actions: [
        {
          name: 'presentToken',
          params: ALL_PRESENTS,
          pre: () => true,
          apply: (s, param: PresentParam) => {
            const [slot, reqAudience] = param.split(':') as [TokenSlot, Audience];
            const session = buildSessionSnapshot(s, sessionAudience);

            const match =
              slot === 'current'
                ? ({ kind: 'current', session, user: { isActive: s.userActive } } as const)
                : slot === 'previous' && s.hasPrev
                  ? ({ kind: 'previous', session, user: { isActive: s.userActive } } as const)
                  : ({ kind: 'none' } as const);

            const graceCacheHit =
              slot === 'previous' && s.hasPrev && s.graceCacheTicks > 0
                ? {
                    accessToken: 'cached-access',
                    refreshToken: 'cached-refresh',
                    expiresAtMs: BASE_NOW_MS + s.graceCacheTicks * TICK_MS,
                  }
                : null;

            const decision = evaluateRefreshRotation({
              audience: reqAudience,
              nowMs: BASE_NOW_MS,
              inactiveActiveStatus,
              match,
              graceCacheHit,
            });
            sawActions.add(decision.action);

            if (decision.action === 'rotate_current') {
              return {
                ...s,
                hasPrev: true,
                graceTicks: GRACE_TICKS,
                graceCacheTicks: GRACE_TICKS,
                ttlTicks: TTL_TICKS,
                lastAction: decision.action,
                lastStatus: 200,
              };
            }

            if (decision.action === 'return_grace_cache') {
              return {
                ...s,
                lastAction: decision.action,
                lastStatus: 200,
              };
            }

            if (decision.action === 'rotate_grace_fallback') {
              return {
                ...s,
                graceCacheTicks: GRACE_TICKS,
                lastAction: decision.action,
                lastStatus: 200,
              };
            }

            if (decision.action === 'revoke_reuse') {
              return {
                ...s,
                revoked: true,
                lastAction: decision.action,
                lastStatus: decision.status,
              };
            }

            return {
              ...s,
              lastAction: decision.action,
              lastStatus: decision.status,
            };
          },
          pinnedWaiver: 'decision outcomes and state transitions verified by postconditions',
          post: [
            {
              name: 'revoked, expired, or disabled session never issues tokens',
              check: (before, after) => {
                const issued =
                  after.lastAction === 'rotate_current' ||
                  after.lastAction === 'return_grace_cache' ||
                  after.lastAction === 'rotate_grace_fallback';
                if (before.revoked || before.ttlTicks === 0 || !before.userActive) {
                  return !issued;
                }
                return true;
              },
            },
            {
              name: 'cross-audience request never succeeds and never revokes session',
              check: (before, after, param: PresentParam) => {
                const [, reqAudience] = param.split(':') as [TokenSlot, Audience];
                if (reqAudience !== sessionAudience) {
                  return (
                    after.lastAction === 'reject' &&
                    after.lastStatus === 401 &&
                    after.revoked === before.revoked &&
                    after.ttlTicks === before.ttlTicks
                  );
                }
                return true;
              },
            },
            {
              name: 'previous token outside grace window on active unexpired session always revokes',
              check: (before, after, param: PresentParam) => {
                const [slot, reqAudience] = param.split(':') as [TokenSlot, Audience];
                if (
                  slot === 'previous' &&
                  reqAudience === sessionAudience &&
                  before.hasPrev &&
                  !before.revoked &&
                  before.ttlTicks > 0 &&
                  before.graceTicks === 0
                ) {
                  return (
                    after.lastAction === 'revoke_reuse' &&
                    after.lastStatus === 401 &&
                    after.revoked === true
                  );
                }
                return true;
              },
            },
            {
              name: 'previous token within grace window on active user never revokes',
              check: (before, after, param: PresentParam) => {
                const [slot, reqAudience] = param.split(':') as [TokenSlot, Audience];
                if (
                  slot === 'previous' &&
                  reqAudience === sessionAudience &&
                  before.hasPrev &&
                  !before.revoked &&
                  before.ttlTicks > 0 &&
                  before.graceTicks > 0 &&
                  before.userActive
                ) {
                  const expected =
                    before.graceCacheTicks > 0 ? 'return_grace_cache' : 'rotate_grace_fallback';
                  return after.lastAction === expected && !after.revoked;
                }
                return true;
              },
            },
            {
              name: 'revoked session is permanent (cannot un-revoke)',
              check: (before, after) => !before.revoked || after.revoked,
            },
          ],
        },
        {
          name: 'tick',
          pre: (s) => s.graceTicks > 0 || s.graceCacheTicks > 0 || s.ttlTicks > 0,
          apply: (s) => {
            if (s.graceTicks === 0 && s.graceCacheTicks === 0 && s.ttlTicks === 0) return s;
            return {
              ...s,
              graceTicks: Math.max(0, s.graceTicks - 1),
              graceCacheTicks: Math.max(0, s.graceCacheTicks - 1),
              ttlTicks: Math.max(0, s.ttlTicks - 1),
              lastAction: 'none',
              lastStatus: null,
            };
          },
          pinnedWaiver: 'clock decay verified by monotonic postcondition',
          post: [
            {
              name: 'clock tick never extends grace, cache, or TTL',
              check: (before, after) =>
                after.graceTicks <= before.graceTicks &&
                after.graceCacheTicks <= before.graceCacheTicks &&
                after.ttlTicks <= before.ttlTicks &&
                after.revoked === before.revoked,
            },
          ],
        },
        {
          name: 'restartServer',
          pre: (s) => s.graceCacheTicks > 0,
          apply: (s) => {
            if (s.graceCacheTicks === 0) return s;
            return {
              ...s,
              graceCacheTicks: 0,
              lastAction: 'none',
              lastStatus: null,
            };
          },
          pinnedWaiver: 'server restart only clears in-memory grace cache',
          post: [
            {
              name: 'restarting server clears grace cache without revoking or altering DB grace window',
              check: (before, after) =>
                after.graceCacheTicks === 0 &&
                after.graceTicks === before.graceTicks &&
                after.revoked === before.revoked &&
                after.ttlTicks === before.ttlTicks,
            },
          ],
        },
        {
          name: 'toggleUserActive',
          pre: () => true,
          apply: (s) => ({
            ...s,
            userActive: !s.userActive,
            lastAction: 'none',
            lastStatus: null,
          }),
          pinnedWaiver: 'user active toggle flips only userActive',
          post: [
            {
              name: 'toggling userActive flips account status without altering session state',
              check: (before, after) =>
                after.userActive === !before.userActive && after.revoked === before.revoked,
            },
          ],
        },
      ],
      invariants: [
        {
          name: 'grace cache never exists without a previous token',
          check: (s) => s.hasPrev || s.graceCacheTicks === 0,
        },
        {
          name: 'grace window never exists without a previous token',
          check: (s) => s.hasPrev || s.graceTicks === 0,
        },
        {
          name: 'revoked state never reports a successful issuance action',
          check: (s) =>
            !s.revoked ||
            (s.lastAction !== 'rotate_current' &&
              s.lastAction !== 'return_grace_cache' &&
              s.lastAction !== 'rotate_grace_fallback'),
        },
        {
          name: 'disabled user never reports a successful issuance action',
          check: (s) =>
            s.userActive ||
            (s.lastAction !== 'rotate_current' &&
              s.lastAction !== 'return_grace_cache' &&
              s.lastAction !== 'rotate_grace_fallback'),
        },
      ],
      liveness: [
        {
          name: 'any active session with a previous token eventually terminates via revocation or expiry',
          from: (s) => s.hasPrev && !s.revoked && s.ttlTicks > 0,
          to: (s) => s.revoked || s.ttlTicks === 0,
          fairness: 'strong',
        },
        {
          name: 'any unexpired session can eventually expire via clock ticks',
          from: (s) => s.ttlTicks > 0,
          to: (s) => s.ttlTicks === 0,
          fairness: 'strong',
        },
      ],
    });

    expect(report.level).toBe('exhaustive');
    expect(report.statesVisited).toBeGreaterThan(30);
    expect(sawActions).toEqual(
      new Set([
        'rotate_current',
        'return_grace_cache',
        'rotate_grace_fallback',
        'revoke_reuse',
        'reject',
      ])
    );
  }

  test('native audience rotation, grace replay, fallback, reuse revocation, and isolation hold exhaustively', () => {
    runModel('native', 403);
  });

  test('abs audience rotation, grace replay, fallback, reuse revocation, and isolation hold exhaustively', () => {
    runModel('abs', 401);
  });
});
