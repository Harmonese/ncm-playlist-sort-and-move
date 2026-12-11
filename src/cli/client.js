import forge from 'node-forge';
import { CookieJar } from 'tough-cookie';
import { fetch, EnvHttpProxyAgent, ProxyAgent } from 'undici';
import { createWeapi } from '../ncm/weapi.js';
import { createRequestClient } from '../ncm/transport.js';
import { createNcmApi } from '../ncm/api-client.js';
import { CliError, authRequired } from './errors.js';

const origin = 'https://music.163.com';
export function browserCookieJar(cookies) {
  const jar = new CookieJar();
  for (const cookie of cookies) {
    const domain = cookie.domain.replace(/^\./, '');
    if (domain !== 'music.163.com' && domain !== '163.com') continue;
    let text = cookie.name + '=' + cookie.value + '; Domain=' + cookie.domain + '; Path=' + (cookie.path || '/');
    if (cookie.secure) text += '; Secure';
    if (cookie.httpOnly) text += '; HttpOnly';
    if (cookie.expires > 0) text += '; Expires=' + new Date(cookie.expires * 1000).toUTCString();
    jar.setCookieSync(text, origin);
  }
  return jar;
}

export function createCliClient({ jar = new CookieJar(), proxy, sendFetch = fetch, dispatcher, readOnly = true } = {}) {
  let ownedAgent = false;
  if (!dispatcher && sendFetch === fetch) {
    dispatcher = proxy ? new ProxyAgent(proxy) : new EnvHttpProxyAgent();
    ownedAgent = true;
  }
  const post = createRequestClient({
    encrypt: createWeapi(forge),
    getCsrf: () => jar.getCookiesSync(origin).find(cookie => ['__csrf', '_csrf'].includes(cookie.key))?.value || '',
    send(options) {
      const controller = new AbortController();
      // Reject unexpected endpoint changes before attaching any login cookies.
      if (new URL(options.url).origin !== origin) throw new CliError('接口来源不正确', 'runtime_error', 8);
      if (readOnly && /\/weapi\/playlist\/manipulate\//.test(options.url)) {
        throw new CliError('当前阶段仅允许只读接口', 'read_only', 2);
      }
      void (async () => {
        try {
          const response = await sendFetch(options.url, {
            method: options.method, body: options.data,
            headers: { ...options.headers, 'Cookie': jar.getCookieStringSync(origin),
              'Referer': origin + '/', 'Origin': origin,
              'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36' },
            signal: controller.signal, dispatcher, redirect: 'error'
          });
          for (const value of response.headers.getSetCookie?.() || []) {
            jar.setCookieSync(value, origin, { ignoreError: true });
          }
          const text = await response.text();
          options.onload({ status: response.status, response: text });
        } catch (error) {
          if (controller.signal.aborted) options.onabort?.();
          else options.onerror?.();
        }
      })();
      return { abort: () => controller.abort() };
    }
  });
  const api = createNcmApi(post);
  return {
    api, jar, post,
    async identity(options = {}) {
      let result;
      try { result = await api.fetchAccount(options); }
      catch (error) {
        if ([301, 302, 401, 403].includes(error.code) || error.kind === 'access') throw authRequired();
        throw error;
      }
      const id = result.account?.id || result.profile?.userId;
      if (!id) throw authRequired();
      return { id: String(id), nickname: result.profile?.nickname || '' };
    },
    close: async () => { if (ownedAgent) await dispatcher.close(); }
  };
}

export async function authenticatedClient(store, options = {}) {
  const session = await store.read();
  if (!session || session.version !== 1 || !session.jar || !session.account?.id) throw authRequired();
  const client = createCliClient({ ...options, jar: CookieJar.fromJSON(session.jar) });
  try {
    const account = await client.identity({ signal: options.signal });
    if (account.id !== session.account.id) throw new CliError('当前账户与保存身份不一致，请重新登录', 'account_mismatch', 3);
    return { ...client, account,
      persist: () => store.write({ ...session, account, jar: client.jar.toJSON(), updatedAt: Date.now() }) };
  } catch (error) { await client.close(); throw error; }
}
