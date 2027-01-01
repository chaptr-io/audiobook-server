export const PATH_AUDIO_EXTENSIONS = new Set([
  '.mp3',
  '.m4b',
  '.m4a',
  '.mp4',
  '.ogg',
  '.opus',
  '.flac',
  '.wav',
]);

export const WORD_NUMBERS: Record<string, string> = {
  zero: '0',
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
  eleven: '11',
  twelve: '12',
  thirteen: '13',
  fourteen: '14',
  fifteen: '15',
  sixteen: '16',
  seventeen: '17',
  eighteen: '18',
  nineteen: '19',
  twenty: '20',
  first: '1',
  second: '2',
  third: '3',
  fourth: '4',
  fifth: '5',
  sixth: '6',
  seventh: '7',
  eighth: '8',
  ninth: '9',
  tenth: '10',
  eleventh: '11',
  twelfth: '12',
};

export const ROMAN_NUMERALS: Record<string, string> = {
  I: '1',
  II: '2',
  III: '3',
  IV: '4',
  V: '5',
  VI: '6',
  VII: '7',
  VIII: '8',
  IX: '9',
  X: '10',
  XI: '11',
  XII: '12',
  XIII: '13',
  XIV: '14',
  XV: '15',
  XVI: '16',
  XVII: '17',
  XVIII: '18',
  XIX: '19',
  XX: '20',
};

export const AUTHOR_ROLE_SUFFIX_PATTERN =
  /\s*(?:-|–|—|,|:|\()\s*(?:translators?|translated\s+by|trans\.|illustrators?|illustrated\s+by|editors?|edited\s+by|foreword(?:\s+by)?|afterword(?:\s+by)?|introduction(?:\s+by)?|narrators?|narrated\s+by|adapters?|adapted\s+by|compilers?|compiled\s+by|contributor)\)?\s*$/i;

export const PLACEHOLDER_AUTHOR_PATTERN =
  /^(?:unknown(?:\s+(?:author|artist))?|various(?:\s+(?:authors|artists))?|none|n\/a|anonymous|tbd|audiobooks?)$/i;

/**
 * Audio studios, publishers, and production houses frequently stuffed into `artist` / `album_artist`
 * tags (e.g. GraphicAudio rips). When a real author is available from the folder path, these
 * should be demoted to narrator/publisher rather than treated as the book's author.
 */
export const STUDIO_OR_PUBLISHER_AUTHOR_PATTERN =
  /^(?:graphic\s*aud(?:io|o)|full\s*cast(?:\s+audio)?|audible(?:\s+(?:studios|originals))?|bbc\s*(?:radio|audio|worldwide)|podium\s*(?:audio|publishing)|soundbooth\s*theater|tantor\s*(?:audio|media)|recorded\s*books|blackstone\s*(?:audio|publishing)|brilliance\s*(?:audio|publishing)|macmillan\s*audio|penguin\s*(?:random\s*house\s*)?audio|harper\s*audio|simon\s*&?\s*schuster\s*audio|hachette\s*audio|dreamscape\s*media|oasis\s*audio|highbridge\s*audio|bolinda\s*audio|wavesound|w\.?\s*f\.?\s*howes)$/i;

