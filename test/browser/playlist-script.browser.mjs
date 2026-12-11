import assert from 'node:assert/strict';
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { chromium } from 'playwright';
import { build } from 'esbuild';
import { createEditor } from '../../src/cli/editor.js';
import { configureRequestClient } from '../../src/ncm/request.js';
let workflowBundle = '';

const repositoryRoot = fileURLToPath(new URL('../../', import.meta.url));
const mimeTypes = {
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8'
};

function createStaticServer() {
  return createServer(async (request, response) => {
    const requestPath = decodeURIComponent((request.url || '/').split('?')[0]);
    if (requestPath === '/test/workflow.bundle.js') {
      response.writeHead(200, { 'Content-Type': 'text/javascript' }); response.end(workflowBundle); return;
    }
    const relativePath = requestPath === '/' ? '/test/browser/playlist-script-harness.html' : requestPath;
    const filePath = normalize(join(repositoryRoot, `.${relativePath}`));
    const rootWithSeparator = repositoryRoot.endsWith(sep) ? repositoryRoot : `${repositoryRoot}${sep}`;

    if (!filePath.startsWith(rootWithSeparator) || !existsSync(filePath) || !statSync(filePath).isFile()) {
      response.writeHead(404);
      response.end('Not found');
      return;
    }

    response.writeHead(200, {
      'Content-Type': mimeTypes[extname(filePath)] || 'application/octet-stream',
      'Cache-Control': 'no-store'
    });
    createReadStream(filePath).pipe(response);
  });
}

let server;
let browser;
let page;
let baseUrl;

test.before(async () => {
  const apiNames = ['fetchAccount', 'fetchPlaylistDetail', 'fetchSongDetailByIds', 'fetchAlbumDetail', 'fetchSongRedCount', 'fetchSongCommentCounts',
    'addSongsToPlaylist', 'deleteSongsFromPlaylist', 'updatePlaylistOrder'];
  const bundled = await build({ stdin: { contents: `
    import { editPlaylistScript } from './src/operations/playlist-script.js';
    import { restoreLastOrder } from './src/operations/restore-order.js';
    import { sortByPublishDate } from './src/operations/sort-by-date.js';
    import { sortByTitle } from './src/operations/sort-by-title.js';
    import { transferSongs } from './src/operations/transfer.js';
    import { batchDeleteSongs } from './src/operations/batch-delete.js';
    import { exchangeFiles } from './src/operations/file-exchange.js';
    import { playlistWriter } from './src/services/playlist-writer.js';
    import { transferWriter } from './src/services/transfer-writer.js';
    import * as pinyinPro from 'pinyin-pro';
    import { toSongItem } from './src/data/song.js';
    import { createSongPlan, applyCommand, resolveSortConfig } from './src/data/playlist-plan.js';
    import { parseCommandLine } from './src/data/playlist-script-protocol.js';
    globalThis.pinyinPro = pinyinPro;
    globalThis.paritySort = ({songs, command, settings}) => {
      const items = songs.map(toSongItem);
      const parsed = parseCommandLine(command);
      return applyCommand(createSongPlan(items.map(x=>String(x.id)),items),
        {type:'sort',command:parsed,sortConfig:resolveSortConfig(parsed,settings),items}).songIds;
    };
    globalThis.writers = { playlistWriter, transferWriter };
    globalThis.workflow = { sortByPublishDate, editPlaylistScript, restoreLastOrder, sortByTitle, transferSongs, batchDeleteSongs, exchangeFiles };
  `, resolveDir: repositoryRoot }, bundle: true, write: false, format: 'iife', platform: 'browser', plugins: [{ name: 'fake-account-api', setup(builder) {
    builder.onLoad({ filter: /ncm\/api\.js$/ }, () => ({ contents: apiNames.map(name =>
      `export const ${name} = (...args) => globalThis.accountApi.${name}(...args);`).join('\n') }));
  } }] });
  workflowBundle = bundled.outputFiles[0].text;
  server = createStaticServer();
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  baseUrl = `http://127.0.0.1:${address.port}`;
  browser = await chromium.launch({ headless: true });
  const context = await browser.newContext();
  page = await context.newPage();
  await page.goto(`${baseUrl}/test/browser/playlist-script-harness.html`);
  await page.waitForFunction(() => window.__browserHarnessReady === true);
});

test.after(async () => {
  await browser?.close();
  await new Promise((resolve, reject) => {
    if (!server) {
      resolve();
      return;
    }
    server.close(error => (error ? reject(error) : resolve()));
  });
});

async function openDialog(options = {}) {
  await page.evaluate(options => { window.openPlaylistScriptDialog(options); }, options);
  await page.locator('#playlist-script-command-input').waitFor();
  await page.waitForFunction(() => !document.querySelector('#playlist-script-command-input').disabled);
}

async function waitForDraft(value) {
  await page.waitForFunction(expected => window.__savedDraft === expected, value);
}

async function command(text, click = false) {
  const input = page.locator('#playlist-script-command-input');
  await input.fill(text);
  if (click) await page.getByRole('button', { name: '执行命令', exact: true }).click();
  else await input.press('Enter');
  await page.waitForFunction(() => !document.querySelector('#playlist-script-command-input').disabled);
}

test.beforeEach(async () => {
  await page.reload();
  await page.waitForFunction(() => window.__browserHarnessReady === true);
});

test('real SweetAlert editor supports both click and Enter, with undo and redo', async () => {
  await openDialog();
  await command('move 2 4 0', true);
  await waitForDraft('song 2\nsong 3\nsong 4\nsong 1\nsong 5');
  await command('sort title 2 4');
  await waitForDraft('song 2\nsong 4\nsong 3\nsong 1\nsong 5');
  await page.getByRole('button', { name: '撤销', exact: true }).click();
  await waitForDraft('song 2\nsong 3\nsong 4\nsong 1\nsong 5');
  await page.getByRole('button', { name: '重做', exact: true }).click();
  await waitForDraft('song 2\nsong 4\nsong 3\nsong 1\nsong 5');
});

