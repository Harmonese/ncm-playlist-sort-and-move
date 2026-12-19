import { weapiPost } from './request.js';
import { createNcmApi } from './api-client.js';

export const {
  fetchAccount, fetchPlaylistDetail, fetchSongDetailByIds, fetchCloudSongsByIds, updatePlaylistOrder,
  deleteSongsFromPlaylist, addSongsToPlaylist, fetchAlbumDetail,
  fetchSongRedCount, fetchSongCommentCounts
} = createNcmApi(weapiPost);
