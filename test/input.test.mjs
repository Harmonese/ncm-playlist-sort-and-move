import test from 'node:test';
import assert from 'node:assert/strict';
import { parseIntegerInput, mergeVisibleOrder } from '../src/utils/input.js';

test('destructive range input rejects truncation, exponent notation and unsafe integers', () => {
  for (const value of ['', '1e2', '1.1', '-1', '9007199254740992', '1x']) {
    assert.throws(() => parseIntegerInput(value));
  }
  assert.equal(parseIntegerInput('100'), 100);
  assert.equal(parseIntegerInput('0'), 0);
  assert.throws(() => parseIntegerInput('0', { minimum: 1 }));
});

test('editing visible categories preserves hidden positions and no-change settings', () => {
  const saved = ['han', 'latin', 'kana', 'number'];
  assert.deepEqual(mergeVisibleOrder(saved, ['latin']), saved);
  assert.deepEqual(mergeVisibleOrder(saved, ['number', 'latin']), ['han', 'number', 'kana', 'latin']);
  assert.deepEqual(mergeVisibleOrder([], ['latin']), ['latin']);
});

test('playlist URL parsing validates routes and preserves large IDs as strings', async () => {
  const { parsePlaylistUrl } = await import('../src/utils/playlist-url.js');
  assert.equal(parsePlaylistUrl('https://music.163.com/#/playlist?id=9007199254740993'), '9007199254740993');
  assert.equal(parsePlaylistUrl('https://music.163.com/playlist?id=123'), '123');
  for (const url of ['https://music.163.com/song?id=123', 'https://music.163.com/playlist?id=1e2', 'invalid']) {
    assert.equal(parsePlaylistUrl(url), null);
  }
});
