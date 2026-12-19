import { build } from 'esbuild';
let counter = 0;
export async function withMockApi(entry, api) {
  const key = `testApi${++counter}`;
  globalThis[key] = api;
  const names = ['fetchAccount', 'fetchPlaylistDetail', 'fetchSongDetailByIds', 'fetchAlbumDetail', 'fetchSongRedCount',
    'fetchSongCommentCounts', 'fetchCloudSongsByIds', 'addSongsToPlaylist', 'deleteSongsFromPlaylist', 'updatePlaylistOrder'];
  const result = await build({ entryPoints: [entry], bundle: true, write: false, platform: 'node', format: 'esm',
    plugins: [{ name: 'api-fixture', setup(builder) {
      builder.onLoad({ filter: /ncm[\\/]api\.js$/ }, () => ({ contents: names.map(name =>
        `export const ${name} = (...args) => globalThis.${key}.${name}(...args);`).join('\n') }));
    } }] });
  return import('data:text/javascript;base64,' + Buffer.from(result.outputFiles[0].text).toString('base64'));
}