export const PLACEHOLDER_TITLE_PATTERN =
  /^(?:unknown(?:\s+(?:title|album|book))?|untitled|audiobooks?|none|n\/a|tbd|(?:audio\s+)?(?:track|trk|chapter|ch\.?|chap\.?|part|pt\.?|cd|disc|disk|file|segment|side)\s*[-–_.:#]?\s*\d+(?:\s*(?:of|\/)\s*\d+)?|\d+)$/i;

/** Internal SKU/release or series-abbreviated codes (e.g. "STORMLIGHT0201", "MISTBORN0301", "DW10") used as track titles. */
export const CODE_TITLE_TAG_PATTERN = /^(?:[A-Z]{4,}\d{3,}|[A-Z]{2,4}\d{1,3})$/;

export const GENERIC_BUCKET_FOLDERS = new Set([
  'audiobooks',
  'audiobook',
  'books',
  'book',
  'library',
  'media',
  'audio',
  'fiction',
  'nonfiction',
  'non-fiction',
  'fantasy',
  'scifi',
  'sci-fi',
  'science fiction',
  'litrpg',
  'progression',
  'progression fantasy',
  'mystery',
  'thriller',
  'romance',
  'horror',
  'history',
  'biography',
  'series',
  'standalone',
  'standalones',
  'unsorted',
  'incoming',
  'new',
  'misc',
  'graphic audio',
  'graphicaudio',
  'full cast',
  'full cast audio',
  'dramatized',
  'dramatized adaptation',
  'unabridged',
  'abridged',
  'm4b',
  'mp3',
  'epub',
  'ebook',
  'ebooks',
  'pdf',
  'mobi',
  'azw3',
  'cbz',
  'fb2',
]);

export const SERIES_FOLDER_SUFFIX_REGEX =
  /\b(?:series|trilogy|saga|chronicles|cycle|quartet|duology|collection)\s*$/i;

export const GENERIC_TRACK_STEM_REGEX =
  /^(?:(?:part|pt\.?|cd|disc|disk|track|trk|chapter|ch\.?|chap\.?|section|sec\.?|file|segment|seg\.?|side)\s*[-–_.:#]?\s*\d+(?:\s*(?:of|\/)\s*\d+)?|\d+(?:\s*(?:of|\/)\s*\d+)?|\d+\s*[-–_.:)]+\s*(?:part|pt\.?|cd|disc|disk|track|trk|chapter|ch\.?|chap\.?|prologue|epilogue|intro|introduction|outro|opening|closing|credits)\b.*|cd\s*\d+\s*[-–_.:]+\s*\d+)$/i;

export const DISC_FOLDER_REGEX = /^(?:cd|disc|disk|part)\s*\d+$/i;

export const NOISE_BRACKET_TAG_REGEX =
  /\s*[([]\s*(?:unabridged|abridged|audiobook|audio\s*edition|m4b|mp3|m4a|flac|opus|ogg|\d+\s*kbps|complete\s+unabridged|retail|audible)\s*[)\]]/gi;

export const ABRIDGED_TAG_REGEX = /[([]\s*abridged\s*[)\]]/i;
export const UNABRIDGED_TAG_REGEX = /[([]\s*(?:complete\s+)?unabridged\s*[)\]]/i;

export const TRAILING_YEAR_BRACKET_REGEX = /\s*[([]\s*((?:19|20)\d{2})\s*[)\]]\s*$/;
export const LEADING_YEAR_BRACKET_REGEX =
  /^\s*[([]\s*((?:19|20)\d{2})\s*[)\]]\s*(?:[-–—]\s*)?(.+)$/;
export const LEADING_YEAR_DASH_REGEX = /^\s*((?:19|20)\d{2})\s+[-–—]\s+(.+)$/;

export const EMBEDDED_BRACKET_ASIN_REGEX = /[([{]\s*(?:ASIN[\s.:_-]+)?(B0[A-Z0-9]{8})\s*[)\]}]/i;
export const EMBEDDED_LABELED_ASIN_REGEX = /\bASIN[\s.:_-]+([A-Z0-9]{10})\b/i;

export const CURLY_NARRATOR_REGEX = /\{([^{}]+)\}/g;
export const PAREN_NARRATOR_REGEX = /\s*[([]\s*(?:narrated|read)\s+by\s+([^()[\]]+?)\s*[)\]]/gi;

export const EXPLICIT_PRIMARY_SEQ_RANGE_REGEX =
  /(?:\b(?:books?|bk\.?|episodes?|ep\.?|vols?\.?|volumes?|tomes?)\s*#?\s*|#\s*)(\d+(?:\.\d+)?)\s*(?:-|–|—|to|&)\s*(\d+(?:\.\d+)?)\b/i;

export const EXPLICIT_PART_SEQ_RANGE_REGEX =
  /\b(?:parts?|pts?\.?)\s*#?\s*(\d+(?:\.\d+)?)\s*(?:-|–|—|to|&)\s*(\d+(?:\.\d+)?)\b/i;

export const EXPLICIT_PRIMARY_SEQ_NUM_REGEX =
  /(?:\b(?:book|bk\.?|episode|ep\.?|vol\.?|volume|tome|no\.?|number)\s*#?\s*|#\s*)(\d+(?:\.\d+)?)\b/i;

export const EXPLICIT_PART_SEQ_NUM_REGEX = /\b(?:part|pt\.?)\s*#?\s*(\d+(?:\.\d+)?)\b/i;

export const EXPLICIT_PRIMARY_SEQ_WORD_REGEX =
  /\b(?:book|bk\.?|episode|ep\.?|vol\.?|volume|tome)\s+(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/i;

export const EXPLICIT_PART_SEQ_WORD_REGEX =
  /\b(?:part|pt\.?)\s+(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty)\b/i;

export const EXPLICIT_PRIMARY_ORDINAL_BOOK_REGEX =
  /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)\s+(?:book|episode|volume|installment)\b/i;

export const EXPLICIT_PART_ORDINAL_BOOK_REGEX =
  /\b(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth)\s+part\b/i;

export const EXPLICIT_PRIMARY_SEQ_ROMAN_MULTI_REGEX =
  /\b(?:[Bb]ook|[Ee]pisode|[Vv]ol\.?|[Vv]olume|[Tt]ome)\s+(XX|XIX|XVIII|XVII|XVI|XV|XIV|XIII|XII|XI|X|IX|VIII|VII|VI|V|IV|III|II)(?=$|[\s:,\-–—)\]])/;

export const EXPLICIT_PART_SEQ_ROMAN_MULTI_REGEX =
  /\b[Pp]art\s+(XX|XIX|XVIII|XVII|XVI|XV|XIV|XIII|XII|XI|X|IX|VIII|VII|VI|V|IV|III|II)(?=$|[\s:,\-–—)\]])/;

export const EXPLICIT_PRIMARY_SEQ_ROMAN_ONE_REGEX =
  /\b(?:[Bb]ook|[Ee]pisode|[Vv]ol\.?|[Vv]olume|[Tt]ome)\s+(I)(?=$|\s*[:,\-–—)\]]|\s+(?:of|in)\b)/;

