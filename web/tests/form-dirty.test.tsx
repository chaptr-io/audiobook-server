import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render, within } from '@testing-library/react';
import { useState } from 'react';
import { InboxConfigPanel } from '../src/components/inbox/InboxConfigPanel';
import { GoalsModal } from '../src/components/stats/GoalsModal';
import {
  areRoutingRulesEqual,
  areStringListsEqual,
  areStringSetsEqual,
} from '../src/lib/form-dirty';
import type { InboxConfigResponse, InboxRoutingRule, LibrarySummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let dom: DomTestEnvironment;

const LIBRARIES: LibrarySummary[] = [
  {
    id: 'lib-1',
    name: 'Sci-Fi',
    icon: 'library',
    usePathFallback: false,
    organization: {
      seriesFolderTemplate: '{Author}/{Series}/{Sequence} - {Title}',
      standaloneFolderTemplate: '{Author}/{Title}',
      renameAudioFiles: false,
      singleFileTemplate: '{Title}',
      multiFileTemplate: '{TrackNumber} - {Title}',
      bookNumberPadding: 'auto',
      groupMultiAuthorSeries: false,
      cleanEmptyFolders: false,
    },
    displayOrder: 0,
    bookCount: 10,
    isScanning: false,
    folders: [],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  },
];

beforeEach(() => {
  dom = setupDomEnvironment();
});

afterEach(() => {
  cleanup();
  dom.cleanup();
  mock.restore();
});

describe('form-dirty helpers', () => {
  it('compares string lists in order after trimming', () => {
    expect(areStringListsEqual(['Sci-Fi', ' LitRPG '], ['Sci-Fi', 'LitRPG'])).toBe(true);
    expect(areStringListsEqual(['Sci-Fi', 'LitRPG'], ['LitRPG', 'Sci-Fi'])).toBe(false);
    expect(areStringListsEqual(['Sci-Fi'], ['Sci-Fi', 'LitRPG'])).toBe(false);
  });

  it('compares string sets ignoring order and blank entries', () => {
    expect(areStringSetsEqual(['lib-2', 'lib-1', ' '], ['lib-1', 'lib-2'])).toBe(true);
    expect(areStringSetsEqual(['lib-1'], ['lib-1', 'lib-2'])).toBe(false);
  });

  it('compares sanitized routing rules in order', () => {
    const base: InboxRoutingRule[] = [
      { id: '1', libraryId: 'lib-1', field: 'genre', pattern: 'LitRPG', enabled: true },
    ];
    expect(
      areRoutingRulesEqual(base, [
        { id: '2', libraryId: 'lib-1', field: 'genre', pattern: '  LitRPG ', enabled: true },
        { id: '3', libraryId: 'lib-1', field: 'genre', pattern: '   ', enabled: true },
      ])
    ).toBe(true);
    expect(
      areRoutingRulesEqual(base, [
        { id: '1', libraryId: 'lib-1', field: 'genre', pattern: 'LitRPG', enabled: false },
      ])
    ).toBe(false);
  });
});

describe('GoalsModal dirty state', () => {
  it('disables Save Goals until daily or annual goal changes and re-disables on revert', () => {
    const onSave = mock(async () => {});
    const onClose = mock(() => {});

    render(
      <GoalsModal dailyGoalMinutes={30} annualBooksGoal={12} onSave={onSave} onClose={onClose} />
    );

    const dialog = within(document.body).getByRole('dialog');
    const saveButton = within(dialog).getByRole('button', {
      name: /Save Goals/i,
    }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);

    // Pick a different daily preset -> enables Save
    fireEvent.click(within(dialog).getByRole('button', { name: '45m' }));
    expect(saveButton.disabled).toBe(false);

    // Revert back to 30m -> disables Save again
    fireEvent.click(within(dialog).getByRole('button', { name: '30m' }));
    expect(saveButton.disabled).toBe(true);
    expect(onSave).not.toHaveBeenCalled();
  });
});

describe('InboxConfigPanel dirty state', () => {
  function Harness({ config }: { config: InboxConfigResponse | null }) {
    const [inboxPath, setInboxPath] = useState(config?.inboxPath ?? '');
    const [defaultLib, setDefaultLib] = useState(config?.defaultLibraryId ?? '');
    const [region, setRegion] = useState(config?.audibleRegion ?? ('us' as const));
    const [autoQuickMatch, setAutoQuickMatch] = useState(config?.autoQuickMatch ?? true);
    const [excludeTranslators, setExcludeTranslators] = useState(
      config?.excludeTranslators ?? true
    );
    const [analyzeLoudness, setAnalyzeLoudness] = useState(config?.analyzeLoudness ?? true);
    const [rules, setRules] = useState<InboxRoutingRule[]>(config?.routingRules ?? []);

    return (
      <InboxConfigPanel
        config={config}
        libraries={LIBRARIES}
        inboxPathInput={inboxPath}
        defaultLibraryIdInput={defaultLib}
        regionInput={region}
        autoQuickMatchInput={autoQuickMatch}
        excludeTranslatorsInput={excludeTranslators}
        analyzeLoudnessInput={analyzeLoudness}
        routingRulesInput={rules}
        savingConfig={false}
        configError={null}
        onInboxPathChange={setInboxPath}
        onDefaultLibraryIdChange={setDefaultLib}
        onRegionChange={setRegion}
        onAutoQuickMatchChange={setAutoQuickMatch}
        onExcludeTranslatorsChange={setExcludeTranslators}
        onAnalyzeLoudnessChange={setAnalyzeLoudness}
        onRoutingRulesChange={setRules}
        onOpenFolderBrowser={() => {}}
        onSaveConfig={(e) => e.preventDefault()}
        onClose={() => {}}
      />
    );
  }

  it('disables Save Settings when config is valid and unchanged, and enables on edit', () => {
    const validConfig: InboxConfigResponse = {
      inboxPath: '/inbox',
      defaultLibraryId: 'lib-1',
      audibleRegion: 'us',
      autoQuickMatch: true,
      excludeTranslators: true,
      analyzeLoudness: true,
      routingRules: [],
      exists: true,
      valid: true,
      error: null,
    };

    const { container } = render(<Harness config={validConfig} />);
    const view = within(container);
    const saveButton = view.getByRole('button', { name: /Save Settings/i }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(true);

    const pathInput = view.getByLabelText(/Inbox Directory Path/i);
    fireEvent.change(pathInput, { target: { value: '/new-inbox' } });
    expect(saveButton.disabled).toBe(false);

    fireEvent.change(pathInput, { target: { value: '/inbox' } });
    expect(saveButton.disabled).toBe(true);
  });

  it('keeps Save Settings enabled when config is invalid for first-time setup', () => {
    const invalidConfig: InboxConfigResponse = {
      inboxPath: '/inbox',
      defaultLibraryId: null,
      audibleRegion: 'us',
      autoQuickMatch: true,
      excludeTranslators: true,
      analyzeLoudness: true,
      routingRules: [],
      exists: false,
      valid: false,
      error: 'Directory does not exist',
    };

    const { container } = render(<Harness config={invalidConfig} />);
    const saveButton = within(container).getByRole('button', {
      name: /Save Settings/i,
    }) as HTMLButtonElement;
    expect(saveButton.disabled).toBe(false);
  });
});
