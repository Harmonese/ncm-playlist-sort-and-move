import test from 'node:test';
import assert from 'node:assert/strict';
import { PlaylistEditorModel, parseCommandFile } from '../src/editor/model.js';
import { resolveCommand } from '../src/data/playlist-plan.js';

const options = { resolveCommand: (command, plan) => resolveCommand(command, {
  fetchAlbum: async () => ({ code: 200, songs: [{ id: '8' }, { id: '9' }] }),
  sortConfig: { random: true, randomFn: () => 0 }
}) };

test('replay materializes selected insertion, album expansion and random ordering', async () => {
  const original = new PlaylistEditorModel('song 1\nsong 2\nsong 3', options);
  original.select('1');
  await original.execute('song 4');
  await original.execute('album 42');
  await original.execute('sort random');
  const replay = original.exportReplay();
  assert.ok(!replay.includes('album 42'));
  assert.ok(!replay.includes('sort random'));
  const imported = new PlaylistEditorModel('song 20', options);
  await imported.importFile(replay);
  assert.deepEqual(imported.ids, original.ids);
});

test('import is atomic across validation, execution and metadata failures', async () => {
  const editor = new PlaylistEditorModel('song 1\nsong 2', options);
  for (const text of ['remove 1\nsong 2', 'remove 1\nmove 9 9 0']) {
    await assert.rejects(editor.importFile(text));
    assert.deepEqual(editor.ids, ['1', '2']);
    assert.equal(editor.undoStack.length, 0);
  }
  editor.resolveSongItems = async () => { throw new Error('missing song'); };
  await assert.rejects(editor.importFile('clear\nsong 9'));
  assert.deepEqual(editor.ids, ['1', '2']);
});

test('undo and redo preserve replay history as well as visible order', async () => {
  const editor = new PlaylistEditorModel('song 1\nsong 2', options);
  const initial = editor.exportReplay();
  await editor.execute('swap 1 2');
  const changed = editor.exportReplay();
  await editor.undo(); assert.equal(editor.exportReplay(), initial);
  await editor.redo(); assert.equal(editor.exportReplay(), changed);
});

test('file versions are checked and empty snapshots are portable', async () => {
  assert.throws(() => parseCommandFile('# ncm-playlist-command: 999\nclear'), /版本/);
  const editor = new PlaylistEditorModel('', options);
  const imported = new PlaylistEditorModel('song 1', options);
  await imported.importFile(editor.exportSnapshot());
  assert.deepEqual(imported.ids, []);
});

test('invalid metadata and failed draft persistence never commit a command', async () => {
  const editor = new PlaylistEditorModel('song 1', { ...options,
    resolveSongItems: async ids => ids.filter(id => id !== '9').map(id => ({ id })) });
  await assert.rejects(editor.execute('song 9'), /不完整/);
  assert.deepEqual(editor.ids, ['1']);
  editor.onSave = async () => { throw new Error('storage failed'); };
  await assert.rejects(editor.execute('song 2'), /storage/);
  assert.deepEqual(editor.ids, ['1']);
});

test('large snapshot import batches appends without rebuilding every intermediate plan', async () => {
  const editor = new PlaylistEditorModel('', options);
  const ids = Array.from({ length: 5000 }, (_, index) => String(index + 1));
  await editor.importFile(`clear\n${ids.map(id => `song ${id}`).join('\n')}`);
  assert.deepEqual(editor.ids, ids);
  assert.equal(editor.undoStack.length, 1);
});

test('skip-duplicates policy materializes only newly inserted IDs for replay', async () => {
  const editor = new PlaylistEditorModel('song 8', options);
  editor.duplicatePolicy = 'skip';
  await editor.execute('album 42');
  assert.deepEqual(editor.ids, ['8', '9']);
  const replay = new PlaylistEditorModel('', options);
  await replay.importFile(editor.exportReplay());
  assert.deepEqual(replay.ids, ['8', '9']);
});

test('cancelling a pending command rolls back and does not save a partial draft', async () => {
  let release;
  const editor = new PlaylistEditorModel('song 1', { ...options,
    resolveCommand: async (...args) => { await new Promise(resolve => { release = resolve; }); return options.resolveCommand(...args); }
  });
  const execution = editor.execute('song 2');
  editor.cancel(); release();
  await assert.rejects(execution, /取消/);
  assert.deepEqual(editor.ids, ['1']);
  assert.equal(editor.undoStack.length, 0);
});
