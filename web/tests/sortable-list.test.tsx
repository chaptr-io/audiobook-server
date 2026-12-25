import { afterEach, beforeEach, describe, expect, it } from 'bun:test';
import {
  arrayMove,
  SortableDragHandle,
  SortableListContext,
  SortableRow,
} from '../src/components/ui/SortableList';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

const initialDom = setupDomEnvironment();
const { cleanup, render } = await import('@testing-library/react');
initialDom.cleanup();

describe('SortableList primitives', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(async () => {
    cleanup();
    await new Promise((resolve) => setTimeout(resolve, 0));
    dom.cleanup();
  });

  it('renders accessible touch-none drag handles for each sortable row', () => {
    const items = ['alpha', 'beta', 'gamma'];
    const { getByRole } = render(
      <SortableListContext items={items} onReorder={() => {}}>
        <ul>
          {items.map((id) => (
            <SortableRow key={id} id={id}>
              {(sortable) => (
                <li ref={sortable.setNodeRef} style={sortable.style}>
                  <SortableDragHandle
                    label={`Drag to reorder ${id}`}
                    activatorRef={sortable.setActivatorNodeRef}
                    handleProps={sortable.handleProps}
                  />
                  <span>{id}</span>
                </li>
              )}
            </SortableRow>
          ))}
        </ul>
      </SortableListContext>
    );

    for (const id of items) {
      const handle = getByRole('button', { name: `Drag to reorder ${id}` });
      expect(handle.className).toContain('touch-none');
      expect(handle.getAttribute('aria-roledescription')).toBe('sortable');
      expect((handle as HTMLButtonElement).disabled).toBe(false);
    }
  });

  it('disables drag handles when disabled is true', () => {
    const { getByRole } = render(
      <SortableListContext items={['one']} disabled onReorder={() => {}}>
        <ul>
          <SortableRow id="one" disabled>
            {(sortable) => (
              <li ref={sortable.setNodeRef} style={sortable.style}>
                <SortableDragHandle
                  label="Drag to reorder one"
                  disabled
                  activatorRef={sortable.setActivatorNodeRef}
                  handleProps={sortable.handleProps}
                />
              </li>
            )}
          </SortableRow>
        </ul>
      </SortableListContext>
    );

    const handle = getByRole('button', { name: 'Drag to reorder one' }) as HTMLButtonElement;
    expect(handle.disabled).toBe(true);
  });

  it('re-exports arrayMove cleanly', () => {
    expect(arrayMove(['a', 'b', 'c'], 0, 2)).toEqual(['b', 'c', 'a']);
    expect(arrayMove(['a', 'b', 'c'], 2, 1)).toEqual(['a', 'c', 'b']);
  });
});
