export class NcmRequestError extends Error {
  constructor(message, { kind = 'network', status = null, code = null, retryable = false } = {}) {
    super(message);
    this.name = 'NcmRequestError';
    Object.assign(this, { kind, status, code, retryable });
  }
}

const cancelled = () => new NcmRequestError('请求已取消', { kind: 'cancelled' });

export function createRequestClient({ send, encrypt, getCsrf, wait = (ms, signal) => new Promise((resolve, reject) => {
  const finish = () => { signal?.removeEventListener('abort', abort); resolve(); };
  const timer = setTimeout(finish, ms);
  const abort = () => { clearTimeout(timer); signal?.removeEventListener('abort', abort); reject(cancelled()); };
  signal?.addEventListener('abort', abort, { once: true });
  if (signal?.aborted) abort();
}) }) {
  const once = (path, data, { signal, timeoutMs }) => new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(cancelled()); return; }
    let handle;
    let settled = false;
    let timer;
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', abort);
      if (error) reject(error); else resolve(value);
    };
    const abort = () => { finish(cancelled()); handle?.abort?.(); };
    const timeout = () => {
      finish(new NcmRequestError('请求超时', { kind: 'timeout', retryable: true }));
      handle?.abort?.();
    };
    signal?.addEventListener('abort', abort, { once: true });
    timer = setTimeout(timeout, timeoutMs + 100);
    try {
      const csrf = getCsrf();
      const encrypted = encrypt({ ...data, csrf_token: csrf });
      handle = send({
        method: 'POST',
        url: `https://music.163.com${path.replace(/^\/api\//, '/weapi/')}?csrf_token=${encodeURIComponent(csrf)}`,
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        data: `params=${encodeURIComponent(encrypted.params)}&encSecKey=${encodeURIComponent(encrypted.encSecKey)}`,
        responseType: 'json', timeout: timeoutMs,
        onload: response => {
          const status = Number(response.status);
          if (status < 200 || status >= 300 || !status) {
            finish(new NcmRequestError(`HTTP 请求失败（${status || '无状态'}）`, {
              kind: status === 401 || status === 403 ? 'access' : 'http', status,
              retryable: status === 429 || status >= 500
            }));
            return;
          }
          let body = response.response;
          try { if (typeof body === 'string') body = JSON.parse(body); }
          catch { body = null; }
          if (!body || typeof body !== 'object' || !Number.isFinite(body.code)) {
            finish(new NcmRequestError('接口返回了无法识别的数据', { kind: 'format', status }));
            return;
          }
          if (body.code !== 200) {
            finish(new NcmRequestError(body.message || body.msg || `接口拒绝请求（${body.code}）`, {
              kind: 'api', status, code: body.code, retryable: body.code === 429 || body.code === 503
            }));
            return;
          }
          finish(null, body);
        },
        onerror: () => finish(new NcmRequestError('网络连接失败', { retryable: true })),
        ontimeout: timeout,
        onabort: () => finish(cancelled())
      });
    } catch (error) { finish(error); }
  });

  return async (path, data, { readOnly = false, signal, timeoutMs = 15000, retries = 2 } = {}) => {
    for (let attempt = 0; ; attempt++) {
      try { return await once(path, data, { signal, timeoutMs }); }
      catch (error) {
        if (!readOnly || !error.retryable || attempt >= retries || signal?.aborted) throw error;
        await wait(300 * 2 ** attempt, signal);
      }
    }
  };
}