test('opening and scrolling never select an implicit insertion target', async () => {
  await openDialog();
  assert.equal(await page.locator('[aria-selected="true"]').count(), 0);
  await page.locator('#playlist-script-live-preview').evaluate(node => { node.scrollTop = 100; });
  await command('song 9');
  await waitForDraft('song 1\nsong 2\nsong 3\nsong 4\nsong 5\nsong 9');
});

test('explicit selection anchors insertion and visible rows display original indexes', async () => {
  await openDialog();
  await page.locator('[data-source-line="3"]').click();
  await command('song 9');
  await waitForDraft('song 1\nsong 2\nsong 3\nsong 9\nsong 4\nsong 5');
  assert.equal(await page.locator('[data-source-line="4"] .ncm-editor-index').textContent(), '4');
  assert.match(await page.locator('[data-source-line="4"]').textContent(), /foxtrot/);
});

test('invalid metadata rolls back the command and blocks confirmation until corrected', async () => {
  await openDialog();
  await page.evaluate(() => { window.__invalidIds = ['9']; });
  await command('song 9');
  assert.match(await page.locator('#playlist-editor-error').textContent(), /不完整/);
  assert.equal(await page.locator('.swal2-confirm').isDisabled(), true);
  await waitForDraft('song 1\nsong 2\nsong 3\nsong 4\nsong 5');
  await command('remove 5');
  assert.equal(await page.locator('.swal2-confirm').isEnabled(), true);
});

test('pending commands disable confirm, cancel and other mutation controls', async () => {
  await openDialog();
  await page.evaluate(() => { window.__pauseCommand = true; });
  await page.locator('#playlist-script-command-input').fill('album 42');
  await page.locator('#playlist-script-command-input').press('Enter');
  assert.equal(await page.locator('.swal2-confirm').isDisabled(), true);
  assert.equal(await page.locator('.swal2-cancel').isDisabled(), true);
  assert.equal(await page.locator('.swal2-deny').isDisabled(), true);
  assert.equal(await page.locator('#playlist-script-upload').isDisabled(), true);
  await page.evaluate(() => { window.__pauseCommand = false; window.__releaseCommand(); });
  await waitForDraft('song 1\nsong 2\nsong 3\nsong 4\nsong 5\nsong 9');
  assert.equal(await page.locator('.swal2-confirm').isEnabled(), true);
});

test('complete result is downloadable before any edit and can be imported', async () => {
  await openDialog();
  const downloaded = page.waitForEvent('download');
  await page.locator('#playlist-script-download').click();
  const file = await downloaded;
  const { readFile } = await import('node:fs/promises');
  const text = await readFile(await file.path(), 'utf8');
  assert.match(text, /clear\nsong 1\nsong 2/);
  await command('clear');
  await page.locator('#playlist-script-file-input').setInputFiles({ name: 'roundtrip.nplc', mimeType: 'text/plain', buffer: Buffer.from(text) });
  await waitForDraft('song 1\nsong 2\nsong 3\nsong 4\nsong 5');
});

test('a failed file import leaves both draft and undo history unchanged', async () => {
  await openDialog();
  await page.locator('#playlist-script-file-input').setInputFiles({ name: 'bad.nplc', mimeType: 'text/plain', buffer: Buffer.from('remove 1\nsong 2') });
  await page.waitForFunction(() => document.querySelector('#playlist-editor-error').textContent.includes('重复'));
  await waitForDraft('song 1\nsong 2\nsong 3\nsong 4\nsong 5');
  assert.equal(await page.locator('#playlist-undo').isDisabled(), true);
});

test('search, multiselect and selected sorting preserve unselected slots', async () => {
  await openDialog();
  await page.locator('[data-select="1"]').check();
  await page.locator('[data-select="4"]').check();
  await page.locator('#playlist-sort-selected').click();
  await waitForDraft('song 4\nsong 2\nsong 3\nsong 1\nsong 5');
  await page.locator('#playlist-search').fill('Artist C');
  assert.equal(await page.locator('[data-song-id]').count(), 1);
  assert.equal(await page.locator('[data-song-id]').getAttribute('data-song-id'), '5');
});

test('large lists render at most 100 rows and support direct index navigation', async () => {
  await openDialog({ scriptText: Array.from({ length: 5000 }, (_, i) => `song ${i + 1}`).join('\n') });
  assert.equal(await page.locator('[data-song-id]').count(), 100);
  await page.locator('#playlist-jump').fill('4999');
  await page.locator('#playlist-jump-button').click();
  assert.equal(await page.locator('[data-song-id="4999"]').getAttribute('aria-selected'), 'true');
  assert.equal(await page.locator('[data-song-id]').count(), 100);
});

test('cancel closes real SweetAlert while retaining the saved draft', async () => {
  await openDialog();
  await command('remove 5');
  await page.locator('.swal2-cancel').click();
  await page.waitForFunction(() => window.__lastDialogResult?.isDismissed);
  await waitForDraft('song 1\nsong 2\nsong 3\nsong 4');
});

async function installWorkflow(target = page) {
  await target.addScriptTag({ url: `${baseUrl}/test/workflow.bundle.js` });
  await target.evaluate(async () => {
    const { installAccount } = await import('/test/browser/workflow-api.mjs');
    installAccount();
  });
}

async function openWorkflow(name) {
  await installWorkflow();
  await page.evaluate(name => window.runWorkflow(name), name);
}

