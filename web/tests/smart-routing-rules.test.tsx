import { afterEach, beforeEach, describe, expect, it, mock, spyOn } from 'bun:test';
import { cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import { useState } from 'react';
import {
  SmartRoutingRulesEditor,
  sanitizeRoutingRules,
} from '../src/components/shared/SmartRoutingRulesEditor';
import { SmartRoutingRulesModal } from '../src/components/shared/SmartRoutingRulesModal';
import { inboxApi } from '../src/lib/api/inbox';
import type { InboxConfigResponse, InboxRoutingRule, LibrarySummary } from '../src/types/api';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

let dom: DomTestEnvironment;

function makeLibrary(id: string, name: string, displayOrder: number): LibrarySummary {
  return {
    id,
    name,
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
    displayOrder,
    bookCount: 10,
    isScanning: false,
    folders: [
      {
        id: `folder-${id}`,
        fullPath: `/audiobooks/${name.toLowerCase()}`,
        clientPath: null,
        createdAt: '2026-01-01T00:00:00.000Z',
      },
    ],
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
  };
}

const LIBRARIES: LibrarySummary[] = [
  makeLibrary('lib-1', 'Sci-Fi', 0),
  makeLibrary('lib-2', 'Fantasy', 1),
];

function makeInboxConfig(routingRules: InboxRoutingRule[]): InboxConfigResponse {
  return {
    inboxPath: '/inbox',
    defaultLibraryId: 'lib-1',
    audibleRegion: 'us',
    autoQuickMatch: true,
    excludeTranslators: true,
    analyzeLoudness: true,
    routingRules,
    exists: true,
    valid: true,
    error: null,
  };
}

function EditorHarness({
  initialRules = [],
  context = 'inbox',
  showEmptyHint = false,
}: {
  initialRules?: InboxRoutingRule[];
  context?: 'inbox' | 'discovery';
  showEmptyHint?: boolean;
}) {
  const [rules, setRules] = useState<InboxRoutingRule[]>(initialRules);
  return (
    <SmartRoutingRulesEditor
      rules={rules}
      libraries={LIBRARIES}
      onChange={setRules}
      context={context}
      showEmptyHint={showEmptyHint}
    />
  );
}

beforeEach(() => {
  dom = setupDomEnvironment();
});

afterEach(() => {
  cleanup();
  dom.cleanup();
  mock.restore();
});

describe('sanitizeRoutingRules', () => {
  it('trims patterns and drops entries with blank pattern or missing libraryId', () => {
    const result = sanitizeRoutingRules([
      { id: 'r1', libraryId: 'lib-1', field: 'genre', pattern: '  LitRPG  ', enabled: true },
      { id: 'r2', libraryId: 'lib-1', field: 'author', pattern: '   ', enabled: true },
      { id: 'r3', libraryId: '', field: 'title', pattern: 'Dune', enabled: true },
      { id: 'r4', libraryId: 'lib-2', field: 'narrator', pattern: 'Ray Porter', enabled: false },
    ]);

    expect(result).toEqual([
      { id: 'r1', libraryId: 'lib-1', field: 'genre', pattern: 'LitRPG', enabled: true },
      { id: 'r4', libraryId: 'lib-2', field: 'narrator', pattern: 'Ray Porter', enabled: false },
    ]);
  });
});

describe('SmartRoutingRulesEditor', () => {
  it('adds, edits, toggles, reorders, and deletes routing rules', () => {
    const { container } = render(<EditorHarness showEmptyHint />);
    const view = within(container);

    expect(view.getByText(/No custom routing rules yet/i)).toBeTruthy();

    fireEvent.click(view.getByRole('button', { name: /Add Rule/i }));
    fireEvent.click(view.getByRole('button', { name: /Add Rule/i }));

    const pattern1 = view.getByLabelText('Routing rule 1 pattern') as HTMLInputElement;
    const pattern2 = view.getByLabelText('Routing rule 2 pattern') as HTMLInputElement;
    fireEvent.change(pattern1, { target: { value: 'LitRPG' } });
    fireEvent.change(pattern2, { target: { value: 'Ray Porter' } });

    const enabled1 = view.getByLabelText('Enable routing rule 1') as HTMLInputElement;
    expect(enabled1.checked).toBe(true);
    fireEvent.click(enabled1);
    expect(enabled1.checked).toBe(false);

    // Move rule 2 up so it becomes rule 1
    fireEvent.click(view.getByRole('button', { name: 'Move rule 2 up' }));
    expect((view.getByLabelText('Routing rule 1 pattern') as HTMLInputElement).value).toBe(
      'Ray Porter'
    );
    expect((view.getByLabelText('Routing rule 2 pattern') as HTMLInputElement).value).toBe(
      'LitRPG'
    );

    // Delete rule 1
    fireEvent.click(view.getByRole('button', { name: 'Delete rule 1' }));
    expect(view.queryByLabelText('Routing rule 2 pattern')).toBeNull();
    expect((view.getByLabelText('Routing rule 1 pattern') as HTMLInputElement).value).toBe(
      'LitRPG'
    );
  });

  it('toggles help text with discovery-specific notes when context is discovery', () => {
    const { container } = render(<EditorHarness context="discovery" />);
    const view = within(container);

    fireEvent.click(view.getByRole('button', { name: /Smart Routing Rules/i }));
    expect(view.getByText(/Inbox imports only/i)).toBeTruthy();
    expect(view.getByText(/shared by Inbox and Add New/i)).toBeTruthy();
  });
});

describe('SmartRoutingRulesModal', () => {
  it('loads inbox routing rules, patches only routingRules on save, and calls onSaved + onClose', async () => {
    const initialRules: InboxRoutingRule[] = [
      { id: 'r1', libraryId: 'lib-1', field: 'genre', pattern: 'Sci-Fi', enabled: true },
    ];
    const getSpy = spyOn(inboxApi, 'getInboxConfig').mockResolvedValue(
      makeInboxConfig(initialRules)
    );
    const updateSpy = spyOn(inboxApi, 'updateInboxConfig').mockImplementation(async (patch) =>
      makeInboxConfig(patch.routingRules ?? [])
    );
    const onClose = mock(() => {});
    const onSaved = mock(() => {});

    render(
      <SmartRoutingRulesModal
        libraries={LIBRARIES}
        context="discovery"
        onClose={onClose}
        onSaved={onSaved}
      />
    );

    const dialog = within(document.body).getByRole('dialog');
    await waitFor(() => {
      expect(
        (within(dialog).getByLabelText('Routing rule 1 pattern') as HTMLInputElement).value
      ).toBe('Sci-Fi');
    });

    // Add a new rule with surrounding whitespace and a blank rule that should be stripped
    fireEvent.click(within(dialog).getByRole('button', { name: /Add Rule/i }));
    fireEvent.change(within(dialog).getByLabelText('Routing rule 2 pattern'), {
      target: { value: '  LitRPG  ' },
    });
    fireEvent.click(within(dialog).getByRole('button', { name: /Add Rule/i }));

    fireEvent.click(within(dialog).getByRole('button', { name: /Save Rules/i }));

    await waitFor(() => {
      expect(updateSpy).toHaveBeenCalledTimes(1);
    });

    const patchArg = updateSpy.mock.calls[0]?.[0];
    expect(Object.keys(patchArg ?? {})).toEqual(['routingRules']);
    expect(patchArg?.routingRules).toHaveLength(2);
    expect(patchArg?.routingRules?.[0]?.pattern).toBe('Sci-Fi');
    expect(patchArg?.routingRules?.[1]?.pattern).toBe('LitRPG');
    expect(getSpy).toHaveBeenCalledTimes(1);
    expect(onSaved).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows a retry button when loading routing rules fails', async () => {
    let attempts = 0;
    spyOn(inboxApi, 'getInboxConfig').mockImplementation(async () => {
      attempts += 1;
      if (attempts === 1) {
        throw new Error('Network down');
      }
      return makeInboxConfig([]);
    });

    render(<SmartRoutingRulesModal libraries={LIBRARIES} onClose={mock(() => {})} />);
    const dialog = within(document.body).getByRole('dialog');

    await waitFor(() => {
      expect(within(dialog).getByText(/Failed to load routing rules/i)).toBeTruthy();
    });

    fireEvent.click(within(dialog).getByRole('button', { name: /Retry/i }));

    await waitFor(() => {
      expect(within(dialog).getByText(/No custom routing rules yet/i)).toBeTruthy();
    });
    expect(attempts).toBe(2);
  });

  it('keeps Save Rules disabled until there are effective changes and disables again when reverted', async () => {
    const initialRules: InboxRoutingRule[] = [
      { id: 'r1', libraryId: 'lib-1', field: 'genre', pattern: 'Sci-Fi', enabled: true },
    ];
    spyOn(inboxApi, 'getInboxConfig').mockResolvedValue(makeInboxConfig(initialRules));
    const updateSpy = spyOn(inboxApi, 'updateInboxConfig').mockResolvedValue(
      makeInboxConfig(initialRules)
    );

    render(<SmartRoutingRulesModal libraries={LIBRARIES} onClose={mock(() => {})} />);
    const dialog = within(document.body).getByRole('dialog');

    const patternInput = (await waitFor(() =>
      within(dialog).getByLabelText('Routing rule 1 pattern')
    )) as HTMLInputElement;
    const saveButton = within(dialog).getByRole('button', {
      name: /Save Rules/i,
    }) as HTMLButtonElement;

    // Disabled initially when unchanged
    expect(saveButton.disabled).toBe(true);

    // Adding a blank rule does not enable Save (sanitized rules are unchanged)
    fireEvent.click(within(dialog).getByRole('button', { name: /Add Rule/i }));
    expect(saveButton.disabled).toBe(true);

    // Adding only whitespace around an existing pattern does not enable Save
    fireEvent.change(patternInput, { target: { value: '  Sci-Fi  ' } });
    expect(saveButton.disabled).toBe(true);

    // Editing the pattern enables Save
    fireEvent.change(patternInput, { target: { value: 'LitRPG' } });
    expect(saveButton.disabled).toBe(false);

    // Reverting the pattern disables Save again
    fireEvent.change(patternInput, { target: { value: 'Sci-Fi' } });
    expect(saveButton.disabled).toBe(true);
    expect(updateSpy).not.toHaveBeenCalled();
  });

  it('does not close when clicking outside the modal', async () => {
    spyOn(inboxApi, 'getInboxConfig').mockResolvedValue(makeInboxConfig([]));
    const onClose = mock(() => {});

    render(<SmartRoutingRulesModal libraries={LIBRARIES} onClose={onClose} />);
    const dialog = within(document.body).getByRole('dialog');

    await waitFor(() => {
      expect(within(dialog).getByText(/No custom routing rules yet/i)).toBeTruthy();
    });

    const viewport = document.body.querySelector('.ui-modal-dialog');
    expect(viewport).toBeTruthy();
    if (viewport) {
      fireEvent.pointerDown(viewport);
      fireEvent.pointerUp(viewport);
    }
    expect(onClose).not.toHaveBeenCalled();

    fireEvent.click(within(dialog).getByRole('button', { name: /^Cancel$/i }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
