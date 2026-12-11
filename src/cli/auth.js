import { chromium } from 'playwright';
import { browserCookieJar, createCliClient, authenticatedClient } from './client.js';
import { CliError } from './errors.js';

export const BRAVE = '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser';
export async function login({ store, browser = 'brave', timeout = 300, proxy, signal, progress = () => {} }) {
  if (!['brave', 'chromium'].includes(browser)) throw new CliError('--browser 必须为 brave 或 chromium');
  let instance;
  try {
    instance = await chromium.launch({ headless: false,
      ...(browser === 'brave' ? { executablePath: BRAVE } : {}),
      ...(proxy ? { proxy: { server: proxy } } : {}) });
  } catch {
    throw new CliError('无法启动独立登录浏览器；检查 Brave，或安装 Playwright Chromium 后使用 --browser chromium', 'browser_unavailable', 8);
  }
  const abort = () => { void instance.close(); };
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const context = await instance.newContext();
    const page = await context.newPage();
    await page.goto('https://music.163.com/', { waitUntil: 'domcontentloaded', timeout: 30000 });
    progress('请在新打开的独立浏览器窗口中完成网易云登录；验证成功后窗口会自动关闭。');
    const deadline = Date.now() + timeout * 1000;
    let lastToken = null;
    while (Date.now() < deadline) {
      if (signal?.aborted) throw new CliError('登录已取消', 'cancelled', 130);
      if (!instance.isConnected()) throw new CliError('登录窗口已关闭，未保存凭据', 'cancelled', 130);
      const cookies = await context.cookies('https://music.163.com');
      const token = cookies.find(cookie => cookie.name === 'MUSIC_U')?.value;
      if (token && token !== lastToken) {
        const client = createCliClient({ jar: browserCookieJar(cookies), proxy });
        try {
          const account = await client.identity({ signal, retries: 0 });
          await store.write({ version: 1, account, jar: client.jar.toJSON(), updatedAt: Date.now() });
          return { status: 'authenticated', account, credentialStore: store.mode };
        } catch (error) {
          if (error.kind !== 'auth_required' && error.kind !== 'network' && error.kind !== 'timeout') throw error;
          lastToken = error.kind === 'auth_required' ? token : null;
          progress('后台接口尚未确认登录，继续等待；可重新登录或取消。');
        } finally { await client.close(); }
      }
      await new Promise(resolve => setTimeout(resolve, 1000));
    }
    throw new CliError('登录等待超时，未更改已保存的凭据', 'login_timeout', 3);
  } finally {
    signal?.removeEventListener('abort', abort);
    await instance.close();
  }
}

export async function status({ store, proxy, signal }) {
  const client = await authenticatedClient(store, { proxy, signal });
  try {
    await client.persist();
    return { status: 'authenticated', account: client.account, credentialStore: store.mode, browserRequired: false };
  } finally { await client.close(); }
}
