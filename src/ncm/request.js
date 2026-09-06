import { weapi } from './weapi.js';
import { createRequestClient } from './transport.js';

function getCsrfToken() {
  const match = document.cookie.match(/(?:^|;\s*)(?:_csrf|__csrf)=([^;]+)/);
  return match ? match[1] : '';
}

export const weapiPost = createRequestClient({
  send: options => GM_xmlhttpRequest(options), encrypt: weapi, getCsrf: getCsrfToken
});
