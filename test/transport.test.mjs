import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequestClient } from '../src/ncm/transport.js';

function client(action) {
  let calls = 0;
  return { request: createRequestClient({ send: options => { calls++; return action(options, calls); },
    encrypt: () => ({ params: 'test', encSecKey: 'test' }), getCsrf: () => '', wait: async () => {} }),
    calls: () => calls };
}

test('transient reads have bounded retries but mutations are never blindly retried', async () => {
  const read = client(options => options.onerror());
  await assert.rejects(read.request('/api/test', {}, { readOnly: true }), /网络/);
  assert.equal(read.calls(), 3);
  const write = client(options => options.onerror());
  await assert.rejects(write.request('/api/test', {}));
  assert.equal(write.calls(), 1);
});

test('a timeout terminates a request even when the transport never calls back', async () => {
  let aborted = false;
  const { request } = client(() => ({ abort: () => { aborted = true; } }));
  await assert.rejects(request('/api/test', {}, { timeoutMs: 1 }), /超时/);
  assert.equal(aborted, true);
});

test('abort cancels the underlying request and disables retry', async () => {
  let aborted = false;
  const controller = new AbortController();
  const fixture = client(() => ({ abort: () => { aborted = true; } }));
  const request = fixture.request('/api/test', {}, { signal: controller.signal, readOnly: true });
  controller.abort();
  await assert.rejects(request, /取消/);
  assert.equal(aborted, true);
  assert.equal(fixture.calls(), 1);
});

test('HTTP errors and malformed success bodies are rejected', async () => {
  for (const response of [ { status: 403, response: { code: 200 } },
    { status: 200, response: 'not-json' }, { status: 200, response: {} },
    { status: 200, response: { code: 401, message: 'not allowed' } } ]) {
    const fixture = client(options => options.onload(response));
    await assert.rejects(fixture.request('/api/test', {}, { readOnly: true }));
    assert.equal(fixture.calls(), 1);
  }
});

test('late timeout or error callbacks cannot turn completed requests into a second result', async () => {
  const fixture = client(options => {
    options.onload({ status: 200, response: { code: 200, data: 42 } });
    options.onerror();
  });
  assert.equal((await fixture.request('/api/test', {})).data, 42);
});
