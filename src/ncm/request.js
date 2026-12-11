import { weapi } from './weapi.js';
import { createRequestClient } from './transport.js';

function getCsrfToken() {
  const match = document.cookie.match(/(?:^|;\s*)(?:_csrf|__csrf)=([^;]+)/);
  return match ? match[1] : '';
}

const browserClient = createRequestClient({
  send: options => GM_xmlhttpRequest(options), encrypt: weapi, getCsrf: getCsrfToken
});

// Runtime injection for CLI; browser keeps its default GM transport.
let overrideClient = null;
export function configureRequestClient(client) {
  if (client !== null && typeof client !== 'function') throw new TypeError('Request client must be a function');
  overrideClient = client;
}

export const weapiPost = (...args) => (overrideClient || browserClient)(...args);
