import test from 'node:test';
import assert from 'node:assert/strict';

const { cmpByDate } = await import('../src/sort/date.js');

const song = (title, id, publishTime, album, albumId, albumTrackNo, albumDiscNo = 1) => ({
  title,
  artist: '',
  album,
  id,
  publishTime,
  albumId,
  albumTrackNo,
  albumDiscNo
});

test('date sorting keeps publication date as the primary key', () => {
  const songs = [
    song('Older', 1, 100, 'Alpha', 10, 1),
    song('Newer', 2, 200, 'Zeta', 20, 1)
  ];

  assert.deepEqual(
    songs.slice().sort(cmpByDate(true)).map(item => item.title),
    ['Newer', 'Older']
  );
  assert.deepEqual(
    songs.slice().sort(cmpByDate(false)).map(item => item.title),
    ['Older', 'Newer']
  );
});

test('album name sorting groups albums when publication dates match', () => {
  const songs = [
    song('Zeta song', 1, 100, 'Zeta', 20, 1),
    song('Alpha song', 2, 100, 'Alpha', 10, 1),
    song('Another Zeta song', 3, 100, 'Zeta', 20, 2)
  ];

  const orderedTitles = songs
    .slice()
    .sort(cmpByDate(false, { sortAlbumsByName: true }))
    .map(item => item.title);

  assert.deepEqual(orderedTitles, ['Alpha song', 'Another Zeta song', 'Zeta song']);
});

test('album track sorting follows album and disc order', () => {
  const songs = [
    song('Track two', 1, 100, 'Album', 10, 2, 1),
    song('Track one', 2, 100, 'Album', 10, 1, 1),
    song('Disc two', 3, 100, 'Album', 10, 1, 2)
  ];

  const orderedTitles = songs
    .slice()
    .sort(cmpByDate(false, { sortAlbumsByName: true, sortAlbumTracks: true }))
    .map(item => item.title);

  assert.deepEqual(orderedTitles, ['Track one', 'Track two', 'Disc two']);
});

test('album track sorting is ignored unless album name sorting is enabled', () => {
  const songs = [
    song('Track two', 1, 100, 'Album', 10, 2),
    song('Track one', 2, 100, 'Album', 10, 1)
  ];

  const orderedTitles = songs
    .slice()
    .sort(cmpByDate(false, { sortAlbumsByName: false, sortAlbumTracks: true }))
    .map(item => item.title);

  assert.deepEqual(orderedTitles, ['Track one', 'Track two']);
});

test('same-named distinct albums have a transitive track ordering', () => {
  const items = [
    song('Z', 1, 100, 'Same', 10, 1),
    song('A', 2, 100, 'Same', 10, 2),
    song('M', 3, 100, 'Same', 20, 1),
    song('B', 4, 100, 'Same', null, 3)
  ];
  const compare = cmpByDate(false, { sortAlbumsByName: true, sortAlbumTracks: true });
  for (const a of items) for (const b of items) for (const c of items) {
    assert.equal(Math.sign(compare(a, b)) + Math.sign(compare(b, a)), 0);
    if (compare(a, b) <= 0 && compare(b, c) <= 0) assert.ok(compare(a, c) <= 0);
  }
});

test('missing dates follow known dates in both directions, including pre-epoch releases', () => {
  for (const descending of [true, false]) {
    const compare = cmpByDate(descending);
    for (const missing of [undefined, 0, NaN, 'invalid']) {
      for (const known of [-100, 100]) {
        assert.ok(compare({ publishTime: missing }, { publishTime: known }) > 0);
      }
    }
  }
});

test('missing dates can be placed first or last independently of direction', () => {
  const items = [{ id: '1', title: 'unknown', publishTime: 0 }, { id: '2', title: 'old', publishTime: -100 },
    { id: '3', title: 'new', publishTime: 100 }, { id: '4', title: 'also unknown', publishTime: null }];
  for (const descending of [true, false]) {
    for (const missingDatePosition of ['first', 'last']) {
      const sorted = items.slice().sort(cmpByDate(descending, { missingDatePosition }));
      const unknown = sorted.filter(item => !item.publishTime);
      assert.deepEqual(missingDatePosition === 'first' ? sorted.slice(0, 2) : sorted.slice(-2), unknown);
      assert.deepEqual(sorted.filter(item => item.publishTime).map(item => item.id), descending ? ['3', '2'] : ['2', '3']);
      const cmp = cmpByDate(descending, { missingDatePosition });
      for (const a of items) for (const b of items) for (const c of items) {
        if (cmp(a,b) <= 0 && cmp(b,c) <= 0) assert.ok(cmp(a,c) <= 0);
      }
    }
  }
});
