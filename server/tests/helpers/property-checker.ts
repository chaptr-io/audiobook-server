/**
 * Explicit-state property checker for pure TypeScript state machines.
 *
 * Adapted from DeadInternetStudios/100x-engineer-skill (MIT License,
 * Copyright (c) 2026 Dead Internet Studios).
 *
 * Explores reachable states of a small model via BFS, calling the project's
 * real functions as transitions, and verifies:
 *   1. State & transitions (deadlocks, unreachable actions)
 *   2. Preconditions (guard agreement between spec `pre` and real `apply`)
 *   3. Postconditions (per-transition `post` clauses)
 *   4. Invariants (checked on every reachable state, including off-model states)
 *   5. Liveness (decided exactly via graph reachability/SCC when exhaustive)
 *   6. Model strength (`values` numeric boundary checks and `pinned` postcondition sampling)
 */

export type RefusalMode = 'throw' | 'unchanged' | 'either';

export type CheckLevel = 'exhaustive' | 'bounded' | 'sampled' | 'not-decided';

export type PostClause<S, P> =
  | ((before: S, after: S, param: P) => boolean)
  | {
      name: string;
      check: (before: S, after: S, param: P) => boolean;
    };

export interface ActionSpec<S, P = undefined> {
  name: string;
  pre: (state: S, param: P) => boolean;
  apply: (state: S, param: P) => S;
  params?: readonly P[] | ((state: S) => readonly P[]);
  post?: PostClause<S, P> | readonly PostClause<S, P>[];
  refuses?: RefusalMode;
  /** Fields intentionally unconstrained by postconditions/invariants, with reason. */
  free?: Record<string, string>;
  /** Reason to waive numeric boundary checks (`values:<action>`). */
  valuesWaiver?: string;
  /** Reason to waive postcondition pinning checks (`pinned:<action>`). */
  pinnedWaiver?: string;
}

export interface InvariantSpec<S> {
  name: string;
  check: (state: S) => boolean;
}

export interface LivenessSpec<S> {
  name: string;
  from: (state: S) => boolean;
  to: (state: S) => boolean;
  /** 'strong' (default): every infinitely-often enabled step is eventually taken. 'none': any cycle avoiding `to` fails. */
  fairness?: 'strong' | 'none';
}

export interface PropertyModel<S extends Record<string, unknown>> {
  name: string;
  init: () => S;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  actions: readonly ActionSpec<S, any>[];
  invariants: readonly InvariantSpec<S>[];
  liveness?: readonly LivenessSpec<S>[];
  terminal?: (state: S) => boolean;
  refuses?: RefusalMode;
  assumptions?: readonly string[];
}

export interface CheckOptions {
  maxStates?: number;
  maxDepth?: number;
  maxOffModel?: number;
  maxPins?: number;
  checkValues?: boolean;
  checkPinned?: boolean;
}

export interface CheckEntry {
  name: string;
  status: 'PASS' | 'FAIL' | 'SKIP';
  level: CheckLevel;
  detail: string;
  steps?: string[];
}

export interface CheckReport {
  modelName: string;
  ok: boolean;
  level: 'exhaustive' | 'bounded';
  statesVisited: number;
  transitionsChecked: number;
  offModelStates: number;
  assumptions: readonly string[];
  checks: CheckEntry[];
}

interface StateNode<S> {
  id: number;
  key: string;
  state: S;
  depth: number;
  parentId: number | null;
  via: string | null;
  offModel: boolean;
}

interface EdgeRecord {
  toId: number;
  label: string;
}

