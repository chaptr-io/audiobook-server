import { describe, expect, test } from 'bun:test';
import {
  EMBED_TMP_PREFIX,
  INBOX_UPLOAD_TMP_PREFIX,
  ORG_DIR_TMP_PREFIX,
  ORG_TRACK_TMP_PREFIX,
  isInternalTempName,
} from './temp-names';

describe('temp-names', () => {
  test('none of the internal temp prefixes start with a dot (avoids SMB Hidden attribute)', () => {
    for (const prefix of [
      ORG_TRACK_TMP_PREFIX,
      ORG_DIR_TMP_PREFIX,
      INBOX_UPLOAD_TMP_PREFIX,
      EMBED_TMP_PREFIX,
    ]) {
      expect(prefix.startsWith('.')).toBe(false);
    }
  });

  test('isInternalTempName matches all internal temp prefixes', () => {
    expect(isInternalTempName(`${ORG_TRACK_TMP_PREFIX}abc123.m4b`)).toBe(true);
    expect(isInternalTempName(`${ORG_DIR_TMP_PREFIX}abc123`)).toBe(true);
    expect(isInternalTempName(`${INBOX_UPLOAD_TMP_PREFIX}abc123.tmp`)).toBe(true);
    expect(isInternalTempName(`${EMBED_TMP_PREFIX}book.m4b.deadbeef-0.tmp.m4b`)).toBe(true);
  });

  test('isInternalTempName does not match normal audiobook files or folders', () => {
    expect(isInternalTempName('Starship\'s Mage 10 - A Darker Magic - Part 01.m4b')).toBe(false);
    expect(isInternalTempName('_scifi')).toBe(false);
    expect(isInternalTempName('_inbox')).toBe(false);
    expect(isInternalTempName('cover.jpg')).toBe(false);
    expect(isInternalTempName('metadata.json')).toBe(false);
  });
});