test('editor preview returns to editing, applies through the real writer, and restores from history', async () => {
  await openWorkflow('editPlaylistScript');
  await page.locator('#playlist-script-command-input').waitFor();
  await command('remove 1');
  await page.locator('.swal2-confirm').click();
  await page.locator('#ncm-change-rows').waitFor();
  assert.match(await page.locator('#ncm-change-rows').textContent(), /delta/);
  await page.locator('.swal2-cancel').click();
  await page.locator('#playlist-script-command-input').waitFor();
  assert.equal(await page.locator('[data-song-id="1"]').count(), 0);
  await page.locator('.swal2-confirm').click();
  await page.locator('#ncm-change-rows').waitFor();
  await page.locator('.swal2-confirm').click();
  await page.getByText('歌单编排完成', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => account.lists['10']), ['2', '3']);
  await page.locator('.swal2-confirm').click();
  await page.evaluate(() => window.runWorkflow('restoreLastOrder'));
  await page.locator('#ncm-history-record').waitFor();
  await page.locator('.swal2-confirm').click();
  await page.locator('#ncm-change-rows').waitFor();
  await page.locator('.swal2-confirm').click();
  await page.getByText('处理完成', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => account.lists['10']), ['1', '2', '3']);
});

test('normal sorting catches a changed remote playlist after confirmation preview', async () => {
  await openWorkflow('sortByTitle');
  await page.locator('#title-priority-list').waitFor();
  await page.locator('.swal2-confirm').click();
  await page.locator('#ncm-change-rows').waitFor();
  await page.evaluate(() => { account.lists['10'].push('4'); });
  await page.locator('.swal2-confirm').click();
  await page.waitForFunction(() => window.workflowDone);
  assert.match(await page.evaluate(() => window.workflowError), /发生变化/);
  assert.deepEqual(await page.evaluate(() => account.events), []);
});

test('cross-playlist UI previews both lists and verifies destination before deleting source', async () => {
  await openWorkflow('transferSongs');
  await page.locator('#transfer-destination').fill('20');
  await page.locator('#transfer-end').fill('1');
  await page.locator('#transfer-mode').selectOption('move');
  await page.locator('.swal2-confirm').click();
  await page.getByText('目标歌单变更', { exact: true }).waitFor();
  await page.locator('.swal2-confirm').click();
  await page.getByText('源歌单变更', { exact: true }).waitFor();
  await page.locator('.swal2-confirm').click();
  await page.getByText('传送完成，已核验两份歌单', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => account.lists), { '10': ['2', '3'], '20': ['5', '1'] });
  assert.deepEqual(await page.evaluate(() => account.events.map(event => event.kind)), ['add', 'delete']);
});

test('actual deletion form rejects exponent notation before showing a destructive preview', async () => {
  await openWorkflow('batchDeleteSongs');
  await page.locator('#del-start-pos').fill('1e2');
  await page.locator('#del-end-pos').fill('2e2');
  await page.locator('.swal2-confirm').click();
  await page.locator('.swal2-validation-message').waitFor();
  assert.match(await page.locator('.swal2-validation-message').textContent(), /整数/);
  assert.deepEqual(await page.evaluate(() => account.events), []);
});

test('manual sorting paginates while keyboard moves are retained across pages', async () => {
  await page.evaluate(async () => {
    const { showManualSortDialog } = await import('/src/ui/dialogs.js');
    showManualSortDialog(Array.from({ length: 220 }, (_, i) => ({ id: String(i + 1), title: `Song ${i + 1}` })))
      .then(result => { window.manualResult = result; });
  });
  await page.locator('#manual-song-list').waitFor();
  assert.equal(await page.locator('#manual-song-list [data-song-id]').count(), 100);
  await page.locator('#manual-song-list [data-song-id="1"] .ncm-sort-drag-handle').focus();
  await page.keyboard.press('ArrowDown');
  await page.locator('#manual-next').click();
  await page.locator('#manual-prev').click();
  assert.equal(await page.locator('#manual-song-list [data-song-id]').first().getAttribute('data-song-id'), '2');
  await page.locator('.swal2-confirm').click();
  await page.waitForFunction(() => window.manualResult?.isConfirmed);
  assert.equal((await page.evaluate(() => window.manualResult.value.orderedSongIds)).length, 220);
});

test('mouse dragging commits the manual order and Escape cancels an in-progress drag', async () => {
  await page.evaluate(async () => {
    const { showManualSortDialog } = await import('/src/ui/dialogs.js');
    showManualSortDialog([1, 2, 3].map(id => ({ id: String(id), title: `Song ${id}` })))
      .then(result => { window.manualResult = result; });
  });
  const first = page.locator('#manual-song-list [data-song-id="1"]');
  const third = page.locator('#manual-song-list [data-song-id="3"]');
  await first.waitFor();
  await first.dragTo(third, { targetPosition: { x: 20, y: 35 } });
  assert.notEqual(await page.locator('#manual-song-list [data-song-id]').first().getAttribute('data-song-id'), '1');
  const before = await page.locator('#manual-song-list [data-song-id]').evaluateAll(rows => rows.map(row => row.dataset.songId));
  const box = await third.boundingBox();
  await page.mouse.move(box.x + 20, box.y + 10); await page.mouse.down();
  await page.mouse.move(box.x + 25, box.y + 65);
  await page.keyboard.press('Escape'); await page.mouse.up();
  assert.equal(await page.locator('.swal2-popup').isVisible(), true);
  assert.deepEqual(await page.locator('#manual-song-list [data-song-id]').evaluateAll(rows => rows.map(row => row.dataset.songId)), before);
  await page.locator('.swal2-cancel').click();
  assert.equal(await page.locator('body').evaluate(body => body.classList.contains('ncm-sort-is-pointer-dragging')), false);
});

test('visible category confirmation retains the positions of hidden categories', async () => {
  await page.evaluate(async () => {
    window.GM_getValue = () => ({ categoryOrder: ['han', 'latin', 'kana', 'hangul', 'cyrillic', 'greek', 'arabic', 'number', 'other'], chineseSort: 'unicode' });
    const { showTitleSortDialog } = await import('/src/ui/dialogs.js');
    showTitleSortDialog(['latin']).then(result => { window.titleSettingsResult = result; });
  });
  await page.locator('#title-priority-list').waitFor();
  await page.locator('.swal2-confirm').click();
  await page.waitForFunction(() => window.titleSettingsResult?.isConfirmed);
  assert.deepEqual(await page.evaluate(() => window.titleSettingsResult.value.categoryOrder.slice(0, 2)), ['han', 'latin']);
});

