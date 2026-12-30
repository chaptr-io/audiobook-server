import type { InboxRoutingRule } from '../types/api';
import { sanitizeRoutingRules } from '../components/shared/SmartRoutingRulesEditor';

/** Compare two string arrays in order (after trimming each element). */
export function areStringListsEqual(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if ((a[i] ?? '').trim() !== (b[i] ?? '').trim()) return false;
  }
  return true;
}

/** Compare two string collections as order-insensitive sets of non-empty trimmed values. */
export function areStringSetsEqual(a: readonly string[], b: readonly string[]): boolean {
  const setA = new Set(a.map((v) => v.trim()).filter(Boolean));
  const setB = new Set(b.map((v) => v.trim()).filter(Boolean));
  if (setA.size !== setB.size) return false;
  for (const val of setA) {
    if (!setB.has(val)) return false;
  }
  return true;
}

/** Compare two lists of inbox smart routing rules after sanitization (order-sensitive). */
export function areRoutingRulesEqual(a: InboxRoutingRule[], b: InboxRoutingRule[]): boolean {
  const normalizedA = sanitizeRoutingRules(a);
  const normalizedB = sanitizeRoutingRules(b);
  if (normalizedA.length !== normalizedB.length) return false;
  return normalizedA.every((rule, i) => {
    const other = normalizedB[i];
    return (
      other !== undefined &&
      rule.libraryId === other.libraryId &&
      rule.field === other.field &&
      rule.pattern === other.pattern &&
      rule.enabled === other.enabled
    );
  });
}
