import type { AudioIdentifyResult } from '../types/api';

function cleanParsedField(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const cleaned = raw
    .replace(/^[\s,.:;—–-]+|[\s,.:;—–-]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.length >= 2 ? cleaned : null;
}

function splitPersonNames(raw: string | null | undefined): string[] {
  if (!raw) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  const parts = raw
    .replace(/\band\s+a\s+full\s+cast\b/gi, ', Full Cast')
    .split(/\s*(?:,|;|&|\band\b)\s*/i)
    .map((p) => cleanParsedField(p))
    .filter((p): p is string => p !== null && p.length <= 60);
  for (const part of parts) {
    const key = part.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      out.push(part);
    }
  }
  return out;
}

/**
 * Parses a saved audiobook intro/outro transcript into an `AudioIdentifyResult`
 * so the UI can display all standard detected chips, search, apply, and preserve
 * controls without re-querying Gemini or Whisper.
 */
export function parseSavedAudioTranscript(transcript: string): AudioIdentifyResult {
  const normalized = transcript.replace(/\s+/g, ' ').trim();

  let title: string | null = null;
  let subtitle: string | null = null;
  let authors: string[] = [];
  let narrators: string[] = [];
  let series: string | null = null;
  let seriesIndex: string | null = null;
  let publisher: string | null = null;
  let publishedYear: number | null = null;
  let abridged: boolean | null = null;
  let dramatized: boolean | null = null;

  if (normalized) {
    if (
      /\b(?:graphic\s*audio|a\s+movie\s+in\s+your\s+mind|dramatized\s+adaptation|full[\s-]*cast\s+(?:production|recording|audio))\b/i.test(
        normalized
      )
    ) {
      dramatized = true;
    }

    if (/\bunabridged\b/i.test(normalized)) {
      abridged = false;
    } else if (/\babridged\b/i.test(normalized)) {
      abridged = true;
    }

    // Publisher via "<Publisher> presents" / "This is Audible." / "published/produced by <Publisher>"
    const presentsMatch = normalized.match(
      /(?:^|[.!?]\s+)(?:this\s+is\s+)?([A-Z][A-Za-z0-9&'.\s]{1,40}?)\s+presents\b/
    );
    if (presentsMatch?.[1]) {
      const pub = cleanParsedField(presentsMatch[1]);
      if (pub && pub.split(/\s+/).length <= 4) {
        publisher = pub;
      }
    }
    if (!publisher) {
      const pubByMatch = normalized.match(
        /\b(?:published|produced)\s+by\s+([A-Z][A-Za-z0-9&'.\s]{1,45}?)(?=[.,;!?]|\s+(?:in|copyright|\d{4}|all\s+rights|and\s+(?:directed|produced|published))\b|$)/i
      );
      if (pubByMatch?.[1]) {
        publisher = cleanParsedField(pubByMatch[1]);
      }
    }
    if (!publisher && /\bthis\s+is\s+audible\b/i.test(normalized)) {
      publisher = 'Audible';
    }

    const yearMatch = normalized.match(
      /\b(?:copyright|©|℗|published\s+in)\s*(?:©\s*)?(19\d{2}|20\d{2})\b/i
    );
    if (yearMatch?.[1]) {
      publishedYear = Number.parseInt(yearMatch[1], 10);
    }

    // Narrator: stop before "and directed by" / "directed by" / copyright / punctuation
    const narratorMatch = normalized.match(
      /\b(?:[Nn]arrated|[Rr]ead|[Pp]erformed)\s+by\s+([A-Z][A-Za-z.'\-\s,&]+?)(?=[.,;!?]|\s+(?:and\s+directed\s+by|directed\s+by|copyright|published|produced|unabridged|abridged|chapter|prologue|book\s+\d|part\s+\d|this\s+audiobook|audible|all\s+rights)\b|$)/
    );
    if (narratorMatch?.[1]) {
      narrators = splitPersonNames(narratorMatch[1]);
    }

    const writtenByMatch = normalized.match(
      /\bwritten\s+by\s+([A-Z][A-Za-z.'\-\s,&]+?)(?=[.,;!?]|\s+(?:narrated|read|performed|copyright|published|unabridged|abridged|book\s+\d|part\s+\d)\b|$)/
    );
    if (writtenByMatch?.[1]) {
      authors = splitPersonNames(writtenByMatch[1]);
    }

    const presentsTitleAuthor = normalized.match(
      /\bpresents(?:\s+the\s+unabridged\s+(?:audiobook\s+)?(?:edition\s+of)?)?[:,]?\s+(.+?)(?<!\b(?:narrated|read|performed|directed|published|produced))[,.]?\s+(?:written\s+)?by\s+([A-Z][A-Za-z.'\-\s,&]+?)(?=[.,;!?]|\s+(?:narrated|read|performed|copyright|published|unabridged|abridged)\b|$)/i
    );
    if (presentsTitleAuthor?.[1]) {
      title = cleanParsedField(presentsTitleAuthor[1]);
      if (authors.length === 0 && presentsTitleAuthor[2]) {
        authors = splitPersonNames(presentsTitleAuthor[2]);
      }
    }

    if (!title) {
      const presentsTitleNarrator = normalized.match(
        /\bpresents(?:\s+the\s+unabridged\s+(?:audiobook\s+)?(?:edition\s+of)?)?[:,]?\s+(.+?)[,.]?\s+(?:narrated|read|performed)\s+by\b/i
      );
      if (presentsTitleNarrator?.[1]) {
        title = cleanParsedField(presentsTitleNarrator[1]);
      }
    }

    if (!title) {
      const genericTitleAuthor = normalized.match(
        /(?:^|[.!?]\s+)(?:this\s+is\s+)?([A-Z][^.,;!?]{1,90}?)(?<!\b(?:narrated|read|performed|directed|published|produced))[,.]?\s+(?:written\s+)?by\s+([A-Z][A-Za-z.'\-\s,&]+?)(?=[.,;!?]|\s+(?:narrated|read|performed|copyright|published|unabridged|abridged)\b|$)/
      );
      if (genericTitleAuthor?.[1]) {
        const candidateTitle = cleanParsedField(
          genericTitleAuthor[1]
            .replace(/^(?:audible|recorded books|graphicaudio)\s+presents[:,]?\s*/i, '')
            .replace(/^this\s+is\s+/i, '')
        );
        if (
          candidateTitle &&
          !/^(?:audible|recorded books|copyright|this\s+audiobook|this\s+unabridged)/i.test(
            candidateTitle
          )
        ) {
          title = candidateTitle;
        }
        if (authors.length === 0 && genericTitleAuthor[2]) {
          authors = splitPersonNames(genericTitleAuthor[2]);
        }
      }
    }

    const bookOfMatch = normalized.match(
      /\bbook\s+(\d+(?:\.\d+)?|one|two|three|four|five|six|seven|eight|nine|ten)\s+(?:of|in)\s+(?:the\s+)?([A-Z][A-Za-z0-9'\-\s]{2,50}?)(?=[.,;!?]|\s+(?:by|written|narrated|read|performed)\b|$)/i
    );
    if (bookOfMatch?.[1] && bookOfMatch[2]) {
      const wordMap: Record<string, string> = {
        one: '1',
        two: '2',
        three: '3',
        four: '4',
        five: '5',
        six: '6',
        seven: '7',
        eight: '8',
        nine: '9',
        ten: '10',
      };
      const rawSeq = bookOfMatch[1].toLowerCase();
      seriesIndex = wordMap[rawSeq] ?? rawSeq;
      series = cleanParsedField(bookOfMatch[2].replace(/\s+series$/i, ''));
    }

    if (title && title.includes(':')) {
      const idx = title.indexOf(':');
      const left = cleanParsedField(title.slice(0, idx));
      const right = cleanParsedField(title.slice(idx + 1));
      if (left && right) {
        title = left;
        subtitle = right;
      }
    }
  }

  return {
    provider: 'openai_compatible',
    model: 'saved-transcript',
    title,
    subtitle,
    authors,
    narrators,
    series,
    seriesIndex,
    publisher,
    publishedYear,
    abridged,
    dramatized,
    transcript: normalized,
    elapsedMs: 0,
  };
}