test('editor remains within desktop and narrow-screen viewports', async () => {
  for (const [width, height] of [[1280, 900], [390, 844]]) {
    await page.setViewportSize({ width, height });
    await openDialog();
    const bounds = await page.locator('.swal2-popup').boundingBox();
    assert.ok(bounds.x >= 0 && bounds.x + bounds.width <= width + 1);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await page.locator('.swal2-popup').evaluate(async node => {
      await Promise.all(node.getAnimations().map(animation => animation.finished));
    });
    await page.screenshot({ path: `/tmp/ncm-repair-editor-${width}.png`, fullPage: true, animations: 'disabled' });
    await page.locator('.swal2-cancel').click();
    await page.locator('.swal2-popup').waitFor({ state: 'hidden' });
  }
  await page.setViewportSize({ width: 1280, height: 720 });
});

async function downloadTextFrom(target, button) {
  const pending = target.waitForEvent('download');
  await target.locator(button).click();
  const { readFile } = await import('node:fs/promises');
  return readFile(await (await pending).path(), 'utf8');
}

for (const raw of [{ scriptText: 42, extra: 'preserve' }, { scriptText: 'invalid command', updatedAt: 1 }]) {
  test(`damaged draft can be exported without writes (${typeof raw.scriptText})`, async () => {
    await installWorkflow();
    await page.evaluate(raw => {
      account.storage['ncm-playlist-sort:playlist-script:10'] = raw;
      runWorkflow('editPlaylistScript');
    }, raw);
    await page.getByText('已保存草稿需要检查', { exact: true }).waitFor();
    const text = await downloadTextFrom(page, '.swal2-confirm');
    assert.deepEqual(JSON.parse(text).raw, raw);
    assert.deepEqual(await page.evaluate(() => account.storage['ncm-playlist-sort:playlist-script:10']), raw);
    assert.deepEqual(await page.evaluate(() => account.events), []);
  });
}

test('returning from preview starts a documented new undo and replay session', async () => {
  await openWorkflow('editPlaylistScript');
  await page.locator('#playlist-script-command-input').waitFor();
  await command('remove 1');
  await page.locator('.swal2-confirm').click();
  await page.locator('#ncm-change-rows').waitFor();
  await page.locator('.swal2-cancel').click();
  await page.locator('#playlist-script-command-input').waitFor();
  await page.waitForFunction(() => !document.querySelector('#playlist-script-command-input').disabled);
  assert.equal(await page.locator('#playlist-undo').isDisabled(), true);
  const text = await downloadTextFrom(page, '#playlist-replay-download');
  assert.match(text, /clear\nsong 2\nsong 3/);
  assert.doesNotMatch(text, /remove/);
});

test('refresh updates metadata, reload is undoable, and cancelled late reload preserves the draft', async () => {
  await openWorkflow('editPlaylistScript');
  await page.locator('#playlist-script-command-input').waitFor();
  await command('remove 1');
  await page.evaluate(() => {
    const fetch = accountApi.fetchSongDetailByIds;
    accountApi.fetchSongDetailByIds = async ids => {
      const result = await fetch(ids); result.songs.forEach(song => { song.name = 'refreshed'; }); return result;
    };
  });
  await page.locator('#playlist-refresh').click();
  await page.waitForFunction(() => document.querySelector('[data-song-id="2"]').textContent.includes('refreshed'));
  await page.evaluate(() => { account.lists['10'] = ['4', '5']; });
  await page.locator('#playlist-reload').click();
  await page.waitForFunction(() => !!document.querySelector('[data-song-id="4"]'));
  await page.locator('#playlist-undo').click();
  await page.waitForFunction(() => !!document.querySelector('[data-song-id="2"]'));
  await page.evaluate(() => {
    const fetch = accountApi.fetchPlaylistDetail;
    accountApi.fetchPlaylistDetail = async pid => {
      await new Promise(resolve => { window.releaseReload = resolve; }); return fetch(pid);
    };
  });
  await page.locator('#playlist-reload').click();
  await page.waitForFunction(() => !!window.releaseReload);
  await page.locator('#playlist-cancel-command').click();
  await page.evaluate(() => window.releaseReload());
  await page.waitForFunction(() => !document.querySelector('#playlist-script-command-input').disabled);
  assert.deepEqual(await page.locator('[data-song-id]').evaluateAll(rows => rows.map(row => row.dataset.songId)), ['2', '3']);
  await command('song 9');
  assert.deepEqual(await page.evaluate(() => account.events), []);
  assert.match(await downloadTextFrom(page, '#playlist-script-download'), /song 2\nsong 3\nsong 9/);
});

test('cancelled command ignores its late response and allows the next command', async () => {
  await openDialog();
  await page.evaluate(() => { window.__pauseCommand = true; });
  await page.locator('#playlist-script-command-input').fill('album 42');
  await page.locator('#playlist-script-command-input').press('Enter');
  await page.waitForFunction(() => !!window.__releaseCommand);
  await page.locator('#playlist-cancel-command').click();
  await page.evaluate(() => { window.__pauseCommand = false; window.__releaseCommand(); });
  await page.waitForFunction(() => !document.querySelector('#playlist-script-command-input').disabled);
  assert.equal(await page.locator('[data-song-id="9"]').count(), 0);
  await command('remove 1');
  await waitForDraft('song 2\nsong 3\nsong 4\nsong 5');
});

async function seedInterruptedOperation() {
  await installWorkflow();
  await page.evaluate(async () => {
    account.fail = 'delete';
    try { await writers.playlistWriter.execute({ pid: '10', beforeIds: ['1', '2', '3'], targetIds: ['2', '3', '9'] }); }
    catch {}
    account.fail = null;
  });
}

