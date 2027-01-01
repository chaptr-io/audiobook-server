#!/usr/bin/env bun
/**
 * Lightweight zero-dependency JS/TS mutation tester for Bun.
 *
 * Inspired by DeadInternetStudios/100x-engineer-skill's `lib/mutate.mjs`
 * (MIT License, Copyright (c) 2026 Dead Internet Studios).
 *
 * Runs entirely in isolated temporary copies of `server/` (with `node_modules`
 * symlinked) so the live working tree is never modified, even on SIGINT/SIGKILL.
 *
 * Usage:
 *   ./dev mutate <source-file> <test-file> [options]
 *
 * Options:
 *   --lines <start-end>   Restrict mutations to line range (1-indexed, inclusive)
 *   --max <N>             Max mutants to run (default: 80)
 *   --seed <N>            Deterministic sampling seed (default: 1)
 *   --timeout <sec>       Per-mutant timeout in seconds (default: 30)
 *   --jobs <N>            Parallel worker count (default: 2)
 *   --min <pct>           Exit non-zero if kill rate is below <pct> (0-100)
 *   --json                Emit machine-readable JSON summary
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

interface CliOptions {
  sourceRel: string;
  testRel: string;
  lines: { from: number; to: number } | null;
  max: number;
  seed: number;
  timeoutSec: number;
  jobs: number;
  minPct: number | null;
  json: boolean;
}

interface MutantCandidate {
  id: number;
  start: number;
  end: number;
  line: number;
  col: number;
  kind: string;
  original: string;
  replacement: string;
  lineText: string;
}

interface MutantResult {
  candidate: MutantCandidate;
  outcome: 'killed' | 'survived' | 'timeout';
  durationMs: number;
}

const SERVER_ROOT = path.resolve(import.meta.dir, '..');

function printUsage(): void {
  console.log(`Usage: ./dev mutate <source-file> <test-file> [options]

Examples:
  ./dev mutate src/lib/rate-limit.ts src/lib/rate-limit.test.ts
  ./dev mutate src/lib/path-safety.ts src/lib/path-safety.test.ts --max 40 --min 80
  ./dev mutate src/lib/rate-limit.ts tests/rate-limit-properties.test.ts --lines 20-90

Options:
  --lines <start-end>   Restrict mutations to line range (1-indexed, inclusive)
  --max <N>             Max mutants to evaluate (default: 80)
  --seed <N>            Deterministic sampling seed (default: 1)
  --timeout <sec>       Per-mutant timeout in seconds (default: 30)
  --jobs <N>            Parallel worker count (default: 2)
  --min <pct>           Fail if kill rate is below <pct> (0-100)
  --json                Output JSON report
  -h, --help            Show this help`);
}

function parseIntArg(flag: string, raw: string | undefined, min: number, max: number): number {
  if (raw === undefined || !/^\d+$/.test(raw)) {
    throw new Error(`${flag} expects an integer between ${min} and ${max}, got "${raw ?? ''}"`);
  }
  const n = Number(raw);
  if (n < min || n > max) {
    throw new Error(`${flag} must be between ${min} and ${max}, got ${n}`);
  }
  return n;
}

function parseArgs(argv: readonly string[]): CliOptions {
  const positional: string[] = [];
  let lines: { from: number; to: number } | null = null;
  let max = 80;
  let seed = 1;
  let timeoutSec = 30;
  let jobs = 2;
  let minPct: number | null = null;
  let json = false;

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === '-h' || arg === '--help') {
      printUsage();
      process.exit(0);
    } else if (arg === '--json') {
      json = true;
    } else if (arg === '--lines') {
      const val = argv[++i];
      const m = /^(\d+)-(\d+)$/.exec(val ?? '');
      if (!m) throw new Error(`--lines expects <start>-<end>, got "${val ?? ''}"`);
      const from = Number(m[1]);
      const to = Number(m[2]);
      if (from < 1 || from > to) throw new Error(`--lines invalid range "${val}"`);
      lines = { from, to };
    } else if (arg === '--max') {
      max = parseIntArg('--max', argv[++i], 1, 2000);
    } else if (arg === '--seed') {
      seed = parseIntArg('--seed', argv[++i], 0, 2_147_483_647);
    } else if (arg === '--timeout') {
      timeoutSec = parseIntArg('--timeout', argv[++i], 1, 600);
    } else if (arg === '--jobs') {
      jobs = parseIntArg('--jobs', argv[++i], 1, 16);
    } else if (arg === '--min') {
      minPct = parseIntArg('--min', argv[++i], 0, 100);
    } else if (arg.startsWith('-')) {
      throw new Error(`Unknown option: ${arg}`);
    } else {
      positional.push(arg);
    }
  }

  if (positional.length < 2) {
    printUsage();
    throw new Error('Expected <source-file> and <test-file> arguments.');
  }

  const normalizeRel = (p: string): string => {
    const stripped = p.replace(/^server\//, '');
    const resolved = path.resolve(SERVER_ROOT, stripped);
    const rel = path.relative(SERVER_ROOT, resolved);
    if (rel.startsWith('..') || path.isAbsolute(rel)) {
      throw new Error(`Path must be inside server/: ${p}`);
    }
    if (!fs.existsSync(resolved)) {
      throw new Error(`File not found: server/${rel}`);
    }
    return rel;
  };

  return {
    sourceRel: normalizeRel(positional[0]!),
    testRel: normalizeRel(positional[1]!),
    lines,
    max,
    seed,
    timeoutSec,
    jobs,
    minPct,
    json,
  };
}

// ---------------------------------------------------------------------------
// Token-aware JS/TS mutation scanner
// ---------------------------------------------------------------------------

const REGEX_AFTER_CHARS = '(,=:[!&|?{;>';

function computeLineStarts(source: string): number[] {
  const starts = [0];
  for (let i = 0; i < source.length; i++) {
    if (source[i] === '\n') starts.push(i + 1);
  }
  return starts;
}

function offsetToLineCol(
  lineStarts: readonly number[],
  offset: number
): { line: number; col: number } {
  let lo = 0;
  let hi = lineStarts.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (lineStarts[mid]! <= offset) lo = mid;
    else hi = mid - 1;
  }
  return { line: lo + 1, col: offset - lineStarts[lo]! + 1 };
}

function skipString(source: string, at: number): number {
  const quote = source[at];
  let j = at + 1;
  while (j < source.length && source[j] !== quote && source[j] !== '\n') {
    j += source[j] === '\\' ? 2 : 1;
  }
  return Math.min(source[j] === quote ? j + 1 : j, source.length);
}

function skipRegex(source: string, at: number): number {
  let j = at + 1;
  let inClass = false;
  while (j < source.length) {
    const c = source[j];
    if (c === '\n') return at;
    if (c === '\\') {
      j += 2;
      continue;
    }
    if (c === '[') inClass = true;
    else if (c === ']') inClass = false;
    else if (c === '/' && !inClass) {
      j++;
      while (j < source.length && /[a-z]/i.test(source[j]!)) j++;
      return j;
    }
    j++;
  }
  return at;
}

function skipTemplate(source: string, at: number): number {
  let j = at + 1;
  while (j < source.length) {
    const c = source[j];
    if (c === '\\') {
      j += 2;
      continue;
    }
    if (c === '`') return j + 1;
    if (c === '$' && source[j + 1] === '{') {
      let depth = 1;
      j += 2;
      while (j < source.length && depth > 0) {
        const ch = source[j];
        if (ch === "'" || ch === '"') {
          j = skipString(source, j);
          continue;
        }
        if (ch === '`') {
          j = skipTemplate(source, j);
          continue;
        }
        if (ch === '{') depth++;
        else if (ch === '}') depth--;
        j++;
      }
      continue;
    }
    j++;
  }
  return source.length;
}

function isTypeOnlyLine(lineText: string): boolean {
  const trimmed = lineText.trim();
  return (
    trimmed.startsWith('import ') ||
    trimmed.startsWith('export type ') ||
    trimmed.startsWith('export interface ') ||
    trimmed.startsWith('interface ') ||
    trimmed.startsWith('type ')
  );
}

const OP_MUTATIONS: ReadonlyArray<{ op: string; replacements: readonly [string, string][] }> = [
  { op: '===', replacements: [['!==', 'strict-eq']] },
  { op: '!==', replacements: [['===', 'strict-neq']] },
  {
    op: '<=',
    replacements: [
      ['<', 'lte-to-lt'],
      ['>', 'lte-to-gt'],
    ],
  },
  {
    op: '>=',
    replacements: [
      ['>', 'gte-to-gt'],
      ['<', 'gte-to-lt'],
    ],
  },
  { op: '&&', replacements: [['||', 'and-to-or']] },
  { op: '||', replacements: [['&&', 'or-to-and']] },
  { op: '==', replacements: [['!=', 'eq-to-neq']] },
  { op: '!=', replacements: [['==', 'neq-to-eq']] },
  { op: '+=', replacements: [['-=', 'add-assign']] },
  { op: '-=', replacements: [['+=', 'sub-assign']] },
  {
    op: '<',
    replacements: [
      ['<=', 'lt-to-lte'],
      ['>=', 'lt-to-gte'],
    ],
  },
  {
    op: '>',
    replacements: [
      ['>=', 'gt-to-gte'],
      ['<=', 'gt-to-lte'],
    ],
  },
  { op: '+', replacements: [['-', 'add-to-sub']] },
  { op: '-', replacements: [['+', 'sub-to-add']] },
  { op: '*', replacements: [['/', 'mul-to-div']] },
];

function collectCandidates(
  source: string,
  lineFilter: { from: number; to: number } | null
): { candidates: MutantCandidate[]; skippedSyntax: number } {
  const lineStarts = computeLineStarts(source);
  const allLines = source.split('\n');
  const transpiler = new Bun.Transpiler({ loader: 'ts' });
  const raw: Omit<MutantCandidate, 'id'>[] = [];

  let i = 0;
  let lastNonSpace = '';

  const pushIfInRange = (
    start: number,
    end: number,
    kind: string,
    original: string,
    replacement: string
  ): void => {
    const { line, col } = offsetToLineCol(lineStarts, start);
    if (lineFilter && (line < lineFilter.from || line > lineFilter.to)) return;
    const lineText = allLines[line - 1] ?? '';
    if (isTypeOnlyLine(lineText)) return;
    raw.push({ start, end, line, col, kind, original, replacement, lineText: lineText.trim() });
  };

  while (i < source.length) {
    const c = source[i]!;
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') {
      i++;
      continue;
    }
    if (c === "'" || c === '"') {
      i = skipString(source, i);
      lastNonSpace = c;
      continue;
    }
    if (c === '`') {
      i = skipTemplate(source, i);
      lastNonSpace = '`';
      continue;
    }
    if (c === '/' && source[i + 1] === '/') {
      while (i < source.length && source[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && source[i + 1] === '*') {
      const end = source.indexOf('*/', i + 2);
      i = end === -1 ? source.length : end + 2;
      continue;
    }
    if (c === '/' && (lastNonSpace === '' || REGEX_AFTER_CHARS.includes(lastNonSpace))) {
      const end = skipRegex(source, i);
      if (end > i) {
        i = end;
        lastNonSpace = ')';
        continue;
      }
    }

    // Skip arrows `=>`, increment/decrement `++`/`--`, spread `...`, optional chaining `?.`
    const two = source.slice(i, i + 2);
    const three = source.slice(i, i + 3);
    if (three === '...' || three === '>>>') {
      i += 3;
      lastNonSpace = '.';
      continue;
    }
    if (
      two === '=>' ||
      two === '++' ||
      two === '--' ||
      two === '??' ||
      two === '?.' ||
      two === '<<' ||
      two === '>>' ||
      two === '**'
    ) {
      i += 2;
      lastNonSpace = two[1]!;
      continue;
    }

    // Identifier / keyword (`true` / `false`)
    if (/[A-Za-z_$]/.test(c)) {
      let j = i + 1;
      while (j < source.length && /[A-Za-z0-9_$]/.test(source[j]!)) j++;
      const word = source.slice(i, j);
      if (word === 'true') {
        pushIfInRange(i, j, 'bool-literal', 'true', 'false');
      } else if (word === 'false') {
        pushIfInRange(i, j, 'bool-literal', 'false', 'true');
      }
      lastNonSpace = word[word.length - 1]!;
      i = j;
      continue;
    }

    // Standalone integer boundary literals `0` <-> `1`
    if (/[0-9]/.test(c)) {
      let j = i + 1;
      while (j < source.length && /[0-9a-fA-FxXoObB._eEn]/.test(source[j]!)) j++;
      const numText = source.slice(i, j);
      if (numText === '0' && lastNonSpace !== '.') {
        pushIfInRange(i, j, 'boundary-0-to-1', '0', '1');
      } else if (numText === '1' && lastNonSpace !== '.') {
        pushIfInRange(i, j, 'boundary-1-to-0', '1', '0');
      }
      lastNonSpace = numText[numText.length - 1]!;
      i = j;
      continue;
    }

    // Unary `!` negation (not `!=` or `!==`, and not TS non-null assertion `foo!.bar`)
    if (c === '!' && source[i + 1] !== '=' && /[A-Za-z_$(]/.test(source[i + 1] ?? '')) {
      const prevIsIdent = /[A-Za-z0-9_$\])]/.test(lastNonSpace);
      if (!prevIsIdent) {
        pushIfInRange(i, i + 1, 'remove-not', '!', '');
      }
      lastNonSpace = '!';
      i++;
      continue;
    }

    // Operators (longest match first because OP_MUTATIONS is ordered longest-first)
    let matchedOp = false;
    for (const entry of OP_MUTATIONS) {
      if (source.startsWith(entry.op, i)) {
        // Avoid mutating unary `-x` or `+x` or TypeScript generic `<T>`
        const isUnarySign =
          (entry.op === '+' || entry.op === '-') &&
          (lastNonSpace === '' || REGEX_AFTER_CHARS.includes(lastNonSpace));
        const looksLikeGeneric =
          (entry.op === '<' || entry.op === '>') &&
          /[A-Za-z0-9_$]/.test(lastNonSpace) &&
          /[A-Za-z_$]/.test(source[i + 1] ?? '');

        if (!isUnarySign && !looksLikeGeneric) {
          for (const [rep, kind] of entry.replacements) {
            pushIfInRange(i, i + entry.op.length, kind, entry.op, rep);
          }
        }
        lastNonSpace = entry.op[entry.op.length - 1]!;
        i += entry.op.length;
        matchedOp = true;
        break;
      }
    }
    if (matchedOp) continue;

    lastNonSpace = c;
    i++;
  }

  // Filter out any mutation that doesn't parse cleanly as TypeScript
  const valid: MutantCandidate[] = [];
  let skippedSyntax = 0;
  for (const cand of raw) {
    const mutated = source.slice(0, cand.start) + cand.replacement + source.slice(cand.end);
    try {
      transpiler.transformSync(mutated);
      valid.push({ ...cand, id: valid.length + 1 });
    } catch {
      skippedSyntax++;
    }
  }

  return { candidates: valid, skippedSyntax };
}

