import { afterEach, describe, expect, it, spyOn } from 'bun:test';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { JOB_LABELS } from '../src/components/batch/batch-toast-utils';
import { BookMatchPanel } from '../src/components/library/BookMatchPanel';
import { AudioIdentifyPanel } from '../src/components/shared/AudioIdentifyPanel';
import { PlayerProvider } from '../src/context/PlayerContext';
import { api } from '../src/lib/api';
import { getBatchJobItemHref } from '../src/lib/toast-stack';
import type { AudioIdentifyResult, BatchJob, BookDetail } from '../src/types/api';
import { setupDomEnvironment } from './helpers/dom-setup';

describe('AudioIdentifyPanel & BookMatchPanel layout + toast job tracking', () => {
  let activeDom: ReturnType<typeof setupDomEnvironment> | null = null;

  afterEach(() => {
    cleanup();
    activeDom?.cleanup();
    activeDom = null;
  });

  it('renders Identify from Audio below the file path card in BookMatchPanel', async () => {
    activeDom = setupDomEnvironment();
    const searchSpy = spyOn(api, 'searchBookAudible').mockResolvedValue({
      items: [],
      confidences: {},
      suggestedQueries: [],
      searchInfo: {
        appliedTitle: 'The City That Would Eat the World',
        appliedAuthor: 'John Bierce',
        mode: 'title',
        fallbackUsed: false,
        note: null,
        attempts: 1,
      },
    });

    const detail = {
      id: 'book-123',
      title: 'The City That Would Eat the World',
      author: 'John Bierce',
      asin: 'B0DMPRJ2TY',
      isbn: null,
      durationSec: 72180,
      relativePath: '_fantasy/More Gods Than Stars/More Gods Than Stars Book 01',
      libraryRootPath: '/audiobooks',
      authors: [{ id: 'a1', name: 'John Bierce' }],
      narrators: [],
      seriesList: [],
      genres: [],
      tags: [],
      tracks: [
        {
          id: 't1',
          trackIndex: 0,
          filename: 'John Bierce - [More Gods Than Stars #1] The City That Would Eat the World.m4b',
          fullPath:
            '/audiobooks/_fantasy/More Gods Than Stars/More Gods Than Stars Book 01/John Bierce - [More Gods Than Stars #1] The City That Would Eat the World.m4b',
          relativePath:
            '_fantasy/More Gods Than Stars/More Gods Than Stars Book 01/John Bierce - [More Gods Than Stars #1] The City That Would Eat the World.m4b',
          durationSec: 72180,
          sizeBytes: 1000000,
          streamUrl: '/api/tracks/t1/stream',
        },
      ],
    } as unknown as BookDetail;

    try {
      const { getByText } = render(
        <PlayerProvider>
          <MemoryRouter>
            <BookMatchPanel
              detail={detail}
              initialRegion="us"
              onClose={() => {}}
              onApplied={() => {}}
            />
          </MemoryRouter>
        </PlayerProvider>
      );

      await waitFor(() => expect(searchSpy).toHaveBeenCalled());

      const filePathEl = getByText(
        'John Bierce - [More Gods Than Stars #1] The City That Would Eat the World.m4b'
      );
      const identifyBtn = getByText('Identify from Audio').closest('button')!;

      // Identify button must appear AFTER the file path element in DOM order
      const position = filePathEl.compareDocumentPosition(identifyBtn);
      expect(Boolean(position & Node.DOCUMENT_POSITION_FOLLOWING)).toBe(true);
    } finally {
      searchSpy.mockRestore();
    }
  });

  it('starts a background identify_audio job, updates toast callback, and displays completed result', async () => {
    activeDom = setupDomEnvironment();

    const runningJob: BatchJob = {
      jobId: 'job-audio-1',
      kind: 'identify_audio',
      status: 'running',
      totalBooks: 1,
      completedBooks: 0,
      succeededCount: 0,
      skippedCount: 0,
      failedCount: 0,
      percent: 42,
      stage: 'Extracting intro clip (30s / 60s)…',
      currentBookId: 'book-123',
      currentBookTitle: 'The City That Would Eat the World',
      currentFile: 'intro.m4b',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
      results: [],
    };

    const completedJob: BatchJob = {
      ...runningJob,
      status: 'completed',
      completedBooks: 1,
      succeededCount: 1,
      percent: 100,
      stage: null,
      finishedAt: new Date().toISOString(),
    };

    const identifyResult: AudioIdentifyResult = {
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      title: 'The City That Would Eat the World',
      subtitle: null,
      authors: ['John Bierce'],
      narrators: ['Robin Miles'],
      series: 'More Gods Than Stars',
      seriesIndex: '1',
      publisher: 'Podium Audio',
      publishedYear: 2025,
      abridged: false,
      dramatized: false,
      transcript: 'Podium Audio presents The City That Would Eat the World.',
      elapsedMs: 2400,
    };

    const getJobSpy = spyOn(api, 'getBatchJob').mockResolvedValue(completedJob);
    const getResultSpy = spyOn(api, 'getAudioIdentifyJobResult').mockResolvedValue(identifyResult);

    const startedJobs: BatchJob[] = [];
    let latestResult: AudioIdentifyResult | null = null;

    try {
      const { getByText } = render(
        <MemoryRouter>
          <AudioIdentifyPanel
            onStartIdentifyJob={async () => runningJob}
            onBatchJobStarted={(job) => startedJobs.push(job)}
            onUseForSearch={() => {}}
            onResultChange={(res) => {
              latestResult = res;
            }}
          />
        </MemoryRouter>
      );

      fireEvent.click(getByText('Identify from Audio'));

      await waitFor(() => expect(latestResult).not.toBeNull());
      expect(startedJobs.length).toBeGreaterThanOrEqual(2);
      expect(startedJobs[0]!.jobId).toBe('job-audio-1');
      expect(startedJobs[0]!.kind).toBe('identify_audio');
      expect(getByText('Robin Miles')).toBeTruthy();
      expect(getByText('John Bierce')).toBeTruthy();
    } finally {
      getJobSpy.mockRestore();
      getResultSpy.mockRestore();
    }
  });

  it('retries transient timeout errors during job polling and still displays the completed result', async () => {
    activeDom = setupDomEnvironment();

    const runningJob: BatchJob = {
      jobId: 'job-audio-timeout-1',
      kind: 'identify_audio',
      status: 'running',
      totalBooks: 1,
      completedBooks: 0,
      succeededCount: 0,
      skippedCount: 0,
      failedCount: 0,
      percent: 50,
      stage: 'Transcribing intro…',
      currentBookId: 'book-123',
      currentBookTitle: 'The City That Would Eat the World',
      currentFile: 'intro.m4b',
      startedAt: new Date().toISOString(),
      finishedAt: null,
      error: null,
      results: [],
    };

    const completedJob: BatchJob = {
      ...runningJob,
      status: 'completed',
      completedBooks: 1,
      succeededCount: 1,
      percent: 100,
      stage: null,
      finishedAt: new Date().toISOString(),
    };

    const identifyResult: AudioIdentifyResult = {
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      title: 'The City That Would Eat the World',
      subtitle: null,
      authors: ['John Bierce'],
      narrators: ['Robin Miles'],
      series: 'More Gods Than Stars',
      seriesIndex: '1',
      publisher: 'Podium Audio',
      publishedYear: 2025,
      abridged: false,
      dramatized: false,
      transcript: 'Podium Audio presents The City That Would Eat the World.',
      elapsedMs: 3100,
    };

    let pollAttempt = 0;
    const getJobSpy = spyOn(api, 'getBatchJob').mockImplementation(async () => {
      pollAttempt += 1;
      if (pollAttempt === 1) {
        throw new DOMException('Request timed out', 'TimeoutError');
      }
      return completedJob;
    });
    const getResultSpy = spyOn(api, 'getAudioIdentifyJobResult').mockResolvedValue(identifyResult);

    let latestResult: AudioIdentifyResult | null = null;

    try {
      const { getByText, queryByText } = render(
        <MemoryRouter>
          <AudioIdentifyPanel
            onStartIdentifyJob={async () => runningJob}
            onUseForSearch={() => {}}
            onResultChange={(res) => {
              latestResult = res;
            }}
          />
        </MemoryRouter>
      );

      fireEvent.click(getByText('Identify from Audio'));

      await waitFor(() => expect(latestResult).not.toBeNull(), { timeout: 3000 });
      expect(pollAttempt).toBe(2);
      expect(queryByText('Request timed out')).toBeNull();
      expect(getByText('Robin Miles')).toBeTruthy();
    } finally {
      getJobSpy.mockRestore();
      getResultSpy.mockRestore();
    }
  });

  it('registers identify_audio label and suppresses broken book links for inbox targets', () => {
    expect(JOB_LABELS.identify_audio).toBe('Identify from Audio');
    expect(getBatchJobItemHref('identify_audio', 'book-123')).toBe('/books/book-123');
    expect(getBatchJobItemHref('identify_audio', 'inbox:item-1')).toBeNull();
  });

  it('renders BookMatchPanel inside a Modal dialog and closes via close button', async () => {
    activeDom = setupDomEnvironment();
    const searchSpy = spyOn(api, 'searchBookAudible').mockResolvedValue({
      items: [],
      confidences: {},
      suggestedQueries: [],
      searchInfo: {
        appliedTitle: 'Storm Front',
        appliedAuthor: 'Jim Butcher',
        mode: 'title',
        fallbackUsed: false,
        note: null,
        attempts: 1,
      },
    });

    const detail = {
      id: 'book-modal-1',
      title: 'Storm Front',
      author: 'Jim Butcher',
      asin: null,
      isbn: null,
      durationSec: 28800,
      authors: [{ id: 'a1', name: 'Jim Butcher' }],
      narrators: [],
      seriesList: [],
      genres: [],
      tags: [],
      tracks: [],
    } as unknown as BookDetail;

    let closeCalls = 0;

    try {
      const { getByRole, getByLabelText } = render(
        <PlayerProvider>
          <MemoryRouter>
            <BookMatchPanel
              detail={detail}
              initialRegion="us"
              onClose={() => {
                closeCalls += 1;
              }}
              onApplied={() => {}}
            />
          </MemoryRouter>
        </PlayerProvider>
      );

      await waitFor(() => expect(searchSpy).toHaveBeenCalled());

      const dialog = getByRole('dialog');
      expect(dialog.getAttribute('aria-labelledby')).toBe('book-match-modal-title');
      expect(dialog.className).toContain('ui-modal-panel');
      expect(dialog.className).toContain('max-h-full');

      fireEvent.click(getByLabelText('Close metadata matcher'));
      expect(closeCalls).toBe(1);
    } finally {
      searchSpy.mockRestore();
    }
  });
});