async function recoveryPreview(mode = 'restore', pid = '10') {
  await page.evaluate(pid => runWorkflow('restoreLastOrder', pid), pid);
  await page.locator('#ncm-history-mode').selectOption(mode);
  await page.locator('.swal2-confirm').click();
  await page.locator('#ncm-change-rows').waitFor();
}

test('recovery rejects changes after conflict review, then explicit keep ends the task without writes', async () => {
  await seedInterruptedOperation();
  await page.evaluate(() => { account.lists['10'].push('4'); });
  await recoveryPreview();
  const events = await page.evaluate(() => account.events);
  await page.evaluate(() => { account.lists['10'].push('5'); });
  await page.locator('.swal2-confirm').click();
  await page.waitForFunction(() => workflowDone);
  assert.match(await page.evaluate(() => workflowError), /预览期间/);
  assert.deepEqual(await page.evaluate(() => account.events), events);
  await recoveryPreview('keep');
  await page.locator('.swal2-confirm').click();
  await page.getByText('处理完成', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => account.events), events);
  assert.equal(await page.evaluate(() => account.storage['ncm-playlist-sort:operation-history:10'][0].status), 'abandoned');
});

test('historical restore journals the newer current playlist before replacing it', async () => {
  await installWorkflow();
  await page.evaluate(async () => {
    await writers.playlistWriter.execute({ pid: '10', beforeIds: ['1', '2', '3'], targetIds: ['3', '2', '1'] });
    account.lists['10'] = ['4', '5'];
  });
  await recoveryPreview();
  await page.locator('.swal2-confirm').click();
  await page.getByText('处理完成', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => account.lists['10']), ['1', '2', '3']);
  assert.deepEqual(await page.evaluate(() => account.storage['ncm-playlist-sort:operation-history:10'].at(-1).beforeIds), ['4', '5']);
});

for (const [pid, mode] of [['10', 'restore'], ['20', 'resume'], ['20', 'keep']]) {
  test(`interrupted transfer can ${mode} through playlist ${pid}`, async () => {
    await installWorkflow();
    await page.evaluate(async () => {
      account.fail = 'delete';
      try { await writers.transferWriter.execute({ sourcePid: '10', destinationPid: '20',
        sourceIds: ['1', '2', '3'], destinationIds: ['5'], selectedIds: ['1'], mode: 'move' }); }
      catch {}
      account.fail = null;
    });
    const events = await page.evaluate(() => account.events);
    await recoveryPreview(mode, pid);
    await page.locator('.swal2-confirm').click();
    await page.getByText('Playlist 10', { exact: false }).waitFor();
    await page.locator('.swal2-confirm').click();
    await page.getByText('两份歌单均已核验', { exact: true }).waitFor();
    assert.deepEqual(await page.evaluate(() => account.lists), mode === 'restore'
      ? { '10': ['1', '2', '3'], '20': ['5'] }
      : mode === 'resume' ? { '10': ['2', '3'], '20': ['5', '1'] }
      : { '10': ['1', '2', '3'], '20': ['5', '1'] });
    if (mode === 'keep') assert.deepEqual(await page.evaluate(() => account.events), events);
    assert.equal(await page.evaluate(() => ['10', '20'].every(pid =>
      account.storage[`ncm-playlist-sort:operation-history:${pid}`].every(record => !record.transferPending))), true);
  });
}

test('real Web Locks exclude a second page, release after failure, and fail closed when unavailable', async () => {
  const other = await page.context().newPage();
  try {
    await other.goto(`${baseUrl}/test/browser/playlist-script-harness.html`);
    await page.evaluate(async () => {
      const { withPlaylistLock } = await import('/src/services/locks.js');
      window.lockTask = withPlaylistLock('10', () => new Promise(resolve => { window.releaseLock = resolve; }));
    });
    await page.waitForFunction(() => !!window.releaseLock);
    const blocked = await other.evaluate(async () => {
      const { withPlaylistLock } = await import('/src/services/locks.js');
      try { await withPlaylistLock('10', () => { window.entered = true; }); } catch (error) { return error.message; }
    });
    assert.match(blocked, /其他页面/);
    assert.equal(await other.evaluate(() => !!window.entered), false);
    await page.evaluate(async () => { releaseLock(); await lockTask; });
    assert.equal(await other.evaluate(async () => {
      const { withPlaylistLock } = await import('/src/services/locks.js');
      try { await withPlaylistLock('10', () => { throw new Error('injected'); }); } catch {}
      return withPlaylistLock('10', () => 'released');
    }), 'released');
    assert.match(await other.evaluate(async () => {
      Object.defineProperty(navigator, 'locks', { value: undefined, configurable: true });
      const { withPlaylistLock } = await import('/src/services/locks.js');
      try { await withPlaylistLock('10', () => { throw new Error('must not enter'); }); } catch (error) { return error.message; }
    }), /不支持跨页面任务锁/);
  } finally { await other.close(); }
});

test('two actual editor pages preserve the newer draft and allow exporting the conflicted result', async () => {
  const other = await page.context().newPage();
  try {
    await other.goto(`${baseUrl}/test/browser/playlist-script-harness.html`);
    for (const target of [page, other]) {
      await installWorkflow(target);
      await target.evaluate(() => {
        // Same-origin storage models shared userscript storage, with real browser locks.
        GM_getValue = key => JSON.parse(localStorage.getItem(key) || 'null');
        GM_setValue = (key, value) => localStorage.setItem(key, JSON.stringify(value));
        runWorkflow('editPlaylistScript');
      });
      await target.waitForFunction(() => document.querySelector('#playlist-script-command-input')?.disabled === false);
    }
    await other.locator('#playlist-script-command-input').fill('remove 1');
    await other.locator('#playlist-script-command-input').press('Enter');
    await other.waitForFunction(() => document.querySelector('[data-song-id="1"]') === null);
    await command('remove 3');
    assert.match(await page.locator('#playlist-editor-error').textContent(), /其他编辑窗口/);
    assert.equal(await page.locator('.swal2-confirm').isDisabled(), true);
    await page.locator('.swal2-deny').click();
    await page.waitForFunction(() => document.querySelector('#playlist-editor-error')?.textContent.includes('无法撤回'));
    const exported = await downloadTextFrom(page, '#playlist-script-download');
    assert.match(exported, /song 1\nsong 2\nsong 3/);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('ncm-playlist-sort:playlist-script:10')).scriptText), 'song 2\nsong 3');
  } finally {
    await other.close();
    await page.evaluate(() => localStorage.clear());
  }
});

