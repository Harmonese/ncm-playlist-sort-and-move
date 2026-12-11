import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import forge from 'node-forge';
import { createWeapi } from '../src/ncm/weapi.js';
import { createCliClient, browserCookieJar, authenticatedClient } from '../src/cli/client.js';
import { credentialStore } from '../src/cli/credentials.js';
import { publicError } from '../src/cli/errors.js';
import { main } from '../src/cli/main.js';

const cookies = [
  { name: 'MUSIC_U', value: 'test-secret', domain: '.music.163.com', path: '/', secure: true, httpOnly: true, expires: -1 },
  { name: '__csrf', value: 'test-csrf', domain: '.music.163.com', path: '/', secure: true, expires: -1 },
  { name: 'unrelated', value: 'do-not-send', domain: '.example.com', path: '/', expires: -1 }
];
const response = (body, cookie = []) => ({ status: 200, text: async () => JSON.stringify(body),
  headers: { getSetCookie: () => cookie } });

test('CLI encryption is identical to browser wrapper under the same random input', async () => {
  const original = Math.random;
  globalThis.forge = forge;
  Math.random = () => 0.25;
  try {
    const { weapi } = await import('../src/ncm/weapi.js');
    const payload = { id: '123', csrf_token: 'fake' };
    const actual = createWeapi(forge)(payload);
    assert.deepEqual(actual, weapi(payload));
    assert.match(actual.encSecKey, /^[0-9a-f]{256}$/);
    assert.ok(actual.params.length > 0);
  } finally { Math.random = original; delete globalThis.forge; }
});

test('headless transport attaches first-party cookies, captures Set-Cookie and verifies identity', async () => {
  let sent = null;
  const client = createCliClient({ jar: browserCookieJar(cookies),
    sendFetch: async (url, options) => {
      sent = { url, options };
      return response({ code: 200, account: { id: 42 }, profile: { nickname: 'Test' } },
        ['__csrf=rotated; Domain=.music.163.com; Path=/; Secure']);
    } });
  assert.deepEqual(await client.identity({ retries: 0 }), { id: '42', nickname: 'Test' });
  assert.match(sent.url, /csrf_token=test-csrf/);
  assert.match(sent.options.headers.Cookie, /MUSIC_U=test-secret/);
  assert.doesNotMatch(sent.options.headers.Cookie, /unrelated|do-not-send/);
  assert.equal(sent.options.redirect, 'error');
  assert.match(client.jar.getCookieStringSync('https://music.163.com'), /__csrf=rotated/);
  await client.close();
});

test('phase 1 transport blocks account mutations before sending', async () => {
  let count = 0;
  const client = createCliClient({ sendFetch: async () => { count++; return response({ code: 200 }); } });
  await assert.rejects(client.api.updatePlaylistOrder('10', ['1']), { kind: 'read_only' });
  await assert.rejects(client.api.addSongsToPlaylist('10', ['1']), { kind: 'read_only' });
  await assert.rejects(client.api.deleteSongsFromPlaylist('10', ['1']), { kind: 'read_only' });
  assert.equal(count, 0);
});

test('missing or logged-out session produces auth_required', async () => {
  await assert.rejects(authenticatedClient({ read: async () => null }), { kind: 'auth_required', exitCode: 3 });
  const client = createCliClient({ sendFetch: async () => response({ code: 200, account: null, profile: null }) });
  await assert.rejects(client.identity({ retries: 0 }), { kind: 'auth_required' });
});

test('file credentials roundtrip atomically with restricted permissions and logout removes them', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ncm-cli-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const store = credentialStore(directory, 'file');
  const value = { version: 1, account: { id: '42' }, jar: browserCookieJar(cookies).toJSON() };
  assert.equal(await store.read(), null);
  await store.write(value);
  assert.deepEqual(await store.read(), value);
  assert.equal((await fs.stat(path.join(directory, 'credentials.json'))).mode & 0o777, 0o600);
  assert.deepEqual((await fs.readdir(directory)).filter(name => name.endsWith('.tmp')), []);
  await store.delete();
  assert.equal(await store.read(), null);
});

test('CLI rejects malformed input and never leaks arbitrary exception text', async t => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'ncm-cli-test-'));
  t.after(() => fs.rm(directory, { recursive: true, force: true }));
  const out = [], err = [];
  const io = { stdout: text => out.push(text), stderr: text => err.push(text) };
  assert.equal(await main(['--help'], io), 0);
  assert.equal(await main(['playlist', 'show', '--playlist-id', '../secret'], io), 2);
  assert.equal(await main(['sort', '--apply', '--data-dir', directory, '--credential-store', 'file'], io), 3);
  assert.equal(await main(['auth', 'status', '--json', '--data-dir', directory, '--credential-store', 'file'], io), 3);
  assert.equal(JSON.parse(err.at(-1)).status, 'auth_required');
  assert.doesNotMatch(JSON.stringify(publicError(new Error('MUSIC_U=never-print'))), /never-print/);
});
