import test from 'node:test';
import assert from 'node:assert/strict';
import { withMockApi } from './helpers/bundle.mjs';
import { mapConcurrent, ExpiringCache } from '../src/data/tasks.js';

test('song detail access chunks IDs, bounds concurrency and reassembles exact original order', async () => {
  let active = 0, maximum = 0;
  const batches = [];
  const { fetchSongItems } = await withMockApi('src/data/song-details.js', {
    fetchSongDetailByIds: async ids => {
      batches.push(ids.length); maximum = Math.max(maximum, ++active);
      await new Promise(resolve => setTimeout(resolve, 2)); active--;
      return { code: 200, songs: [...ids].reverse().map(item => ({ id: item.id, name: item.id })) };
    }
  });
  const ids = Array.from({ length: 2600 }, (_, i) => String(i + 1));
  const result = await fetchSongItems(ids);
  assert.deepEqual(result.map(item => String(item.id)), ids);
  assert.ok(batches.every(length => length <= 500));
  assert.ok(maximum <= 3);
});

test('partially missing song details cannot become a writable smaller list', async () => {
  const { fetchSongItems } = await withMockApi('src/data/song-details.js', {
    fetchSongDetailByIds: async () => ({ code: 200, songs: [{ id: '1' }] })
  });
  await assert.rejects(fetchSongItems(['1', '2']), /缺少 1 首：2/);
});

test('zero and failed album dates are cached once per album, with explicit missing counts', async () => {
  let calls = 0;
  const { ensurePublishTimes, clearPublishTimeCache } = await withMockApi('src/data/publish-time.js', {
    fetchAlbumDetail: async () => { calls++; return { code: 200, album: { publishTime: 0 } }; }
  });
  const items = Array.from({ length: 30 }, () => ({ albumId: '1', publishTime: 0 }));
  const summary = await ensurePublishTimes(items);
  assert.equal(calls, 1); assert.equal(summary.missing, 30);
  await ensurePublishTimes(items); assert.equal(calls, 1);
  clearPublishTimeCache(); await ensurePublishTimes(items); assert.equal(calls, 2);
});

test('heat responses never coerce null into zero and can be explicitly refreshed', async () => {
  let calls = 0;
  const { ensureRedCounts } = await withMockApi('src/data/heat.js', {
    fetchSongRedCount: async () => { calls++; return { code: 200, data: { count: calls === 1 ? null : 7 } }; }
  });
  const items = [{ id: '1' }];
  assert.equal((await ensureRedCounts(items)).missing, 1);
  assert.equal(items[0].redCount, null);
  await ensureRedCounts(items); assert.equal(calls, 1);
  await ensureRedCounts(items, { refresh: true }); assert.equal(items[0].redCount, 7);
});

test('cancellation stops queued work and waits for active workers to settle', async () => {
  const controller = new AbortController();
  let started = 0, finished = 0;
  await assert.rejects(mapConcurrent([1, 2, 3, 4, 5], async () => {
    started++; controller.abort(); await new Promise(resolve => setTimeout(resolve, 1)); finished++;
  }, { concurrency: 2, signal: controller.signal }), /取消/);
  assert.equal(started, 1); assert.equal(finished, 1);
});

test('expired entries are discarded', () => {
  const cache = new ExpiringCache(); cache.set('1', 3, -1);
  assert.equal(cache.get('1'), undefined);
});
