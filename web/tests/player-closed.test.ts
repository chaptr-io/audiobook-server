import { describe, expect, it } from 'bun:test';
import {
  PLAYER_CLOSED_STORAGE_KEY,
  readPlayerClosed,
  writePlayerClosed,
} from '../src/lib/player-closed';

function createMemoryStorage(initial: Record<string, string> = {}) {
  const data = new Map<string, string>(Object.entries(initial));
  return {
    data,
    getItem(key: string) {
      return data.get(key) ?? null;
    },
    setItem(key: string, value: string) {
      data.set(key, value);
    },
    removeItem(key: string) {
      data.delete(key);
    },
  };
}

describe('player-closed storage', () => {
  it('returns false when storage is empty, null, or not literally "true"', () => {
    expect(readPlayerClosed(null)).toBe(false);
    expect(readPlayerClosed(createMemoryStorage())).toBe(false);
    expect(readPlayerClosed(createMemoryStorage({ [PLAYER_CLOSED_STORAGE_KEY]: 'false' }))).toBe(
      false
    );
    expect(readPlayerClosed(createMemoryStorage({ [PLAYER_CLOSED_STORAGE_KEY]: '1' }))).toBe(
      false
    );
  });

  it('persists true and removes the key when set to false', () => {
    const storage = createMemoryStorage();

    writePlayerClosed(true, storage);
    expect(storage.data.get(PLAYER_CLOSED_STORAGE_KEY)).toBe('true');
    expect(readPlayerClosed(storage)).toBe(true);

    writePlayerClosed(false, storage);
    expect(storage.data.has(PLAYER_CLOSED_STORAGE_KEY)).toBe(false);
    expect(readPlayerClosed(storage)).toBe(false);
  });

  it('ignores storage exceptions gracefully', () => {
    const throwingStorage = {
      getItem() {
        throw new Error('storage blocked');
      },
      setItem() {
        throw new Error('quota exceeded');
      },
      removeItem() {
        throw new Error('storage blocked');
      },
    };

    expect(readPlayerClosed(throwingStorage)).toBe(false);
    expect(() => writePlayerClosed(true, throwingStorage)).not.toThrow();
    expect(() => writePlayerClosed(false, throwingStorage)).not.toThrow();
    expect(() => writePlayerClosed(true, null)).not.toThrow();
    expect(() => writePlayerClosed(false, null)).not.toThrow();
  });
});
