import { describe, expect, it } from 'bun:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  detectSupportedWhisperBackends,
  parseNvidiaSmiCsv,
  readDrmSysfsGpuMemory,
} from './host-gpu';

describe('host-gpu', () => {
  it('reads AMD/Intel VRAM and GTT telemetry from DRM sysfs', () => {
    const dir = mkdtempSync(join(tmpdir(), 'drm-gpu-test-'));
    try {
      const card0Dev = join(dir, 'card0', 'device');
      mkdirSync(card0Dev, { recursive: true });
      writeFileSync(join(card0Dev, 'vendor'), '0x1002\n');
      writeFileSync(join(card0Dev, 'mem_info_vram_total'), '4294967296\n');
      writeFileSync(join(card0Dev, 'mem_info_vram_used'), '816033792\n');
      writeFileSync(join(card0Dev, 'mem_info_gtt_total'), '14324957184\n');
      writeFileSync(join(card0Dev, 'mem_info_gtt_used'), '14196736\n');

      const info = readDrmSysfsGpuMemory(dir);
      expect(info).toEqual({
        name: 'AMD GPU',
        vramTotalBytes: 4294967296,
        vramUsedBytes: 816033792,
        vramFreeBytes: 4294967296 - 816033792,
        gttTotalBytes: 14324957184,
        gttFreeBytes: 14324957184 - 14196736,
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('returns null when DRM directory has no VRAM files', () => {
    const dir = mkdtempSync(join(tmpdir(), 'drm-gpu-empty-'));
    try {
      expect(readDrmSysfsGpuMemory(dir)).toBeNull();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('parses nvidia-smi CSV output and selects the largest GPU', () => {
    const parsed = parseNvidiaSmiCsv(
      'NVIDIA GeForce GTX 1650, 4096, 512, 3584\nNVIDIA GeForce RTX 4090, 24576, 2048, 22528\n'
    );
    expect(parsed).toEqual({
      name: 'NVIDIA GeForce RTX 4090',
      vramTotalBytes: 24576 * 1024 * 1024,
      vramUsedBytes: 2048 * 1024 * 1024,
      vramFreeBytes: 22528 * 1024 * 1024,
      gttTotalBytes: null,
      gttFreeBytes: null,
    });
  });

  it('detects supported Whisper backends from DRM vendor IDs', () => {
    const amdDir = mkdtempSync(join(tmpdir(), 'drm-amd-'));
    const dualDir = mkdtempSync(join(tmpdir(), 'drm-dual-'));
    const emptyDir = mkdtempSync(join(tmpdir(), 'drm-empty-'));
    try {
      mkdirSync(join(amdDir, 'card0', 'device'), { recursive: true });
      writeFileSync(join(amdDir, 'card0', 'device', 'vendor'), '0x1002\n');
      expect(detectSupportedWhisperBackends(amdDir, { hasNvidiaSmi: false })).toEqual([
        'cpu',
        'vulkan',
      ]);

      mkdirSync(join(dualDir, 'card0', 'device'), { recursive: true });
      mkdirSync(join(dualDir, 'card1', 'device'), { recursive: true });
      writeFileSync(join(dualDir, 'card0', 'device', 'vendor'), '0x8086\n');
      writeFileSync(join(dualDir, 'card1', 'device', 'vendor'), '0x10de\n');
      expect(detectSupportedWhisperBackends(dualDir, { hasNvidiaSmi: false })).toEqual([
        'cpu',
        'nvidia',
        'vulkan',
      ]);

      // Unknown environment (no DRM cards & no nvidia-smi) -> null so UI shows all options
      expect(detectSupportedWhisperBackends(emptyDir, { hasNvidiaSmi: false })).toBeNull();
    } finally {
      rmSync(amdDir, { recursive: true, force: true });
      rmSync(dualDir, { recursive: true, force: true });
      rmSync(emptyDir, { recursive: true, force: true });
    }
  });
});
