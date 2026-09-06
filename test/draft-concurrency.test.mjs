import test from 'node:test';
import assert from 'node:assert/strict';
import { loadPlaylistScript, savePlaylistScript, discardPlaylistScriptChanges, exportRawPlaylistScript, PLAYLIST_SCRIPT_SETTINGS_PREFIX } from '../src/settings/playlist-script.js';
let storage;
test.beforeEach(() => {
  storage = new Map();
  globalThis.GM_getValue = key => structuredClone(storage.get(key));
  globalThis.GM_setValue = (key, value) => storage.set(key, structuredClone(value));
});
const draft = text => ({ scriptText: text, appliedSongIds: ['1'], appliedScriptText: 'song 1' });

test('raw draft export preserves malformed storage without rewriting it', async () => {
  const raw = { scriptText: 42, unknown: ['keep', null] };
  storage.set(PLAYLIST_SCRIPT_SETTINGS_PREFIX + '10', raw);
  await assert.rejects(loadPlaylistScript('10'), /损坏/);
  assert.deepEqual(JSON.parse(await exportRawPlaylistScript('10')).raw, raw);
  assert.deepEqual(storage.get(PLAYLIST_SCRIPT_SETTINGS_PREFIX + '10'), raw);
});

test('concurrent editors cannot silently overwrite the same draft revision', async () => {
  await savePlaylistScript('p', draft('song 1'));
  const saved = await loadPlaylistScript('p');
  const first = savePlaylistScript('p', draft('song 2'), { expectedUpdatedAt: saved.updatedAt });
  const second = savePlaylistScript('p', draft('song 3'), { expectedUpdatedAt: saved.updatedAt });
  assert.equal(await first, true);
  await assert.rejects(second, /其他编辑窗口/);
  assert.equal((await loadPlaylistScript('p')).scriptText, 'song 2');
});

test('acknowledging a remote apply preserves a newer draft from another editor', async () => {
  await savePlaylistScript('p', draft('song 1'));
  const saved = await loadPlaylistScript('p');
  await savePlaylistScript('p', draft('song 3'));
  await savePlaylistScript('p', { scriptText: 'song 2', appliedSongIds: ['2'], appliedScriptText: 'song 2' },
    { expectedUpdatedAt: saved.updatedAt, preserveNewerDraft: true });
  const result = await loadPlaylistScript('p');
  assert.equal(result.scriptText, 'song 3');
  assert.deepEqual(result.appliedSongIds, ['2']);
});

for (const baselineExists of [false, true]) {
  test(`discard restores opening draft (existing: ${baselineExists}) and rejects stale revisions`, async () => {
    if (baselineExists) await savePlaylistScript('p', draft('song 1'));
    const baseline = await loadPlaylistScript('p');
    await savePlaylistScript('p', draft('song 2'));
    const edited = await loadPlaylistScript('p');
    await discardPlaylistScriptChanges('p', baseline, edited.updatedAt);
    const restored = await loadPlaylistScript('p');
    assert.equal(restored?.scriptText ?? null, baseline?.scriptText ?? null);
    if (baselineExists) assert.ok(restored.updatedAt > edited.updatedAt);
    await savePlaylistScript('p', draft('song 3'));
    await assert.rejects(discardPlaylistScriptChanges('p', baseline, restored?.updatedAt ?? null), /其他编辑窗口/);
    assert.equal((await loadPlaylistScript('p')).scriptText, 'song 3');
  });
}
