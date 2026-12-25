/**
 * Shared internal temporary file and directory prefixes.
 *
 * IMPORTANT: None of these prefixes may start with `.` (a leading dot).
 * On SMB/CIFS mounts (e.g. Samba/NAS shares viewed from Windows), creating or
 * renaming a file with a leading `.` causes Samba to set the Windows DOS
 * Hidden (`H`) attribute, and renaming the file back to a normal non-dot
 * filename does NOT clear that attribute.
 */

export const ORG_TRACK_TMP_PREFIX = '__org-track-tmp-';
export const ORG_DIR_TMP_PREFIX = '__org-tmp-';
export const INBOX_UPLOAD_TMP_PREFIX = '__upload-';
export const EMBED_TMP_PREFIX = '__embed-tmp-';
export const CONVERT_TMP_PREFIX = '__convert-tmp-';
export const SIDECAR_TMP_PREFIX = '__sidecar-tmp-';
export const MOVE_TMP_PREFIX = '__move-tmp-';
export const CUE_TMP_PREFIX = '__cue-tmp-';

const INTERNAL_TEMP_PREFIXES = [
  ORG_TRACK_TMP_PREFIX,
  ORG_DIR_TMP_PREFIX,
  INBOX_UPLOAD_TMP_PREFIX,
  EMBED_TMP_PREFIX,
  CONVERT_TMP_PREFIX,
  SIDECAR_TMP_PREFIX,
  MOVE_TMP_PREFIX,
  CUE_TMP_PREFIX,
] as const;

export function isInternalTempName(name: string): boolean {
  for (const prefix of INTERNAL_TEMP_PREFIXES) {
    if (name.startsWith(prefix)) return true;
  }
  return false;
}
