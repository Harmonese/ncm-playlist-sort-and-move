import { createPlaylistExecutor } from './playlist-executor.js';
import { withPlaylistLock } from './locks.js';
import { playlistRepository } from '../data/playlist-repository.js';
import { listOperationHistory, persistOperationRecord } from '../settings/operation-history.js';

export const playlistWriter = createPlaylistExecutor({
  repository: playlistRepository,
  history: { list: listOperationHistory, save: persistOperationRecord },
  withLock: withPlaylistLock
});

export async function commitPlaylistChange({ pid, originalSongIds, targetIds, playlistName, operation = 'sort', signal, onProgress }) {
  const result = await playlistWriter.execute({ pid, beforeIds: originalSongIds, targetIds,
    playlistName, operation, signal, onProgress });
  return { code: 200, ...result };
}