function stableStringify(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((v) => stableStringify(v)).join(',')}]`;
  }
  const obj = value as Record<string, unknown>;
  const keys = Object.keys(obj).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(obj[k])}`).join(',')}}`;
}

function cloneState<S>(state: S): S {
  return structuredClone(state);
}

function formatParam(param: unknown): string {
  if (param === undefined) return '';
  return JSON.stringify(param);
}

function formatStep(actionName: string, param: unknown, offModel = false): string {
  const p = formatParam(param);
  const base = p === '' ? `${actionName}()` : `${actionName}(${p})`;
  return offModel ? `!${base}` : base;
}

function traceTo<S>(nodes: readonly StateNode<S>[], stateId: number, extraStep?: string): string[] {
  const steps: string[] = [];
  let cur: number | null = stateId;
  while (cur !== null) {
    const node: StateNode<S> | undefined = nodes[cur];
    if (!node) break;
    if (node.via !== null) steps.push(node.via);
    cur = node.parentId;
  }
  steps.reverse();
  if (extraStep !== undefined) steps.push(extraStep);
  return steps;
}

function normalizePost<S, P>(
  post: PostClause<S, P> | readonly PostClause<S, P>[] | undefined
): Array<{ name: string; check: (before: S, after: S, param: P) => boolean }> {
  if (!post) return [];
  const list = Array.isArray(post) ? post : [post];
  return list.map((clause, i) =>
    typeof clause === 'function' ? { name: `clause#${i + 1}`, check: clause } : clause
  );
}

function checkLivenessStrong<S>(
  nodes: readonly StateNode<S>[],
  edges: ReadonlyMap<number, readonly EdgeRecord[]>,
  spec: LivenessSpec<S>
): { ok: boolean; steps?: string[]; detail: string } {
  const onModelIds = nodes.filter((n) => !n.offModel).map((n) => n.id);
  const toSet = new Set<number>();
  const reverse = new Map<number, number[]>();

  for (const id of onModelIds) {
    const node = nodes[id]!;
    if (spec.to(node.state)) toSet.add(id);
    for (const edge of edges.get(id) ?? []) {
      const target = nodes[edge.toId];
      if (!target || target.offModel) continue;
      let list = reverse.get(edge.toId);
      if (!list) {
        list = [];
        reverse.set(edge.toId, list);
      }
      list.push(id);
    }
  }

  // Reverse BFS from `toSet` finds all states that still have a path to `to`.
  const canReachTo = new Set<number>(toSet);
  const queue = Array.from(toSet);
  for (let i = 0; i < queue.length; i++) {
    const cur = queue[i]!;
    for (const prev of reverse.get(cur) ?? []) {
      if (!canReachTo.has(prev)) {
        canReachTo.add(prev);
        queue.push(prev);
      }
    }
  }

  // Forward BFS from every `from` state (without passing through `to`) to see if
  // we can enter a state that has NO path to `to`.
  for (const id of onModelIds) {
    const startNode = nodes[id]!;
    if (!spec.from(startNode.state) || toSet.has(id)) continue;

    if (!canReachTo.has(id)) {
      return {
        ok: false,
        steps: traceTo(nodes, id),
        detail: `no path to target from state ${id}`,
      };
    }

    const seen = new Set<number>([id]);
    const parent = new Map<number, { prev: number; label: string }>();
    const q = [id];
    for (let i = 0; i < q.length; i++) {
      const cur = q[i]!;
      for (const edge of edges.get(cur) ?? []) {
        const nextNode = nodes[edge.toId];
        if (!nextNode || nextNode.offModel || toSet.has(edge.toId) || seen.has(edge.toId)) {
          continue;
        }
        seen.add(edge.toId);
        parent.set(edge.toId, { prev: cur, label: edge.label });
        if (!canReachTo.has(edge.toId)) {
          const suffix: string[] = [];
          let walk = edge.toId;
          while (walk !== id) {
            const link = parent.get(walk)!;
            suffix.push(link.label);
            walk = link.prev;
          }
          suffix.reverse();
          return {
            ok: false,
            steps: [...traceTo(nodes, id), ...suffix],
            detail: `can drift to state ${edge.toId} with no path to target`,
          };
        }
        q.push(edge.toId);
      }
    }
  }

  return { ok: true, detail: 'holds under strong fairness' };
}