export const EXPLICIT_PART_SEQ_ROMAN_ONE_REGEX =
  /\b[Pp]art\s+(I)(?=$|\s*[:,\-–—)\]]|\s+(?:of|in)\b)/;

export type PathSequenceStrength = 'strong' | 'weak';

export interface PathMetadataCues {
  asin: string | null;
  parentFolder: string | null;
  ancestorFolders: string[];
  filenameTitle: string | null;
  filenameAuthor: string | null;
  filenameNarrator: string | null;
  filenameSeries: string | null;
  filenameSequence: string | null;
  filenameSequenceStrength: PathSequenceStrength | null;
  filenameYear: number | null;
  filenameAbridged: boolean | null;
  folderTitle: string | null;
  folderAuthor: string | null;
  folderNarrator: string | null;
  folderSeries: string | null;
  folderSequence: string | null;
  folderSequenceStrength: PathSequenceStrength | null;
  folderYear: number | null;
  folderAbridged: boolean | null;
}

export interface ResolvedPathFallback {
  title: string;
  author: string | null;
  narrator: string | null;
  series: string | null;
  seriesIndex: string | null;
  publishedYear: number | null;
  asin: string | null;
  abridged: boolean | null;
  hasDistinctBookTitle: boolean;
  cues: PathMetadataCues;
}
