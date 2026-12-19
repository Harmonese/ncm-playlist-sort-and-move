// Shared endpoint definitions; browser and CLI provide their own transport.
export function createNcmApi(post) {
  const read = (path, data, options) => post(path, data, { ...options, readOnly: true });
  return {
    fetchAccount: options => read('/api/nuser/account/get', {}, options),
    fetchUserPlaylists: (uid, options) => read('/api/user/playlist', { uid, limit: 1000, offset: 0 }, options),
    fetchPlaylistDetail: (pid, options) => read('/api/v6/playlist/detail', { id: pid, n: 100000, s: 8 }, options),
    fetchSongDetailByIds: (ids, options) => read('/api/v3/song/detail', { c: JSON.stringify(ids) }, options),
    fetchCloudSongsByIds: (songIds, options) => read('/api/v1/cloud/get/byids', { songIds }, options),
    updatePlaylistOrder: (pid, ids, options) => post('/api/playlist/manipulate/tracks', { pid, trackIds: JSON.stringify(ids), op: 'update' }, options),
    deleteSongsFromPlaylist: (pid, ids, options) => post('/api/playlist/manipulate/tracks', { pid, trackIds: JSON.stringify(ids), op: 'del' }, options),
    addSongsToPlaylist: (pid, ids, options) => post('/api/playlist/manipulate/tracks', { pid, trackIds: JSON.stringify(ids), op: 'add' }, options),
    fetchAlbumDetail: (id, options) => read('/api/v1/album/' + id, {}, options),
    fetchSongRedCount: (songId, options) => read('/api/song/red/count', { songId }, options),
    fetchSongCommentCounts: (ids, options) => read('/api/resource/commentInfo/list', { resourceType: '4', resourceIds: JSON.stringify(ids) }, options)
  };
}