function deterministicSample<T>(items: readonly T[], max: number, seed: number): T[] {
  if (items.length <= max) return [...items];
  const copy = [...items];
  let s = seed >>> 0 || 1;
  const nextRand = (): number => {
    s = (s * 1_664_525 + 1_013_904_223) >>> 0;
    return s / 0x1_0000_0000;
  };
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy.slice(0, max);
}

// ---------------------------------------------------------------------------
// Isolated temp workspace & Bun test runner
// ---------------------------------------------------------------------------

function createWorkerWorkspace(workerId: number): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `audiobook-mutate-w${workerId}-`));
  fs.cpSync(path.join(SERVER_ROOT, 'src'), path.join(dir, 'src'), { recursive: true });
  fs.cpSync(path.join(SERVER_ROOT, 'tests'), path.join(dir, 'tests'), { recursive: true });
  fs.copyFileSync(path.join(SERVER_ROOT, 'package.json'), path.join(dir, 'package.json'));
  fs.copyFileSync(path.join(SERVER_ROOT, 'tsconfig.json'), path.join(dir, 'tsconfig.json'));
  fs.symlinkSync(path.join(SERVER_ROOT, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  return dir;
}

async function runTestFile(
  cwd: string,
  testRel: string,
  timeoutSec: number
): Promise<{ exitCode: number | null; timedOut: boolean; durationMs: number; output: string }> {
  const start = performance.now();
  const proc = Bun.spawn(['bun', 'test', testRel], {
    cwd,
    stdout: 'pipe',
    stderr: 'pipe',
    env: { ...process.env, NODE_ENV: 'test' },
  });

  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    proc.kill('SIGKILL');
  }, timeoutSec * 1000);

  const [exitCode, stdoutText, stderrText] = await Promise.all([
    proc.exited,
    new Response(proc.stdout).text(),
    new Response(proc.stderr).text(),
  ]);
  clearTimeout(timer);

  return {
    exitCode,
    timedOut,
    durationMs: Math.round(performance.now() - start),
    output: `${stdoutText}\n${stderrText}`.trim(),
  };
}

