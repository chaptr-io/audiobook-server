import { describe, expect, it } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { AudioEqControl } from '../src/components/player/AudioEqControl';
import { LockableSlider } from '../src/components/settings/LockableSlider';
import { SettingsPanel } from '../src/components/settings/SettingsPanel';

describe('SettingsPanel', () => {
  it('renders collapsed and locked by default with lock toggle on the right of the header', () => {
    const html = renderToStaticMarkup(
      <SettingsPanel title="Shake to Reset" summary="On">
        <div>Panel body content</div>
      </SettingsPanel>
    );

    const titleIdx = html.indexOf('Shake to Reset');
    const lockIdx = html.indexOf('aria-label="Unlock Shake to Reset"');

    expect(titleIdx).toBeGreaterThan(-1);
    expect(lockIdx).toBeGreaterThan(titleIdx);
    expect(html).toContain('On');
    expect(html).toContain('aria-expanded="false"');
    expect(html).toContain('aria-pressed="false"');
    expect(html).not.toContain('Panel body content');
  });

  it('renders a disabled fieldset around body content when expanded while locked', () => {
    const html = renderToStaticMarkup(
      <SettingsPanel title="Shake to Reset" defaultOpen>
        <div>Panel body content</div>
      </SettingsPanel>
    );

    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('<fieldset disabled=""');
    expect(html).toContain('Panel body content');
  });

  it('omits lock toggle and disabled fieldset when lockable is false', () => {
    const html = renderToStaticMarkup(
      <SettingsPanel title="Server Logs" summary="42 buffered" lockable={false} defaultOpen>
        <div>Log output</div>
      </SettingsPanel>
    );

    expect(html).toContain('Server Logs');
    expect(html).toContain('42 buffered');
    expect(html).toContain('aria-expanded="true"');
    expect(html).toContain('Log output');
    expect(html).not.toContain('aria-label="Unlock Server Logs"');
    expect(html).not.toContain('<fieldset');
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
    expect(html).toContain('aria-pressed="false"');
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
