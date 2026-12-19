import { fetchPlaylistDetail, addSongsToPlaylist, deleteSongsFromPlaylist, updatePlaylistOrder } from '../ncm/api.js';
import { getPlaylistTrackIds, assertPlaylistIndexComplete } from './playlist.js';
import { normalizeSongIds } from '../services/playlist-executor.js';

export async function readPlaylistSnapshot(pid) {
  const response = await fetchPlaylistDetail(pid);
  if (response?.code !== 200 || !response.playlist) throw new Error('无法读取当前歌单，请检查登录状态和网络');
  const playlist = response.playlist;
  const ids = normalizeSongIds(getPlaylistTrackIds(playlist));
  assertPlaylistIndexComplete(playlist.trackCount, ids);
  return { ids, name: playlist.name || '', playlist };
}

export const playlistRepository = {
  read: readPlaylistSnapshot,
  add: addSongsToPlaylist,
  delete: deleteSongsFromPlaylist,
  order: updatePlaylistOrder
};