test('cancelling write progress preserves an applied addition for recovery and stops deletion', async () => {
  await openWorkflow('editPlaylistScript');
  await page.locator('#playlist-script-command-input').waitFor();
  await command('remove 1');
  await command('song 9');
  await page.evaluate(() => {
    const add = accountApi.addSongsToPlaylist;
    accountApi.addSongsToPlaylist = async (...args) => {
      const response = await add(...args);
      await new Promise(resolve => { window.releaseWrite = resolve; });
      return response;
    };
  });
  await page.locator('.swal2-confirm').click();
  await page.locator('#ncm-change-rows').waitFor();
  await page.locator('.swal2-confirm').click();
  await page.waitForFunction(() => !!window.releaseWrite);
  await page.locator('.swal2-cancel').click();
  await page.evaluate(() => window.releaseWrite());
  await page.getByText('歌单编排未完成（可从操作历史处理）', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => account.events.map(event => event.kind)), ['add']);
  assert.deepEqual(await page.evaluate(() => account.storage['ncm-playlist-sort:operation-history:10'][0].lastVerifiedIds), ['1', '2', '3', '9']);
  await page.locator('.swal2-confirm').click();
  await page.waitForFunction(() => workflowDone);
  await recoveryPreview('resume');
  await page.locator('.swal2-confirm').click();
  await page.getByText('处理完成', { exact: true }).waitFor();
  assert.deepEqual(await page.evaluate(() => account.lists['10']), ['2', '3', '9']);
});

test('missing-date GUI preference changes editor and ordinary date sorting and persists', async () => {
  await installWorkflow();
  await page.evaluate(() => {
    const fetch = accountApi.fetchPlaylistDetail;
    accountApi.fetchPlaylistDetail = async pid => {
      const result = await fetch(pid);
      result.playlist.tracks.forEach(song => { song.publishTime = song.id === '1' ? 0 : 100; song.al.id = 0; });
      return result;
    };
    accountApi.fetchAlbumDetail = async () => ({ code: 200, album: { publishTime: 0 }, songs: [] });
    runWorkflow('editPlaylistScript');
  });
  await page.waitForFunction(() => document.querySelector('#playlist-script-command-input')?.disabled === false);
  await page.locator('#playlist-missing-position').selectOption('first');
  await command('sort date');
  assert.equal(await page.locator('[data-song-id]').first().getAttribute('data-song-id'), '1');
  assert.match(await page.locator('#playlist-data-quality').textContent(), /最前/);
  await page.locator('#playlist-missing-position').selectOption('last');
  await command('sort date');
  assert.equal(await page.locator('[data-song-id]').last().getAttribute('data-song-id'), '1');
  await page.locator('.swal2-cancel').click();
  await page.waitForFunction(() => workflowDone);
  await page.evaluate(() => runWorkflow('sortByPublishDate'));
  await page.locator('#date-missing-position').waitFor();
  assert.equal(await page.locator('#date-missing-position').inputValue(), 'last');
  await page.locator('#date-missing-position').selectOption('first');
  await page.locator('.swal2-confirm').click();
  await page.locator('#ncm-change-rows').waitFor();
  assert.match(await page.locator('.ncm-sort-script-warning').textContent(), /最前/);
  await page.locator('.swal2-cancel').click();
  await page.waitForFunction(() => workflowDone);
  await page.evaluate(async () => {
    const { showArtistSortDialog } = await import('/src/ui/dialogs.js');
    showArtistSortDialog(['latin'], { sortArtistsByName: true, sortSameArtistByDate: true });
  });
  assert.equal(await page.locator('#artist-date-missing-position').inputValue(), 'first');
  assert.deepEqual(await page.evaluate(() => account.events), []);
});

test('editor empty, error and selection states offer appropriate actions', async () => {
  await openDialog({ scriptText: '' });
  assert.equal(await page.locator('#playlist-editor-error').isVisible(), false);
  assert.equal(await page.locator('#playlist-remove-selected').isDisabled(), true);
  assert.equal(await page.locator('#playlist-sort-selected').isDisabled(), true);
  assert.match(await page.locator('.ncm-empty-state').textContent(), /当前结果为空/);
  await command('song 1');
  assert.match(await page.locator('#playlist-sort-selected').textContent(), /排序全部/);
  await page.locator('[data-song-id="1"]').click();
  assert.equal(await page.locator('#playlist-remove-selected').isEnabled(), true);
  assert.match(await page.locator('#playlist-sort-selected').textContent(), /排序所选/);
  assert.match(await page.locator('#playlist-script-live-summary').textContent(), /第 1 首之后/);
  await command('song 1');
  assert.equal(await page.locator('#playlist-editor-error').isVisible(), true);
  assert.equal(await page.locator('.swal2-confirm').isDisabled(), true);
  assert.match(await page.locator('.swal2-cancel').textContent(), /已保存草稿/);
});

