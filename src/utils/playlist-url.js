export function parsePlaylistUrl(href) {
  try {
    const url = new URL(href);
    const route = url.hash.startsWith('#/') ? new URL(url.hash.slice(1), url.origin) : url;
    if (!/^\/playlist\/?$/.test(route.pathname)) return null;
    const id = route.searchParams.get('id');
    return id && /^[1-9]\d*$/.test(id) ? id : null;
  } catch { return null; }
}
export const getPlaylistIdFromLocation = () => parsePlaylistUrl(location.href);
