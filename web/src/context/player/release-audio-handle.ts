export const AUDIO_HANDLE_RELEASE_DELAY_MS = 150;

export interface ReleasablePlayer {
  book: { id: string } | null;
  closePlayer: () => void;
}

/**
 * Release open audio handles (Web/ExoPlayer) before file-mutating book operations
 * (organize, move, delete/trash, convert, embed, file delete) so SMB/CIFS locks clear.
 */
export async function releasePlayerIfTargetingBooks(
  player: ReleasablePlayer,
  targetBookIds: Iterable<string>,
  delayMs = AUDIO_HANDLE_RELEASE_DELAY_MS
): Promise<boolean> {
  const activeBookId = player.book?.id;
  if (!activeBookId) return false;

  let targeted = false;
  for (const id of targetBookIds) {
    if (id === activeBookId) {
      targeted = true;
      break;
    }
  }
  if (!targeted) return false;

  player.closePlayer();
  if (delayMs > 0) {
    await new Promise((resolve) => globalThis.setTimeout(resolve, delayMs));
  }
  return true;
}