function checkLivenessNone<S>(
  nodes: readonly StateNode<S>[],
  edges: ReadonlyMap<number, readonly EdgeRecord[]>,
  spec: LivenessSpec<S>
): { ok: boolean; steps?: string[]; detail: string } {
  // Without fairness, any state reachable from `from` (avoiding `to`) that is either
  // a dead-end or part of a cycle avoiding `to` violates liveness.
  const onModelIds = nodes.filter((n) => !n.offModel).map((n) => n.id);
  const nonTo = new Set<number>();
  for (const id of onModelIds) {
    if (!spec.to(nodes[id]!.state)) nonTo.add(id);
  }

  // Tarjan SCC on subgraph `nonTo`.
  let index = 0;
  const indices = new Map<number, number>();
  const lowlink = new Map<number, number>();
  const onStack = new Set<number>();
  const stack: number[] = [];
  const badStates = new Set<number>();

  const strongConnect = (v: number): void => {
    indices.set(v, index);
    lowlink.set(v, index);
    index++;
    stack.push(v);
    onStack.add(v);

    const out = (edges.get(v) ?? []).filter((e) => nonTo.has(e.toId));
    let hasSelfLoop = false;
    for (const edge of out) {
      const w = edge.toId;
      if (w === v) hasSelfLoop = true;
      if (!indices.has(w)) {
        strongConnect(w);
        lowlink.set(v, Math.min(lowlink.get(v)!, lowlink.get(w)!));
      } else if (onStack.has(w)) {
        lowlink.set(v, Math.min(lowlink.get(v)!, indices.get(w)!));
      }
    }

    if (lowlink.get(v) === indices.get(v)) {
      const comp: number[] = [];
      let w: number;
      do {
        w = stack.pop()!;
        onStack.delete(w);
        comp.push(w);
      } while (w !== v);

      if (comp.length > 1 || hasSelfLoop) {
        for (const c of comp) badStates.add(c);
      }
    }
  };

  for (const id of nonTo) {
    if (!indices.has(id)) strongConnect(id);
    const out = (edges.get(id) ?? []).filter((e) => !nodes[e.toId]?.offModel);
    if (out.length === 0) badStates.add(id);
  }

  for (const id of nonTo) {
    if (!spec.from(nodes[id]!.state)) continue;
    if (badStates.has(id)) {
      return {
        ok: false,
        steps: traceTo(nodes, id),
        detail: `state ${id} is in a cycle or dead-end avoiding target`,
      };
    }

    const seen = new Set<number>([id]);
    const parent = new Map<number, { prev: number; label: string }>();
    const q = [id];
    for (let i = 0; i < q.length; i++) {
      const cur = q[i]!;
      for (const edge of edges.get(cur) ?? []) {
        if (!nonTo.has(edge.toId) || seen.has(edge.toId)) continue;
        seen.add(edge.toId);
        parent.set(edge.toId, { prev: cur, label: edge.label });
        if (badStates.has(edge.toId)) {
          const suffix: string[] = [];
          let walk = edge.toId;
          while (walk !== id) {
            const link = parent.get(walk)!;
            suffix.push(link.label);
            walk = link.prev;
          }
          suffix.reverse();
          return {
            ok: false,
            steps: [...traceTo(nodes, id), ...suffix],
            detail: `can reach cycle or dead-end at state ${edge.toId} avoiding target`,
          };
        }
        q.push(edge.toId);
      }
    }
  }

  return { ok: true, detail: 'holds without fairness' };
}

