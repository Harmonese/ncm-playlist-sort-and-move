const SONGS = [
  { id: '1', title: 'delta', artist: 'Artist A', album: 'Album A' },
  { id: '2', title: 'charlie', artist: 'Artist A', album: 'Album A' },
  { id: '3', title: 'bravo', artist: 'Artist B', album: 'Album B' },
  { id: '4', title: 'alpha', artist: 'Artist B', album: 'Album B' },
  { id: '5', title: 'echo', artist: 'Artist C', album: 'Album C' },
  { id: '9', title: 'foxtrot', artist: 'Artist D', album: 'Album D' }
].map((item, index) => ({ ...item, originalIndex: index }));

const songMap = new Map(SONGS.map(item => [item.id, item]));

function installGreaseMonkeyStubs() {
  globalThis.GM_addStyle = (cssText) => {
    const style = document.createElement('style');
    style.textContent = cssText;
    document.head.appendChild(style);
  };
}

installGreaseMonkeyStubs();

function getSongItems(ids) {
  return ids.map(id => songMap.get(String(id)) || {
    id: String(id),
    title: `song-${id}`,
    artist: 'Unknown Artist',
    album: 'Unknown Album',
    originalIndex: Number(id)
  });
}

const initialScript = 'song 1\nsong 2\nsong 3\nsong 4\nsong 5';
const sortSettings = {
  title: { directStringCompare: true },
  date: { descending: true },
  artist: { sortArtistsByName: true, sortSameArtistByDate: false },
  heat: { metric: 'popularity', descending: true }
};

const [
  { installStyles },
  { showPlaylistScriptDialog },
  { showFunctionMenu },
  {
    applyCommand,
    createSongPlan,
    resolveCommand: resolvePlanCommand,
    resolvePlaylistCommands,
    resolveSortConfig
  },
  { buildPlaylistScript }
] = await Promise.all([
  import('../../src/ui/styles.js'),
  import('../../src/ui/dialogs.js'),
  import('../../src/ui/menu.js'),
  import('../../src/data/playlist-plan.js'),
  import('../../src/data/playlist-script-protocol.js')
]);

installStyles();

async function resolveSongItems(ids) {
  if (ids.some(id => globalThis.__invalidIds?.includes(String(id)))) throw new Error("歌曲详情不完整");
  return getSongItems(ids);
}

async function fetchAlbum(albumId) {
  if (String(albumId) !== '42') {
    return { code: 200, album: { name: 'Empty Album', songs: [] } };
  }
  return {
    code: 200,
    album: {
      name: 'Test Album',
      artist: { name: 'Artist E' },
      songs: [
        { id: 9, name: 'foxtrot', ar: [{ name: 'Artist D' }], al: { name: 'Album D', id: 9 } }
      ]
    }
  };
}

async function resolveCommand(command, plan) {
  if (globalThis.__pauseCommand) await new Promise(resolve => { globalThis.__releaseCommand = resolve; });
  if (command.type !== 'sort') {
    return resolvePlanCommand(command, { fetchAlbum });
  }
  const sortItems = await resolveSongItems(plan.songIds);
  const sortConfig = resolveSortConfig(command, sortSettings);
  return resolvePlanCommand(command, { sortConfig, sortItems, fetchAlbum });
}

globalThis.openPlaylistScriptDialog = (options = {}) => {
  const dialogPromise = showPlaylistScriptDialog(options.scriptText ?? initialScript, {
    playlistName: '浏览器回归测试歌单',
    currentCount: 5,
    currentItems: getSongItems(['1', '2', '3', '4', '5']),
    resolveScript: commands => resolvePlaylistCommands(commands, { fetchAlbum }),
    resolveCommand,
    resolveSongItems,
    onSave: async text => { globalThis.__savedDraft = text; },
    ...options
  });
  globalThis.__lastDialogPromise = dialogPromise;
  dialogPromise.then(result => {
    globalThis.__lastDialogResult = result;
  });
  return dialogPromise;
};

globalThis.openFunctionMenu = () => showFunctionMenu('test-playlist');

globalThis.playlistScriptHarness = {
  buildPlaylistScript,
  createSongPlan,
  applyCommand
};

globalThis.__browserHarnessReady = true;