for (const width of [1280, 390]) {
  test(`GUI audit at ${width}px covers new dialogs, long text, form bounds and accessible controls`, async () => {
    const { mkdir } = await import('node:fs/promises');
    const out = join(repositoryRoot, 'output/playwright/gui-audit');
    await mkdir(out, { recursive: true });
    await page.setViewportSize({ width, height: 950 });
    const screens = ['editor', 'help', 'date', 'artist', 'heat', 'manual', 'transfer', 'history', 'preview', 'menu'];
    for (const screen of screens) {
      await page.reload();
      await page.waitForFunction(() => window.__browserHarnessReady);
      if (['transfer', 'history'].includes(screen)) {
        await installWorkflow();
        if (screen === 'history') await page.evaluate(async () => {
          await writers.playlistWriter.execute({ pid: '10', beforeIds: ['1', '2', '3'], targetIds: ['3', '2', '1'] });
        });
        await page.evaluate(name => runWorkflow(name), screen === 'transfer' ? 'transferSongs' : 'restoreLastOrder');
      } else await page.evaluate(async screen => {
        const dialogs = await import('/src/ui/dialogs.js');
        if (screen === 'editor' || screen === 'help') window.openPlaylistScriptDialog({
          playlistName: '这是一份非常长的歌单名称，用来检查帮助按钮是否遮挡名称以及文字换行是否正常'.repeat(2)
        });
        if (screen === 'date') dialogs.showDateSortDialog();
        if (screen === 'artist') dialogs.showArtistSortDialog(['han','latin'], { sortArtistsByName: true, sortSameArtistByDate: true });
        if (screen === 'heat') dialogs.showHeatSortDialog();
        if (screen === 'manual') dialogs.showManualSortDialog(Array.from({length:105}, (_,i) => ({id:String(i+1), title:'很长的歌名'.repeat(10), artist:'合作歌手 / 歌手', album:'专辑'})));
        if (screen === 'preview') {
          const {showChangePreview} = await import('/src/ui/change-preview.js');
          showChangePreview({ beforeIds:['1','2'], targetIds:['2','3'], items:[{id:'3',title:'长歌名'.repeat(30)}], playlistName:'预览长歌单名'.repeat(8) });
        }
        if (screen === 'menu') window.openFunctionMenu();
      }, screen);
      await page.locator('.swal2-popup').waitFor();
      if (screen === 'editor' || screen === 'help') {
        await page.waitForFunction(() => document.querySelector('#playlist-script-command-input')?.disabled === false);
        assert.equal(await page.locator('#playlist-editor-error').isVisible(), false);
        const title = await page.locator('#playlist-current-summary').boundingBox();
        const help = await page.locator('#playlist-script-command-manual').boundingBox();
        assert.ok(help.y + help.height <= title.y + 1, 'help must not overlap playlist name');
        if (screen === 'help') await page.locator('#playlist-script-command-manual').click();
      }
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, `${screen} page overflow`);
      const overflow = await page.evaluate(() => {
        const popup = document.querySelector('.swal2-popup').getBoundingClientRect();
        return [...document.querySelectorAll('.swal2-popup input:not([type="hidden"]), .swal2-popup select, .swal2-popup button')]
          .filter(el => el.getClientRects().length && getComputedStyle(el).visibility !== 'hidden')
          .filter(el => { const r=el.getBoundingClientRect(); return r.width > 2 && (r.left < popup.left - 1 || r.right > popup.right + 1); })
          .map(el => el.id || el.textContent);
      });
      assert.deepEqual(overflow, [], `${screen} control overflow`);
      const unlabeled = await page.evaluate(() => [...document.querySelectorAll('.swal2-popup input, .swal2-popup select')]
        .filter(el => el.getClientRects().length && el.type !== 'file' && !el.labels?.length && !el.getAttribute('aria-label') && !el.getAttribute('aria-labelledby'))
        .map(el => el.id));
      assert.deepEqual(unlabeled, [], `${screen} controls need labels`);
      await page.locator('.swal2-popup').evaluate(async el => { await Promise.all(el.getAnimations().map(a => a.finished)); });
      await page.screenshot({ path: join(out, `${screen}-${width}.png`), fullPage: true, animations: 'disabled' });
      if (await page.locator('.swal2-actions').isVisible()) {
        await page.locator('.swal2-actions').scrollIntoViewIfNeeded();
        await page.screenshot({path:join(out, `${screen}-${width}-actions.png`),animations:'disabled'});
      }
    }
    await page.setViewportSize({ width: 1280, height: 720 });
  });
}

test('fast progress cleanup cannot intercept the next dialog cancel button', async () => {
  await page.evaluate(async () => {
    const { runProgressTask } = await import('/src/ui/progress.js');
    await runProgressTask('瞬时任务', async () => {});
    window.openPlaylistScriptDialog();
  });
  await page.waitForFunction(() => document.querySelector('#playlist-script-command-input')?.disabled === false);
  await page.locator('.swal2-cancel').click();
  await page.waitForFunction(() => window.__lastDialogResult?.isDismissed);
});

test('copy and move show distinct duplicate guidance and keep-current uses an accurate confirmation', async () => {
  await openWorkflow('transferSongs');
  await page.waitForFunction(() => document.querySelector('#transfer-help')?.textContent.includes('复制只向目标'));
  assert.equal(await page.locator('.swal2-cancel').textContent(), '取消');
  assert.equal(await page.locator('#transfer-duplicates option[value="include"]').evaluate(option => option.disabled), true);
  await page.locator('#transfer-mode').selectOption('move');
  assert.equal(await page.locator('#transfer-duplicates option[value="include"]').evaluate(option => option.disabled), false);
  assert.match(await page.locator('#transfer-help').textContent(), /先核验目标/);
  await page.locator('#transfer-duplicates').selectOption('include');
  await page.locator('#transfer-mode').selectOption('copy');
  assert.equal(await page.locator('#transfer-duplicates').inputValue(), 'skip');
  await page.locator('.swal2-cancel').click();
  await seedInterruptedOperation();
  await recoveryPreview('keep');
  assert.equal(await page.locator('.swal2-confirm').textContent(), '保留现状并结束任务');
  assert.match(await page.locator('.ncm-sort-script-warning').textContent(), /不会修改歌曲或顺序/);
});