async function main(): Promise<void> {
  const opts = parseArgs(process.argv.slice(2));
  const sourcePath = path.join(SERVER_ROOT, opts.sourceRel);
  const originalSource = fs.readFileSync(sourcePath, 'utf8');

  const { candidates, skippedSyntax } = collectCandidates(originalSource, opts.lines);
  if (candidates.length === 0) {
    console.error(`No mutation candidates found in server/${opts.sourceRel}`);
    process.exit(2);
  }

  const selected = deterministicSample(candidates, opts.max, opts.seed);
  const workerCount = Math.min(opts.jobs, selected.length);
  const workspaces: string[] = [];

  const cleanup = (): void => {
    for (const dir of workspaces) {
      try {
        fs.rmSync(dir, { recursive: true, force: true });
      } catch {
        // best-effort cleanup
      }
    }
  };
  process.on('exit', cleanup);
  process.on('SIGINT', () => {
    cleanup();
    process.exit(130);
  });
  process.on('SIGTERM', () => {
    cleanup();
    process.exit(143);
  });

  try {
    for (let w = 0; w < workerCount; w++) {
      workspaces.push(createWorkerWorkspace(w));
    }

    if (!opts.json) {
      console.log(
        `Mutating server/${opts.sourceRel} against server/${opts.testRel} (${selected.length}/${candidates.length} candidates, ${skippedSyntax} syntax-skipped, ${workerCount} worker(s))`
      );
    }

    // 1. Verify baseline passes in isolated copy
    const baseline = await runTestFile(workspaces[0]!, opts.testRel, opts.timeoutSec);
    if (baseline.timedOut || baseline.exitCode !== 0) {
      console.error(
        `Baseline test failed (exit=${baseline.exitCode}, timedOut=${baseline.timedOut}). Fix tests before mutating:\n${baseline.output}`
      );
      process.exit(2);
    }
    if (!opts.json) {
      console.log(`Baseline passed in ${baseline.durationMs}ms.`);
    }

    // 2. Run mutants across worker pool
    const results: MutantResult[] = [];
    let cursor = 0;

    const workerLoop = async (workerDir: string): Promise<void> => {
      const targetFile = path.join(workerDir, opts.sourceRel);
      while (true) {
        const idx = cursor++;
        if (idx >= selected.length) break;
        const cand = selected[idx]!;
        const mutated =
          originalSource.slice(0, cand.start) + cand.replacement + originalSource.slice(cand.end);
        fs.writeFileSync(targetFile, mutated, 'utf8');
        const run = await runTestFile(workerDir, opts.testRel, opts.timeoutSec);
        fs.writeFileSync(targetFile, originalSource, 'utf8');

        const outcome: MutantResult['outcome'] = run.timedOut
          ? 'timeout'
          : run.exitCode !== 0
            ? 'killed'
            : 'survived';
        results.push({ candidate: cand, outcome, durationMs: run.durationMs });
      }
    };

    await Promise.all(workspaces.map((dir) => workerLoop(dir)));

    // 3. Summarize results
    const killed = results.filter((r) => r.outcome === 'killed').length;
    const timedOut = results.filter((r) => r.outcome === 'timeout').length;
    const survived = results
      .filter((r) => r.outcome === 'survived')
      .sort((a, b) => a.candidate.line - b.candidate.line || a.candidate.col - b.candidate.col);
    const total = results.length;
    const detected = killed + timedOut;
    const scorePct = total === 0 ? 100 : Math.round((detected / total) * 1000) / 10;

    if (opts.json) {
      console.log(
        JSON.stringify(
          {
            source: `server/${opts.sourceRel}`,
            test: `server/${opts.testRel}`,
            baselineMs: baseline.durationMs,
            candidatesTotal: candidates.length,
            candidatesRun: total,
            skippedSyntax,
            killed,
            timedOut,
            survived: survived.length,
            scorePct,
            survivors: survived.map((s) => ({
              line: s.candidate.line,
              col: s.candidate.col,
              kind: s.candidate.kind,
              original: s.candidate.original,
              replacement: s.candidate.replacement,
              lineText: s.candidate.lineText,
            })),
          },
          null,
          2
        )
      );
    } else {
      console.log(
        `\nResult: ${detected}/${total} caught (${scorePct}%) — ${killed} killed, ${timedOut} timeout, ${survived.length} survived`
      );
      if (survived.length > 0) {
        console.log('\nSurviving mutants:');
        for (const s of survived) {
          const c = s.candidate;
          console.log(
            `  server/${opts.sourceRel}:${c.line}:${c.col}  [${c.kind}]  ${JSON.stringify(c.original)} -> ${JSON.stringify(c.replacement)}`
          );
          console.log(`    ${c.lineText}`);
        }
      }
    }

    if (opts.minPct !== null && scorePct < opts.minPct) {
      console.error(`\nMutation score ${scorePct}% is below --min ${opts.minPct}%.`);
      process.exit(1);
    }
  } finally {
    cleanup();
  }
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(2);
});
