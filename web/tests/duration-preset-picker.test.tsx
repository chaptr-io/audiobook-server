import { afterEach, beforeEach, describe, expect, it, mock } from 'bun:test';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { DurationPresetPicker } from '../src/components/settings/playback/DurationPresetPicker';
import { type DomTestEnvironment, setupDomEnvironment } from './helpers/dom-setup';

describe('DurationPresetPicker', () => {
  let dom: DomTestEnvironment;

  beforeEach(() => {
    dom = setupDomEnvironment();
  });

  afterEach(() => {
    cleanup();
    dom.cleanup();
  });

  it('commits presets, toggles custom input with linked label, and validates bounds', () => {
    const onChange = mock(() => {});
    const view = render(
      <DurationPresetPicker
        label={<span>Jump backward</span>}
        name="rewindSec"
        value={15}
        presets={[5, 10, 15, 30]}
        min={1}
        max={300}
        onChange={onChange}
      />
    );

    fireEvent.click(view.getByRole('button', { name: '30s' }));
    expect(onChange).toHaveBeenCalledWith(30);

    const customToggle = view.getByRole('button', { name: 'Custom' });
    expect(customToggle.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(customToggle);
    expect(customToggle.getAttribute('aria-expanded')).toBe('true');

    const input = view.getByLabelText('Custom (1–300s)') as HTMLInputElement;
    expect(input.getAttribute('name')).toBe('rewindSec');
    expect(input.id.length).toBeGreaterThan(0);

    fireEvent.change(input, { target: { value: '500' } });
    fireEvent.submit(input.closest('form')!);
    expect(view.getByText('Enter a whole number between 1 and 300 seconds.')).toBeTruthy();

    fireEvent.change(input, { target: { value: '42' } });
    fireEvent.blur(input);
    expect(onChange).toHaveBeenCalledWith(42);
  });

  it('opens custom editor automatically when value is not in presets', () => {
    const view = render(
      <DurationPresetPicker
        label={<span>Long jump</span>}
        name="longRewindSec"
        value={450}
        presets={[60, 120, 300]}
        min={1}
        max={3600}
        formatValue={(sec) => `${sec}s`}
        onChange={() => {}}
      />
    );

    expect(view.getByLabelText('Custom (1–3600s)')).toBeTruthy();
  });
});
