const names = { '1': 'delta', '2': 'charlie', '3': 'bravo', '4': 'alpha', '5': 'echo', '9': 'foxtrot' };
const song = id => ({ id: String(id), name: names[id] || `song-${id}`, ar: [{ id: 1, name: 'Artist A' }], al: { id: 1, name: 'Album' }, publishTime: 100, popularity: 50 });
export function installAccount() {
  globalThis.account = { lists: { '10': ['1', '2', '3'], '20': ['5'] }, storage: {}, events: [], fail: null };
  globalThis.GM_getValue = key => structuredClone(account.storage[key]);
  globalThis.GM_setValue = (key, value) => {
    if (account.failStorage) throw new Error('storage failure');
    account.storage[key] = structuredClone(value);
  };
  const change = kind => async (pid, ids) => {
    account.events.push({ pid: String(pid), kind, ids: [...ids] });
    if (account.fail === kind) throw new Error(`injected ${kind} failure`);
    if (kind === 'add') account.lists[pid].push(...ids.map(String));
    if (kind === 'delete') account.lists[pid] = account.lists[pid].filter(id => !ids.map(String).includes(id));
    if (kind === 'order') account.lists[pid] = ids.map(String);
    return { code: 200 };
  };
  globalThis.accountApi = {
    fetchAccount: async () => ({ code: 200, account: { id: 42 }, profile: { nickname: "Test" } }),
    fetchPlaylistDetail: async pid => ({ code: 200, playlist: { name: `Playlist ${pid}`,
      trackCount: account.lists[pid].length, trackIds: account.lists[pid].map(id => ({ id })), tracks: account.lists[pid].map(song) } }),
    fetchSongDetailByIds: async ids => ({ code: 200, songs: ids.map(item => song(item.id)) }),
    fetchAlbumDetail: async () => ({ code: 200, album: { publishTime: 100 }, songs: [song('9')] }),
    fetchSongRedCount: async () => ({ code: 200, data: { count: 5 } }),
    fetchSongCommentCounts: async ids => ({ code: 200, data: ids.map(id => ({ resourceId: id, commentCount: 5 })) }),
    addSongsToPlaylist: change('add'), deleteSongsFromPlaylist: change('delete'), updatePlaylistOrder: change('order')
  };
  globalThis.runWorkflow = (name, pid = '10') => {
    globalThis.workflowDone = false; globalThis.workflowError = null;
    globalThis.workflow[name](pid).catch(error => { globalThis.workflowError = error.message; })
      .finally(() => { globalThis.workflowDone = true; });
  };
}