export function checkModel<S extends Record<string, unknown>>(
  model: PropertyModel<S>,
  options: CheckOptions = {}
): CheckReport {
  const maxStates = options.maxStates ?? 50_000;
  const maxDepth = options.maxDepth ?? Infinity;
  const maxOffModel = options.maxOffModel ?? 1_000;
  const maxPins = options.maxPins ?? 1_000;
  const doCheckValues = options.checkValues ?? true;
  const doCheckPinned = options.checkPinned ?? true;

  const initState = cloneState(model.init());
  const initKey = stableStringify(initState);
  const nodes: StateNode<S>[] = [
    {
      id: 0,
      key: initKey,
      state: initState,
      depth: 0,
      parentId: null,
      via: null,
      offModel: false,
    },
  ];
  const stateByKey = new Map<string, number>([[initKey, 0]]);
  const edges = new Map<number, EdgeRecord[]>();
  const checks: CheckEntry[] = [];

  let bounded = false;
  let offModelStates = 0;
  let transitionsChecked = 0;

  // Per-invariant and per-action failure tracking (first shortest counterexample wins)
  const invFail = new Map<string, { detail: string; steps: string[] }>();
  const guardFail = new Map<string, { detail: string; steps: string[] }>();
  const postFail = new Map<string, { detail: string; steps: string[] }>();
  const actionEnabledCount = new Map<string, number>();
  const deadlockFail: { stateId: number }[] = [];

  // Value coverage tracking per action
  const actionNumericCoverage = new Map<
    string,
    {
      sawNumber: boolean;
      sawNonNumberAccepted: boolean;
      hasZero: boolean;
      hasNegative: boolean;
      hasFraction: boolean;
      hasRefusedNumber: boolean;
    }
  >();

  // Sample transitions for `pinned:<action>` check
  const pinSamples = new Map<
    string,
    Array<{ before: S; after: S; param: unknown; stateId: number }>
  >();
  const fieldValues = new Map<string, Map<string, unknown>>();

  const recordFieldValues = (state: S): void => {
    for (const [k, v] of Object.entries(state)) {
      let bag = fieldValues.get(k);
      if (!bag) {
        bag = new Map<string, unknown>();
        fieldValues.set(k, bag);
      }
      if (bag.size < 16) {
        bag.set(stableStringify(v), v);
      }
    }
  };

  for (const action of model.actions) {
    actionEnabledCount.set(action.name, 0);
    actionNumericCoverage.set(action.name, {
      sawNumber: false,
      sawNonNumberAccepted: false,
      hasZero: false,
      hasNegative: false,
      hasFraction: false,
      hasRefusedNumber: false,
    });
    pinSamples.set(action.name, []);
  }

  const checkInvariants = (node: StateNode<S>): void => {
    for (const inv of model.invariants) {
      if (invFail.has(inv.name)) continue;
      try {
        const ok = inv.check(node.state);
        if (!ok) {
          invFail.set(inv.name, {
            detail: `violated at state ${node.id}${node.offModel ? ' (off-model)' : ''}`,
            steps: traceTo(nodes, node.id),
          });
        }
      } catch (err) {
        invFail.set(inv.name, {
          detail: `threw ${err instanceof Error ? err.message : String(err)}`,
          steps: traceTo(nodes, node.id),
        });
      }
    }
  };

  for (let i = 0; i < nodes.length; i++) {
    const node = nodes[i]!;
    recordFieldValues(node.state);
    checkInvariants(node);

    if (node.depth >= maxDepth) {
      bounded = true;
      continue;
    }

    const outEdges: EdgeRecord[] = [];
    let enabledActionsHere = 0;

    for (const action of model.actions) {
      const rawParams =
        typeof action.params === 'function'
          ? action.params(cloneState(node.state))
          : action.params !== undefined
            ? action.params
            : [undefined];
      const postClauses = normalizePost(action.post);
      const refuses: RefusalMode = action.refuses ?? model.refuses ?? 'either';
      const cov = actionNumericCoverage.get(action.name)!;

      // Determine whether this action can run in this state for at least one param
      const paramResults = rawParams.map((param) => ({
        param,
        allowed: action.pre(cloneState(node.state), param),
      }));
      const anyAllowedInState = paramResults.some((r) => r.allowed);

      for (const { param, allowed } of paramResults) {
        transitionsChecked++;

        if (anyAllowedInState && !node.offModel) {
          if (typeof param === 'number' && Number.isFinite(param)) {
            cov.sawNumber = true;
            if (param === 0) cov.hasZero = true;
            if (param < 0) cov.hasNegative = true;
            if (!Number.isInteger(param)) cov.hasFraction = true;
            if (!allowed) cov.hasRefusedNumber = true;
          } else if (allowed && param !== undefined) {
            cov.sawNonNumberAccepted = true;
          }
        }

        let threw = false;
        let thrownMsg = '';
        let nextState: S | undefined;
        try {
          nextState = action.apply(cloneState(node.state), param);
        } catch (err) {
          threw = true;
          thrownMsg = err instanceof Error ? err.message : String(err);
        }

        if (allowed) {
          enabledActionsHere++;
          if (!node.offModel) {
            actionEnabledCount.set(action.name, (actionEnabledCount.get(action.name) ?? 0) + 1);
          }

          if (threw || nextState === undefined) {
            if (!guardFail.has(action.name)) {
              guardFail.set(action.name, {
                detail: `pre allowed step, but apply threw: ${thrownMsg}`,
                steps: traceTo(nodes, node.id, formatStep(action.name, param)),
              });
            }
            continue;
          }

          for (const clause of postClauses) {
            if (postFail.has(action.name)) break;
            try {
              if (!clause.check(node.state, nextState, param)) {
                postFail.set(action.name, {
                  detail: `postcondition "${clause.name}" failed`,
                  steps: traceTo(nodes, node.id, formatStep(action.name, param)),
                });
              }
            } catch (err) {
              postFail.set(action.name, {
                detail: `postcondition "${clause.name}" threw: ${err instanceof Error ? err.message : String(err)}`,
                steps: traceTo(nodes, node.id, formatStep(action.name, param)),
              });
            }
          }

          if (!node.offModel && doCheckPinned && !action.pinnedWaiver) {
            const samples = pinSamples.get(action.name)!;
            if (samples.length < maxPins) {
              samples.push({ before: node.state, after: nextState, param, stateId: node.id });
            }
          }

          const nextKey = stableStringify(nextState);
          let nextId = stateByKey.get(nextKey);
          if (nextId === undefined) {
            if (nodes.length >= maxStates) {
              bounded = true;
              continue;
            }
            nextId = nodes.length;
            stateByKey.set(nextKey, nextId);
            nodes.push({
              id: nextId,
              key: nextKey,
              state: nextState,
              depth: node.depth + 1,
              parentId: node.id,
              via: formatStep(action.name, param, node.offModel),
              offModel: node.offModel,
            });
          }
          outEdges.push({ toId: nextId, label: formatStep(action.name, param, node.offModel) });
        } else {
          // Precondition refused: verify apply also refused according to `refuses` mode
          const unchanged =
            !threw && nextState !== undefined && stableStringify(nextState) === node.key;
          const properlyRefused =
            (refuses === 'throw' && threw) ||
            (refuses === 'unchanged' && unchanged) ||
            (refuses === 'either' && (threw || unchanged));

          if (!properlyRefused) {
            if (!guardFail.has(action.name)) {
              const reason = threw
                ? `expected unchanged state on refusal, but apply threw: ${thrownMsg}`
                : unchanged
                  ? `expected throw on refusal, but apply returned unchanged state`
                  : `pre refused step, but apply accepted and changed state`;
              guardFail.set(action.name, {
                detail: reason,
                steps: traceTo(nodes, node.id, formatStep(action.name, param, true)),
              });
            }

            // Follow off-model state so invariants can catch downstream damage
            if (!threw && nextState !== undefined && !unchanged) {
              const nextKey = stableStringify(nextState);
              if (!stateByKey.has(nextKey)) {
                if (offModelStates >= maxOffModel || nodes.length >= maxStates) {
                  bounded = true;
                } else {
                  offModelStates++;
                  const nextId = nodes.length;
                  stateByKey.set(nextKey, nextId);
                  nodes.push({
                    id: nextId,
                    key: nextKey,
                    state: nextState,
                    depth: node.depth + 1,
                    parentId: node.id,
                    via: formatStep(action.name, param, true),
                    offModel: true,
                  });
                }
              }
            }
          }
        }
      }
    }

    edges.set(node.id, outEdges);

    if (!node.offModel && enabledActionsHere === 0 && !(model.terminal?.(node.state) ?? false)) {
      if (deadlockFail.length === 0) {
        deadlockFail.push({ stateId: node.id });
      }
    }
  }

  const explorationLevel: 'exhaustive' | 'bounded' = bounded ? 'bounded' : 'exhaustive';

  // 1. Invariants
  for (const inv of model.invariants) {
    const fail = invFail.get(inv.name);
    checks.push(
      fail
        ? {
            name: `invariant:${inv.name}`,
            status: 'FAIL',
            level: explorationLevel,
            detail: fail.detail,
            steps: fail.steps,
          }
        : {
            name: `invariant:${inv.name}`,
            status: 'PASS',
            level: explorationLevel,
            detail: `held across ${nodes.length} state(s)`,
          }
    );
  }

  // 2. Guards, Postconditions, Reachability, Values, Pinned
  for (const action of model.actions) {
    const gFail = guardFail.get(action.name);
    checks.push(
      gFail
        ? {
            name: `guard:${action.name}`,
            status: 'FAIL',
            level: explorationLevel,
            detail: gFail.detail,
            steps: gFail.steps,
          }
        : {
            name: `guard:${action.name}`,
            status: 'PASS',
            level: explorationLevel,
            detail: 'spec pre and real apply agreed on all checked inputs',
          }
    );

    const pFail = postFail.get(action.name);
    checks.push(
      pFail
        ? {
            name: `post:${action.name}`,
            status: 'FAIL',
            level: explorationLevel,
            detail: pFail.detail,
            steps: pFail.steps,
          }
        : {
            name: `post:${action.name}`,
            status: 'PASS',
            level: explorationLevel,
            detail: 'all postconditions held',
          }
    );

    const enabled = actionEnabledCount.get(action.name) ?? 0;
    checks.push(
      enabled === 0
        ? {
            name: `reachable:${action.name}`,
            status: 'FAIL',
            level: explorationLevel,
            detail: 'action was never enabled in any reachable state',
          }
        : {
            name: `reachable:${action.name}`,
            status: 'PASS',
            level: explorationLevel,
            detail: `enabled ${enabled} time(s)`,
          }
    );

    if (doCheckValues) {
      const cov = actionNumericCoverage.get(action.name)!;
      if (action.valuesWaiver) {
        checks.push({
          name: `values:${action.name}`,
          status: 'SKIP',
          level: 'sampled',
          detail: `waived: ${action.valuesWaiver}`,
        });
      } else if (cov.sawNumber && !cov.sawNonNumberAccepted) {
        const missing: string[] = [];
        if (!cov.hasZero) missing.push('zero (0)');
        if (!cov.hasNegative) missing.push('negative');
        if (!cov.hasFraction) missing.push('fraction');
        if (!cov.hasRefusedNumber) missing.push('out-of-bounds/refused value');
        checks.push(
          missing.length > 0
            ? {
                name: `values:${action.name}`,
                status: 'FAIL',
                level: 'sampled',
                detail: `numeric params missing boundary probes: ${missing.join(', ')} (add probes or set valuesWaiver)`,
              }
            : {
                name: `values:${action.name}`,
                status: 'PASS',
                level: 'sampled',
                detail: 'tested zero, negative, fraction, and out-of-bounds probes',
              }
        );
      }
    }

    if (doCheckPinned) {
      if (action.pinnedWaiver) {
        checks.push({
          name: `pinned:${action.name}`,
          status: 'SKIP',
          level: 'sampled',
          detail: `waived: ${action.pinnedWaiver}`,
        });
      } else {
        const postClauses = normalizePost(action.post);
        const samples = pinSamples.get(action.name)!;
        const freeFields = action.free ?? {};
        let unpinned: { field: string; alt: unknown; steps: string[] } | null = null;
        let probesTested = 0;

        for (const sample of samples) {
          if (unpinned) break;
          for (const key of Object.keys(sample.after)) {
            if (key in freeFields) continue;
            const beforeVal = sample.before[key];
            const afterVal = sample.after[key];
            if (stableStringify(beforeVal) === stableStringify(afterVal)) continue;

            const alts = new Map<string, unknown>();
            const addAlt = (v: unknown): void => {
              const s = stableStringify(v);
              if (s !== stableStringify(afterVal) && alts.size < 8) {
                alts.set(s, v);
              }
            };
            if (typeof afterVal === 'number') {
              addAlt(afterVal - 1);
              addAlt(afterVal + 1);
              addAlt(0);
              addAlt(-1);
            } else if (typeof afterVal === 'boolean') {
              addAlt(!afterVal);
            }
            for (const observed of fieldValues.get(key)?.values() ?? []) {
              addAlt(observed);
            }

            for (const alt of alts.values()) {
              probesTested++;
              const mutated = { ...sample.after, [key]: alt } as S;
              const invOk = model.invariants.every((inv) => {
                try {
                  return inv.check(mutated);
                } catch {
                  return false;
                }
              });
              const postOk = postClauses.every((c) => {
                try {
                  return c.check(sample.before, mutated, sample.param);
                } catch {
                  return false;
                }
              });
              if (invOk && postOk) {
                unpinned = {
                  field: key,
                  alt,
                  steps: traceTo(nodes, sample.stateId, formatStep(action.name, sample.param)),
                };
                break;
              }
            }
            if (unpinned) break;
          }
        }

        checks.push(
          unpinned
            ? {
                name: `pinned:${action.name}`,
                status: 'FAIL',
                level: 'sampled',
                detail: `field "${unpinned.field}" accepted alternate value ${JSON.stringify(unpinned.alt)} without failing any postcondition or invariant (tighten post/invariant or add free.${unpinned.field})`,
                steps: unpinned.steps,
              }
            : {
                name: `pinned:${action.name}`,
                status: 'PASS',
                level: 'sampled',
                detail: `sampled ${probesTested} field perturbation(s)`,
              }
        );
      }
    }
  }

  // 3. Deadlock
  if (deadlockFail.length > 0) {
    const first = deadlockFail[0]!;
    checks.push({
      name: 'deadlock',
      status: 'FAIL',
      level: explorationLevel,
      detail: `non-terminal state ${first.stateId} has no enabled transitions`,
      steps: traceTo(nodes, first.stateId),
    });
  } else {
    checks.push({
      name: 'deadlock',
      status: 'PASS',
      level: explorationLevel,
      detail: 'no unexpected deadlocks',
    });
  }

  // 4. Liveness
  for (const live of model.liveness ?? []) {
    if (bounded) {
      checks.push({
        name: `liveness:${live.name}`,
        status: 'SKIP',
        level: 'not-decided',
        detail: 'search was bounded; liveness not decided',
      });
      continue;
    }
    const res =
      live.fairness === 'none'
        ? checkLivenessNone(nodes, edges, live)
        : checkLivenessStrong(nodes, edges, live);
    checks.push(
      res.ok
        ? {
            name: `liveness:${live.name}`,
            status: 'PASS',
            level: 'exhaustive',
            detail: res.detail,
          }
        : {
            name: `liveness:${live.name}`,
            status: 'FAIL',
            level: 'exhaustive',
            detail: res.detail,
            steps: res.steps,
          }
    );
  }

  const ok = checks.every((c) => c.status !== 'FAIL');
  return {
    modelName: model.name,
    ok,
    level: explorationLevel,
    statesVisited: nodes.length,
    transitionsChecked,
    offModelStates,
    assumptions: model.assumptions ?? [],
    checks,
  };
}

export function formatReport(report: CheckReport): string {
  const lines: string[] = [
    `Model: ${report.modelName} (${report.level}, ${report.statesVisited} states, ${report.transitionsChecked} transitions)`,
  ];
  for (const c of report.checks) {
    lines.push(`  ${c.status.padEnd(4)} ${c.name} [${c.level}] — ${c.detail}`);
    if (c.steps && c.steps.length > 0) {
      lines.push(`       Steps: ${c.steps.join(' -> ')}`);
    }
  }
  if (report.assumptions.length > 0) {
    lines.push(`  Assumptions: ${report.assumptions.join('; ')}`);
  }
  return lines.join('\n');
}

export function assertModelHolds<S extends Record<string, unknown>>(
  model: PropertyModel<S>,
  options?: CheckOptions
): CheckReport {
  const report = checkModel(model, options);
  if (!report.ok) {
    throw new Error(`Property model failed:\n${formatReport(report)}`);
  }
  return report;
}
