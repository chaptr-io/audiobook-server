import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { AudioEqControl } from '../src/components/player/AudioEqControl';
import { LockableSlider } from '../src/components/settings/LockableSlider';
import { SettingsPanel } from '../src/components/settings/SettingsPanel';

describe('SettingsPanel', () => {
  it('renders collapsed by default without a lock toggle', () => {
    const html = renderToStaticMarkup(
      <SettingsPanel title="Shake to Reset" summary="On">
        <div>Panel body content</div>
      </SettingsPanel>
    );

    expect(html).toContain('Shake to Reset');
    expect(html).toContain('On');
    expect(html).toContain('aria-expanded="false"');
    expect(html).not.toContain('aria-label="Unlock Shake to Reset"');
    expect(html).not.toContain('Panel body content');
  });

  it('renders body content directly without a disabled fieldset when expanded', () => {
    const html = renderToStaticMarkup(
      <SettingsPanel title="Shake to Reset" defaultOpen>
        <div>Panel body content</div>
      </SettingsPanel>
    );

    expect(html).toContain('aria-expanded="true"');
    expect(html).not.toContain('<fieldset');
    expect(html).toContain('Panel body content');
  });

  it('expands immediately when autoOpen is true', () => {
    const html = renderToStaticMarkup(
      <SettingsPanel title="Library Scanner" autoOpen>
        <div>Active scan progress</div>
      </SettingsPanel>
    );

    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('Active scan progress');
  });
});

describe('LockableSlider', () => {
  it('starts locked on mount with lock button positioned to the right of the range input', () => {
    const html = renderToStaticMarkup(
      <LockableSlider
        id="test-slider"
        name="testSlider"
        lockLabel="shake intensity"
        min={0}
        max={100}
        value={40}
        onChange={() => {}}
      />
    );

    const inputIdx = html.indexOf('type="range"');
    const lockIdx = html.indexOf('aria-label="Unlock shake intensity"');

    expect(inputIdx).toBeGreaterThan(-1);
    expect(lockIdx).toBeGreaterThan(inputIdx);
    expect(html).toContain('disabled=""');
    expect(html).toContain('aria-pressed="true"');
    expect(html).toContain('bg-amber-500/15 text-amber-300');
  });
});

describe('AudioEqControl', () => {
  it('always renders locked band sliders with right-side lock buttons', () => {
    const html = renderToStaticMarkup(
      <AudioEqControl
        eqPreset="custom"
        eqBands={[0, 1, 2, 1, 0]}
        onSelectPreset={() => {}}
        onChangeBand={() => {}}
        onReset={() => {}}
      />
    );

    const inputIdx = html.indexOf('id="eq-band-60"');
    const lockIdx = html.indexOf('aria-label="Unlock 60 Hz EQ band"');
    expect(inputIdx).toBeGreaterThan(-1);
    expect(lockIdx).toBeGreaterThan(inputIdx);
    expect(html).toContain('disabled=""');
  });
});
