import { createTransferManager } from './playlist-transfer.js';
import { playlistRepository } from '../data/playlist-repository.js';
import { listOperationHistory, persistOperationRecord } from '../settings/operation-history.js';
import { withPlaylistLock } from './locks.js';
export const transferWriter = createTransferManager({ repository: playlistRepository,
  history: { list: listOperationHistory, save: persistOperationRecord }, withLock: withPlaylistLock });
