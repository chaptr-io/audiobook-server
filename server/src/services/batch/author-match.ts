import type { AudnexusAuthorMatch } from '../../lib/audible';
import { tokenizeForMatch } from '../../lib/audible-match';
import { normalizeForMatch } from '../../lib/path-metadata';

export function scoreAuthorNameExactness(authorName: string, candidateName: string): number {
  const normA = normalizeForMatch(authorName);
  const normB = normalizeForMatch(candidateName);
  if (!normA || !normB) return 0;
  if (normA === normB) return 1;

  // Compare with whitespace removed too (handles "J.R.R. Tolkien" vs "J. R. R. Tolkien")
  const compactA = normA.replace(/\s+/g, '');
  const compactB = normB.replace(/\s+/g, '');
  if (compactA === compactB) return 0.96;

  const tokensA = tokenizeForMatch(authorName);
  const tokensB = tokenizeForMatch(candidateName);
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let overlap = 0;
  for (const tok of tokensA) {
    if (tokensB.has(tok)) overlap++;
  }
  const dice = (2 * overlap) / (tokensA.size + tokensB.size);
  return dice;
}

export function pickBestAudnexusAuthorMatch(
  authorName: string,
  candidates: AudnexusAuthorMatch[],
  needImage: boolean,
  needBio: boolean
): AudnexusAuthorMatch | null {
  if (candidates.length === 0) return null;

  let best: AudnexusAuthorMatch | null = null;
  let bestExactTier = false;
  let bestScore = 0;

  for (const cand of candidates) {
    const nameScore = scoreAuthorNameExactness(authorName, cand.name);
    if (nameScore < 0.72) continue;

    const isExactTier = nameScore >= 0.96;
    let bonus = 0;
    if (needImage && cand.imageUrl) bonus += 0.08;
    if (needBio && cand.description) bonus += 0.04;
    const total = nameScore + bonus;

    // Never allow a photo/bio bonus on a partial name match to beat an exact name match
    if (isExactTier && !bestExactTier) {
      bestExactTier = true;
      bestScore = total;
      best = cand;
    } else if (isExactTier === bestExactTier && total > bestScore) {
      bestScore = total;
      best = cand;
    }
  }

  return best;
}