for (const hasDraft of [false, true]) {
  test(`close without saving restores opening draft across preview return (existing: ${hasDraft})`, async () => {
    await installWorkflow();
    await page.evaluate(async hasDraft => {
      if (hasDraft) {
        const { savePlaylistScript } = await import('/src/settings/playlist-script.js');
        await savePlaylistScript('10', {scriptText: 'song 3\nsong 1', appliedSongIds: ['1','2','3'], appliedScriptText: 'song 1\nsong 2\nsong 3'});
      }
      runWorkflow('editPlaylistScript');
    }, hasDraft);
    await page.waitForFunction(() => document.querySelector('#playlist-script-command-input')?.disabled === false);
    assert.match(await page.locator('#playlist-script-command-manual').textContent(), /命令行使用帮助/);
    assert.equal(await page.locator('.ncm-sort-script-command-heading > span').textContent(), '命令行');
    await command('remove 1');
    await page.locator('.swal2-confirm').click();
    await page.locator('#ncm-change-rows').waitFor();
    await page.locator('.swal2-cancel').click();
    await page.waitForFunction(() => document.querySelector('#playlist-script-command-input')?.disabled === false);
    await page.locator('.swal2-deny').click();
    await page.waitForFunction(() => workflowDone);
    const saved = await page.evaluate(async () => (await import('/src/settings/playlist-script.js')).loadPlaylistScript('10'));
    assert.equal(saved?.scriptText ?? null, hasDraft ? 'song 3\nsong 1' : null);
    assert.deepEqual(await page.evaluate(() => account.events), []);
  });
}

test('file exchange exports CLI-compatible settings without remote writes', async () => {
  await installWorkflow();
  await page.evaluate(() => runWorkflow('exchangeFiles', '10'));
  await page.getByText('与 CLI 交换文件', { exact: true }).waitFor();
  await page.locator('.swal2-select').selectOption('settings');
  const downloaded = page.waitForEvent('download');
  await page.locator('.swal2-confirm').click();
  const download = await downloaded;
  const stream = await download.createReadStream();
  const chunks = [];
  for await (const chunk of stream) chunks.push(chunk);
  const data = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  assert.equal(data.format, 'ncm-playlist-settings');
  assert.equal(data.accountId, '42');
  assert.ok(data.settings.title.categoryOrder.length);
  assert.deepEqual(await page.evaluate(() => account.events), []);
});

test('file exchange imports settings and rejects another account', async () => {
  await installWorkflow();
  const openImport = async value => {
    await page.evaluate(() => runWorkflow('exchangeFiles', '10'));
    await page.getByText('与 CLI 交换文件', { exact: true }).waitFor();
    await page.locator('.swal2-select').selectOption('import');
    await page.locator('.swal2-confirm').click();
    await page.getByText('选择交换文件', { exact: true }).waitFor();
    await page.locator('input[type=file]').setInputFiles({
      name: 'settings.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify(value))
    });
    await page.locator('.swal2-confirm').click();
  };
  await openImport({ format:'ncm-playlist-settings',version:1,accountId:'42',
    settings:{ title:{chineseSort:'unicode'},date:{missingDatePosition:'first'},artist:{},heat:{} } });
  await page.getByText('导入排序设置', { exact: true }).waitFor();
  await page.locator('.swal2-confirm').click();
  await page.getByText('导入完成', { exact: true }).waitFor();
  assert.equal(await page.evaluate(() => account.storage['ncm-playlist-sort:title-sort-config'].chineseSort), 'unicode');
  await page.locator('.swal2-confirm').click();
  await openImport({ format:'ncm-playlist-settings',version:1,accountId:'99',settings:{} });
  await page.waitForFunction(() => workflowDone);
  assert.match(await page.evaluate(() => workflowError), /账号/);
  assert.deepEqual(await page.evaluate(() => account.events), []);
});

test('CLI and Chromium produce identical multilingual sorting for shared settings', async () => {
  await installWorkflow();
  const songs = [
    {id:'101',name:'重庆',publishTime:1000,ar:[{id:1,name:'张三'}],al:{id:1,name:'同名'},no:2},
    {id:'102',name:'北京',publishTime:1000,ar:[{id:1,name:'张三'}],al:{id:1,name:'同名'},no:1},
    {id:'103',name:'Alpha',publishTime:1000,ar:[{id:2,name:'Same'}],al:{id:2,name:'同名'},no:1},
    {id:'104',name:'かな',publishTime:0,ar:[{id:3,name:'Same'}],al:{id:3,name:'不明'},no:1},
    {id:'105',name:'Éclair',publishTime:-1000,ar:[{id:4,name:'Artist'}],al:{id:4,name:'Earlier'},no:1}
  ].map((s,i)=>({...s,popularity:i,redCount:5-i,commentCount:i*3}));
  const settings = {title:{chineseSort:'pinyin'},date:{missingDatePosition:'last',sortAlbumsByName:true,sortAlbumTracks:true},
    artist:{sortArtistsByName:true,sortSameArtistByDate:true},heat:{metric:'popularity',descending:true}};
  configureRequestClient(async (url,data)=>{
    if(url==='/api/v3/song/detail')return {code:200,songs:JSON.parse(data.c).map(x=>songs.find(s=>s.id===String(x.id)))};
    if(url.startsWith('/api/v1/album'))return {code:200,album:{publishTime:0},songs:[]};
    throw new Error('Unexpected parity endpoint');
  });
  try {
    for(const command of ['sort title','sort date desc album track','sort artist name date','sort heat popularity desc']) {
      const holder=createEditor(songs.map(s=>s.id),{settings});
      try {
        await holder.model.execute(command);
        const browserIds=await page.evaluate(value=>paritySort(value),{songs,settings,command});
        assert.deepEqual(holder.model.ids,browserIds,command);
      } finally {holder.close();}
    }
  } finally {configureRequestClient(null);}
});
