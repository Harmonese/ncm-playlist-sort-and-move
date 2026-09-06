import { weapiPost } from './request.js';

const read = (path, data, options) => weapiPost(path, data, { ...options, readOnly: true });
export const fetchPlaylistDetail = (pid, options) =>
  read('/api/v6/playlist/detail', { id: pid, n: 100000, s: 8 }, options);
export const fetchSongDetailByIds = (idObjs, options) =>
  read('/api/v3/song/detail', { c: JSON.stringify(idObjs) }, options);
export const updatePlaylistOrder = (pid, ids, options) =>
  weapiPost('/api/playlist/manipulate/tracks', { pid, trackIds: JSON.stringify(ids), op: 'update' }, options);
export const deleteSongsFromPlaylist = (pid, ids, options) =>
  weapiPost('/api/playlist/manipulate/tracks', { pid, trackIds: JSON.stringify(ids), op: 'del' }, options);
export const addSongsToPlaylist = (pid, ids, options) =>
  weapiPost('/api/playlist/manipulate/tracks', { pid, trackIds: JSON.stringify(ids), op: 'add' }, options);
export const fetchAlbumDetail = (albumId, options) => read(`/api/v1/album/${albumId}`, {}, options);
export const fetchSongRedCount = (songId, options) => read('/api/song/red/count', { songId }, options);
export const fetchSongCommentCounts = (songIds, options) => read('/api/resource/commentInfo/list', {
  resourceType: '4', resourceIds: JSON.stringify(songIds)
}, options);
