// ==UserScript==
// @name         网易云音乐歌单排序
// @namespace    https://github.com/Harmonese/ncm-playlist-sort-and-move
// @version      1.1.0
// @description  网易云音乐网页版歌单管理工具，支持歌单编辑器、排序、随机排序、批量移动和批量删除歌曲
// @author       Harmonese
// @license      MIT
// @icon         https://raw.githubusercontent.com/Harmonese/ncm-playlist-sort-and-move/main/assets/icon.png
// @homepageURL  https://github.com/Harmonese/ncm-playlist-sort-and-move
// @supportURL   https://github.com/Harmonese/ncm-playlist-sort-and-move/issues
// @updateURL    https://raw.githubusercontent.com/Harmonese/ncm-playlist-sort-and-move/main/ncm-playlist-sort-and-move.user.js
// @downloadURL  https://raw.githubusercontent.com/Harmonese/ncm-playlist-sort-and-move/main/ncm-playlist-sort-and-move.user.js
// @match        https://music.163.com/*
// @require      https://cdn.jsdelivr.net/npm/pinyin-pro@3.29.3/dist/index.js
// @require      https://fastly.jsdelivr.net/npm/node-forge@1.3.1/dist/forge.min.js
// @require      https://fastly.jsdelivr.net/npm/sweetalert2@11.26.3/dist/sweetalert2.all.min.js
// @grant        GM_xmlhttpRequest
// @grant        GM_addStyle
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      music.163.com
// ==/UserScript==

(() => {
  // src/utils/dom.js
  var q = (sel, root = document) => root.querySelector(sel);
  function showToast(text) {
    try {
      if (window.top && window.top.g_showTipCard) {
        window.top.g_showTipCard({ tip: text, type: 1 });
        return;
      }
    } catch (e) {
    }
    console.log("[NCM-SORT]", text);
  }

  // src/utils/playlist-url.js
  function parsePlaylistUrl(href) {
    try {
      const url = new URL(href);
      const route = url.hash.startsWith("#/") ? new URL(url.hash.slice(1), url.origin) : url;
      if (!/^\/playlist\/?$/.test(route.pathname)) return null;
      const id2 = route.searchParams.get("id");
      return id2 && /^[1-9]\d*$/.test(id2) ? id2 : null;
    } catch {
      return null;
    }
  }
  var getPlaylistIdFromLocation = () => parsePlaylistUrl(location.href);

  // src/ncm/weapi.js
  var iv = "0102030405060708";
  var presetKey = "0CoJUm6Qyw8W8jud";
  var base62 = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  var publicKey = `-----BEGIN PUBLIC KEY-----
MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDgtQn2JZ34ZC28NWYpAUd98iZ37BUrX/aKzmFbt7clFSs6sXqHauqKWqdtLkF2KexO40H1YTX8z2lSgBBOAxLsvaklV8k4cBFK9snQXE9/DDaFt6Rr7iVZMldczhC0JNgTz+SHXT6CBHuX3e9SdB1Ua44oncaTWz7OBGLbCiK45wIDAQAB
-----END PUBLIC KEY-----`;
  function aesEncrypt(text, key, ivStr, forge2) {
    const cipher = forge2.cipher.createCipher("AES-CBC", key);
    cipher.start({ iv: ivStr });
    cipher.update(forge2.util.createBuffer(forge2.util.encodeUtf8(text)));
    cipher.finish();
    return forge2.util.encode64(cipher.output.getBytes());
  }
  function rsaEncrypt(str, pemPublicKey, forge2) {
    const k = forge2.pki.publicKeyFromPem(pemPublicKey);
    const encrypted = k.encrypt(str, "NONE");
    return forge2.util.bytesToHex(encrypted);
  }
  function createWeapi(forge2) {
    return function encrypt(obj) {
      const text = JSON.stringify(obj);
      let secretKey = "";
      for (let i = 0; i < 16; i++) secretKey += base62.charAt(Math.floor(Math.random() * 62));
      return {
        params: aesEncrypt(aesEncrypt(text, presetKey, iv, forge2), secretKey, iv, forge2),
        encSecKey: rsaEncrypt(secretKey.split("").reverse().join(""), publicKey, forge2)
      };
    };
  }
  var weapi = (obj) => createWeapi(forge)(obj);

  // src/ncm/transport.js
  var NcmRequestError = class extends Error {
    constructor(message, { kind = "network", status = null, code = null, retryable = false } = {}) {
      super(message);
      this.name = "NcmRequestError";
      Object.assign(this, { kind, status, code, retryable });
    }
  };
  var cancelled = () => new NcmRequestError("\u8BF7\u6C42\u5DF2\u53D6\u6D88", { kind: "cancelled" });
  function createRequestClient({ send, encrypt, getCsrf, wait = (ms, signal) => new Promise((resolve, reject) => {
    const finish = () => {
      signal?.removeEventListener("abort", abort);
      resolve();
    };
    const timer = setTimeout(finish, ms);
    const abort = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
      reject(cancelled());
    };
    signal?.addEventListener("abort", abort, { once: true });
    if (signal?.aborted) abort();
  }) }) {
    const once = (path, data, { signal, timeoutMs }) => new Promise((resolve, reject) => {
      if (signal?.aborted) {
        reject(cancelled());
        return;
      }
      let handle;
      let settled = false;
      let timer;
      const finish = (error, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        signal?.removeEventListener("abort", abort);
        if (error) reject(error);
        else resolve(value);
      };
      const abort = () => {
        finish(cancelled());
        handle?.abort?.();
      };
      const timeout = () => {
        finish(new NcmRequestError("\u8BF7\u6C42\u8D85\u65F6", { kind: "timeout", retryable: true }));
        handle?.abort?.();
      };
      signal?.addEventListener("abort", abort, { once: true });
      timer = setTimeout(timeout, timeoutMs + 100);
      try {
        const csrf = getCsrf();
        const encrypted = encrypt({ ...data, csrf_token: csrf });
        handle = send({
          method: "POST",
          url: `https://music.163.com${path.replace(/^\/api\//, "/weapi/")}?csrf_token=${encodeURIComponent(csrf)}`,
          headers: { "content-type": "application/x-www-form-urlencoded" },
          data: `params=${encodeURIComponent(encrypted.params)}&encSecKey=${encodeURIComponent(encrypted.encSecKey)}`,
          responseType: "json",
          timeout: timeoutMs,
          onload: (response) => {
            const status = Number(response.status);
            if (status < 200 || status >= 300 || !status) {
              finish(new NcmRequestError(`HTTP \u8BF7\u6C42\u5931\u8D25\uFF08${status || "\u65E0\u72B6\u6001"}\uFF09`, {
                kind: status === 401 || status === 403 ? "access" : "http",
                status,
                retryable: status === 429 || status >= 500
              }));
              return;
            }
            let body = response.response;
            try {
              if (typeof body === "string") body = JSON.parse(body);
            } catch {
              body = null;
            }
            if (!body || typeof body !== "object" || !Number.isFinite(body.code)) {
              finish(new NcmRequestError("\u63A5\u53E3\u8FD4\u56DE\u4E86\u65E0\u6CD5\u8BC6\u522B\u7684\u6570\u636E", { kind: "format", status }));
              return;
            }
            if (body.code !== 200) {
              finish(new NcmRequestError(body.message || body.msg || `\u63A5\u53E3\u62D2\u7EDD\u8BF7\u6C42\uFF08${body.code}\uFF09`, {
                kind: "api",
                status,
                code: body.code,
                retryable: body.code === 429 || body.code === 503
              }));
              return;
            }
            finish(null, body);
          },
          onerror: () => finish(new NcmRequestError("\u7F51\u7EDC\u8FDE\u63A5\u5931\u8D25", { retryable: true })),
          ontimeout: timeout,
          onabort: () => finish(cancelled())
        });
      } catch (error) {
        finish(error);
      }
    });
    return async (path, data, { readOnly = false, signal, timeoutMs = 15e3, retries = 2 } = {}) => {
      for (let attempt = 0; ; attempt++) {
        try {
          return await once(path, data, { signal, timeoutMs });
        } catch (error) {
          if (!readOnly || !error.retryable || attempt >= retries || signal?.aborted) throw error;
          await wait(300 * 2 ** attempt, signal);
        }
      }
    };
  }

  // src/ncm/request.js
  function getCsrfToken() {
    const match = document.cookie.match(/(?:^|;\s*)(?:_csrf|__csrf)=([^;]+)/);
    return match ? match[1] : "";
  }
  var browserClient = createRequestClient({
    send: (options) => GM_xmlhttpRequest(options),
    encrypt: weapi,
    getCsrf: getCsrfToken
  });
  var overrideClient = null;
  var weapiPost = (...args) => (overrideClient || browserClient)(...args);

  // src/ncm/api-client.js
  function createNcmApi(post) {
    const read = (path, data, options) => post(path, data, { ...options, readOnly: true });
    return {
      fetchAccount: (options) => read("/api/nuser/account/get", {}, options),
      fetchUserPlaylists: (uid, options) => read("/api/user/playlist", { uid, limit: 1e3, offset: 0 }, options),
      fetchPlaylistDetail: (pid, options) => read("/api/v6/playlist/detail", { id: pid, n: 1e5, s: 8 }, options),
      fetchSongDetailByIds: (ids, options) => read("/api/v3/song/detail", { c: JSON.stringify(ids) }, options),
      updatePlaylistOrder: (pid, ids, options) => post("/api/playlist/manipulate/tracks", { pid, trackIds: JSON.stringify(ids), op: "update" }, options),
      deleteSongsFromPlaylist: (pid, ids, options) => post("/api/playlist/manipulate/tracks", { pid, trackIds: JSON.stringify(ids), op: "del" }, options),
      addSongsToPlaylist: (pid, ids, options) => post("/api/playlist/manipulate/tracks", { pid, trackIds: JSON.stringify(ids), op: "add" }, options),
      fetchAlbumDetail: (id2, options) => read("/api/v1/album/" + id2, {}, options),
      fetchSongRedCount: (songId, options) => read("/api/song/red/count", { songId }, options),
      fetchSongCommentCounts: (ids, options) => read("/api/resource/commentInfo/list", { resourceType: "4", resourceIds: JSON.stringify(ids) }, options)
    };
  }

  // src/ncm/api.js
  var {
    fetchAccount,
    fetchPlaylistDetail,
    fetchSongDetailByIds,
    updatePlaylistOrder,
    deleteSongsFromPlaylist,
    addSongsToPlaylist,
    fetchAlbumDetail,
    fetchSongRedCount,
    fetchSongCommentCounts
  } = createNcmApi(weapiPost);

  // src/data/song.js
  function getArtistText(song) {
    if (song.ar && song.ar.length) return song.ar.map((a) => a.name).join("/");
    if (song.artists && song.artists.length) return song.artists.map((a) => a.name).join("/");
    return "";
  }
  function getAlbumText(song) {
    if (song.al && song.al.name) return song.al.name;
    if (song.album && song.album.name) return song.album.name;
    return "";
  }
  function getPositiveNumber(value) {
    const number = Number.parseInt(value, 10);
    return Number.isFinite(number) && number > 0 ? number : 0;
  }
  function getNonNegativeNumber(value) {
    if (value === null || value === void 0 || value === "") return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 ? number : null;
  }
  function toSongItem(song, originalIndex = null) {
    const artists = (song.ar?.length ? song.ar : song.artists || []).map((artist) => ({
      id: artist.id == null ? null : String(artist.id),
      name: artist.name || ""
    }));
    return {
      id: song.id,
      originalIndex,
      title: song.name || "",
      artist: getArtistText(song),
      artists,
      album: getAlbumText(song),
      albumId: song.al?.id || song.album?.id || 0,
      albumDiscNo: getPositiveNumber(song.disc || song.cd),
      albumTrackNo: getPositiveNumber(song.no),
      publishTime: song.publishTime || 0,
      redCount: getNonNegativeNumber(song.redCount),
      popularity: getNonNegativeNumber(song.popularity ?? song.pop),
      commentCount: getNonNegativeNumber(song.commentCount)
    };
  }

  // src/data/tasks.js
  function checkCancelled(signal) {
    if (signal?.aborted) throw new Error("\u4EFB\u52A1\u5DF2\u53D6\u6D88");
  }
  async function mapConcurrent(values, task, { concurrency = 4, signal, onProgress = () => {
  } } = {}) {
    let cursor = 0;
    let completed = 0;
    let failure;
    const results = new Array(values.length);
    await Promise.all(Array.from({ length: Math.min(concurrency, values.length) }, async () => {
      while (!failure) {
        const index = cursor++;
        if (index >= values.length) return;
        try {
          checkCancelled(signal);
          results[index] = await task(values[index], index);
          onProgress({ completed: ++completed, total: values.length });
        } catch (error) {
          failure = error;
        }
      }
    }));
    if (failure) throw failure;
    checkCancelled(signal);
    return results;
  }
  var ExpiringCache = class {
    constructor(ttl = 5 * 60 * 1e3) {
      this.ttl = ttl;
      this.entries = /* @__PURE__ */ new Map();
    }
    get(key) {
      const entry = this.entries.get(String(key));
      if (!entry || entry.expires <= Date.now()) {
        this.entries.delete(String(key));
        return void 0;
      }
      return entry.value;
    }
    set(key, value, ttl = this.ttl) {
      this.entries.set(String(key), { value, expires: Date.now() + ttl });
      if (this.entries.size > 2e4) this.entries.delete(this.entries.keys().next().value);
      return value;
    }
    clear() {
      this.entries.clear();
    }
    expiresAt(key) {
      return this.entries.get(String(key))?.expires;
    }
  };

  // src/data/song-details.js
  async function fetchSongItems(ids, options = {}) {
    const unique = [...new Set(ids.map(String))];
    const batches = [];
    for (let index = 0; index < unique.length; index += 500) batches.push(unique.slice(index, index + 500));
    const chunks = await mapConcurrent(batches, async (batch) => {
      const response = await fetchSongDetailByIds(batch.map((id2) => ({ id: id2 })), options);
      if (response?.code !== 200 || !Array.isArray(response.songs)) throw new Error("\u6B4C\u66F2\u8BE6\u60C5\u8FD4\u56DE\u4E0D\u5B8C\u6574");
      return response.songs.map((song) => toSongItem(song));
    }, { ...options, concurrency: 3 });
    const map = new Map(chunks.flat().map((item) => [String(item.id), item]));
    const missing = unique.filter((id2) => !map.has(id2));
    if (missing.length) throw new Error(`\u6B4C\u66F2\u8BE6\u60C5\u4E0D\u5B8C\u6574\uFF0C\u7F3A\u5C11 ${missing.length} \u9996\uFF1A${missing.slice(0, 10).join("\u3001")}`);
    return ids.map((id2, originalIndex) => ({ ...map.get(String(id2)), originalIndex }));
  }

  // src/sort/order.js
  function getOriginalIndex(item, fallbackIndex = 0) {
    return Number.isInteger(item?.originalIndex) && item.originalIndex >= 0 ? item.originalIndex : fallbackIndex;
  }
  function stableSort(items, compare, getIndex = getOriginalIndex) {
    return items.map((item, index) => ({
      item,
      index: getIndex(item, index),
      sourceIndex: index
    })).sort((a, b) => compare(a.item, b.item) || a.index - b.index || a.sourceIndex - b.sourceIndex).map(({ item }) => item);
  }
  function compareOriginalOrder(a, b) {
    if (!Number.isInteger(a?.originalIndex) || !Number.isInteger(b?.originalIndex)) {
      return 0;
    }
    return a.originalIndex - b.originalIndex;
  }

  // src/services/playlist-executor.js
  function normalizeSongIds(ids) {
    if (!Array.isArray(ids)) throw new Error("\u6B4C\u66F2\u5217\u8868\u5FC5\u987B\u662F\u6570\u7EC4");
    const values = ids.map((id2) => String(id2));
    if (values.some((id2) => !/^[1-9]\d*$/.test(id2)) || new Set(values).size !== values.length) {
      throw new Error("\u6B4C\u66F2\u5217\u8868\u5305\u542B\u65E0\u6548\u6216\u91CD\u590D ID");
    }
    return values;
  }
  var sameOrder = (a, b) => a.length === b.length && a.every((id2, i) => id2 === b[i]);
  var sameSet = (a, b) => {
    const set = new Set(b);
    return a.length === b.length && a.every((id2) => set.has(id2));
  };
  var difference = (a, b) => {
    const set = new Set(b);
    return a.filter((id2) => !set.has(id2));
  };
  var interrupted = (record) => record.transferPending || ["pending", "running", "failed", "conflict", "restoring"].includes(record.status);
  function abortIfNeeded(signal) {
    if (signal?.aborted) throw new Error("\u4EFB\u52A1\u5DF2\u53D6\u6D88\uFF1B\u64CD\u4F5C\u5386\u53F2\u5DF2\u4FDD\u7559");
  }
  function createPlaylistExecutor({
    repository,
    history,
    withLock,
    now = Date.now,
    newId = () => globalThis.crypto.randomUUID()
  }) {
    const read = async (pid) => {
      const snapshot = await repository.read(pid);
      return { ...snapshot, ids: normalizeSongIds(snapshot.ids) };
    };
    const persist = async (record, changes) => {
      Object.assign(record, changes, { updatedAt: now() });
      await history.save(record);
    };
    const reconcile = async (record, target, { signal, onProgress = () => {
    } } = {}) => {
      let current = await read(record.pid);
      if (!sameOrder(current.ids, record.lastVerifiedIds)) {
        throw new Error("\u6B4C\u5355\u5728\u4EFB\u52A1\u671F\u95F4\u88AB\u5176\u4ED6\u64CD\u4F5C\u4FEE\u6539\uFF0C\u8BF7\u91CD\u65B0\u68C0\u67E5\u5DEE\u5F02");
      }
      const apply = async (kind, ids) => {
        abortIfNeeded(signal);
        current = await read(record.pid);
        if (!sameOrder(current.ids, record.lastVerifiedIds)) {
          throw new Error("\u6B4C\u5355\u5728\u4EFB\u52A1\u671F\u95F4\u53D1\u751F\u53D8\u5316\uFF0C\u5DF2\u505C\u6B62\u540E\u7EED\u5199\u5165");
        }
        const before = current.ids;
        const expected = kind === "add" ? [...before, ...ids] : kind === "delete" ? difference(before, ids) : target;
        await persist(record, { step: kind, stepBeforeIds: before, stepExpectedIds: expected });
        onProgress({ phase: kind, count: ids.length });
        let requestError;
        try {
          const response = await repository[kind](record.pid, ids, { signal });
          if (response?.code !== 200) throw new Error(response?.message || `${kind} \u63A5\u53E3\u672A\u786E\u8BA4\u6210\u529F`);
        } catch (error) {
          requestError = error;
        }
        const observed = await read(record.pid);
        const completed = kind === "order" ? sameOrder(observed.ids, expected) : sameSet(observed.ids, expected);
        const touched = new Set(ids);
        const observedSet = new Set(observed.ids);
        const beforeSet = new Set(before);
        const withinStep = kind === "add" ? before.every((id2) => observedSet.has(id2)) && observed.ids.every((id2) => beforeSet.has(id2) || touched.has(id2)) : kind === "delete" ? observed.ids.every((id2) => beforeSet.has(id2)) && before.filter((id2) => !touched.has(id2)).every((id2) => observedSet.has(id2)) : sameSet(observed.ids, before);
        if (!withinStep) {
          await persist(record, { status: "conflict", error: "\u5199\u5165\u540E\u53D1\u73B0\u9884\u671F\u4E4B\u5916\u7684\u6B4C\u66F2\u53D8\u5316" });
          throw new Error(record.error);
        }
        await persist(record, { lastVerifiedIds: observed.ids, step: completed ? null : kind });
        if (!completed) throw requestError || new Error("\u63A5\u53E3\u8FD4\u56DE\u6210\u529F\uFF0C\u4F46\u6B4C\u5355\u5B9E\u9645\u7ED3\u679C\u4E0E\u76EE\u6807\u4E0D\u4E00\u81F4");
        current = observed;
      };
      const add = difference(target, current.ids);
      const remove = difference(current.ids, target);
      for (let i = 0; i < add.length; i += 500) await apply("add", add.slice(i, i + 500));
      for (let i = 0; i < remove.length; i += 500) await apply("delete", remove.slice(i, i + 500));
      if (!sameOrder(current.ids, target)) await apply("order", target);
      const final = await read(record.pid);
      if (!sameOrder(final.ids, target)) throw new Error("\u6700\u7EC8\u987A\u5E8F\u6821\u9A8C\u5931\u8D25\uFF0C\u8BF7\u5728\u64CD\u4F5C\u5386\u53F2\u4E2D\u7EE7\u7EED\u5904\u7406");
      await persist(record, { lastVerifiedIds: final.ids, step: null });
      return final;
    };
    const fail = async (record, error) => {
      try {
        await persist(record, { status: record.status === "conflict" ? "conflict" : "failed", error: error.message });
      } catch (storageError) {
        error.message += `\uFF1B\u64CD\u4F5C\u8FDB\u5EA6\u4FDD\u5B58\u5931\u8D25\uFF1A${storageError.message}`;
      }
      error.recordId = record.id;
      throw error;
    };
    return {
      async keepCurrent({ pid, recordId, reviewedIds }) {
        pid = String(pid);
        return withLock(pid, async () => {
          const record = (await history.list(pid)).find((item) => item.id === recordId);
          if (!record || record.transfer) throw new Error("\u8BF7\u901A\u8FC7\u5BF9\u5E94\u7684\u4EFB\u52A1\u5165\u53E3\u5904\u7406\u6B64\u8BB0\u5F55");
          const current = await read(pid);
          if (!sameOrder(current.ids, normalizeSongIds(reviewedIds))) throw new Error("\u6B4C\u5355\u5728\u9884\u89C8\u540E\u53D1\u751F\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u68C0\u67E5");
          await persist(record, {
            status: "abandoned",
            lastVerifiedIds: current.ids,
            resolvedIds: current.ids,
            step: null,
            error: null
          });
          return { ids: current.ids, record };
        });
      },
      async execute({ pid, beforeIds, targetIds, operation = "sort", playlistName = "", signal, onProgress }) {
        pid = String(pid);
        const before = normalizeSongIds(beforeIds);
        const target = normalizeSongIds(targetIds);
        return withLock(pid, async () => {
          abortIfNeeded(signal);
          const pending = (await history.list(pid)).find(interrupted);
          if (pending) throw new Error("\u8FD9\u4E2A\u6B4C\u5355\u6709\u672A\u5B8C\u6210\u4EFB\u52A1\uFF0C\u8BF7\u5148\u4ECE\u64CD\u4F5C\u5386\u53F2\u7EE7\u7EED\u6267\u884C\u6216\u6062\u590D");
          const current = await read(pid);
          if (!sameOrder(current.ids, before)) throw new Error("\u6B4C\u5355\u5DF2\u53D1\u751F\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u6253\u5F00\u5DE5\u5177\u68C0\u67E5\u5DEE\u5F02");
          if (sameOrder(before, target)) return { changed: false, ids: before };
          const record = {
            version: 1,
            id: newId(),
            pid,
            playlistName: playlistName || current.name,
            operation,
            beforeIds: before,
            targetIds: target,
            lastVerifiedIds: before,
            status: "pending",
            createdAt: now(),
            updatedAt: now(),
            step: null,
            error: null
          };
          await history.save(record);
          try {
            await persist(record, { status: "running", goal: "target" });
            const final = await reconcile(record, target, { signal, onProgress });
            await persist(record, { status: "completed", error: null });
            return { changed: true, ids: final.ids, record };
          } catch (error) {
            return fail(record, error);
          }
        });
      },
      async recover({ pid, recordId, mode = "restore", signal, onProgress, reviewedIds }) {
        pid = String(pid);
        if (!["restore", "resume"].includes(mode)) throw new Error("\u65E0\u6548\u7684\u6062\u590D\u65B9\u5F0F");
        return withLock(pid, async () => {
          const records = await history.list(pid);
          const saved = records.find((item) => item.id === recordId);
          if (!saved) throw new Error("\u6CA1\u6709\u627E\u5230\u8FD9\u6B21\u64CD\u4F5C\u7684\u5907\u4EFD");
          const record = structuredClone(saved);
          if (records.some((item) => item.id !== recordId && interrupted(item))) {
            throw new Error("\u8BF7\u5148\u5904\u7406\u8FD9\u4E2A\u6B4C\u5355\u7684\u5176\u4ED6\u672A\u5B8C\u6210\u4EFB\u52A1");
          }
          const current = await read(pid);
          const reviewed = reviewedIds != null;
          if (reviewed && !sameOrder(current.ids, normalizeSongIds(reviewedIds))) {
            throw new Error("\u6B4C\u5355\u5728\u6062\u590D\u9884\u89C8\u671F\u95F4\u53D1\u751F\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u68C0\u67E5\u5DEE\u5F02");
          }
          let allowed = sameOrder(current.ids, record.lastVerifiedIds);
          if (!allowed && record.step && record.stepBeforeIds && record.stepExpectedIds) {
            const before = record.stepBeforeIds;
            const expected = record.stepExpectedIds;
            const currentSet = new Set(current.ids), beforeSet = new Set(before), expectedSet = new Set(expected);
            if (record.step === "add") allowed = before.every((id2) => currentSet.has(id2)) && current.ids.every((id2) => expectedSet.has(id2));
            if (record.step === "delete") allowed = expected.every((id2) => currentSet.has(id2)) && current.ids.every((id2) => beforeSet.has(id2));
            if (record.step === "order") allowed = sameOrder(current.ids, expected);
          }
          if ((!allowed || record.status === "conflict") && !reviewed) throw new Error("\u5F53\u524D\u6B4C\u5355\u5B58\u5728\u5176\u4ED6\u53D8\u5316\uFF0C\u4E0D\u80FD\u81EA\u52A8\u8986\u76D6\uFF1B\u8BF7\u5BFC\u51FA\u5907\u4EFD\u5E76\u68C0\u67E5\u5DEE\u5F02");
          const target = mode === "restore" ? record.beforeIds : record.targetIds;
          try {
            await persist(record, {
              status: mode === "restore" ? "restoring" : "running",
              goal: mode === "restore" ? "before" : "target",
              lastVerifiedIds: current.ids,
              error: null,
              recoverySnapshots: [...record.recoverySnapshots || [], { ids: current.ids, createdAt: now(), mode }].slice(-50)
            });
            const final = await reconcile(record, target, { signal, onProgress });
            await persist(record, { status: mode === "restore" ? "restored" : "completed", error: null });
            return { changed: !sameOrder(current.ids, final.ids), ids: final.ids, record };
          } catch (error) {
            return fail(record, error);
          }
        });
      }
    };
  }

  // src/data/playlist.js
  function getPlaylistTrackIds(playlist) {
    if (Array.isArray(playlist?.trackIds) && playlist.trackIds.length) {
      return playlist.trackIds.map((track) => track.id);
    }
    return (playlist?.tracks || []).map((song) => song.id);
  }
  function assertCompleteSongItems(originalSongIds, items) {
    const expectedIds = originalSongIds.map((id2) => String(id2));
    const actualIds = items.map((item) => String(item.id));
    const expectedCounts = /* @__PURE__ */ new Map();
    const actualCounts = /* @__PURE__ */ new Map();
    for (const id2 of expectedIds) expectedCounts.set(id2, (expectedCounts.get(id2) || 0) + 1);
    for (const id2 of actualIds) actualCounts.set(id2, (actualCounts.get(id2) || 0) + 1);
    const complete = expectedIds.length === actualIds.length && expectedCounts.size === actualCounts.size && [...expectedCounts].every(([id2, count2]) => actualCounts.get(id2) === count2);
    if (complete) return;
    const missingIds = [...expectedCounts].filter(([id2, count2]) => (actualCounts.get(id2) || 0) < count2).map(([id2]) => id2);
    throw new Error(
      `\u6B4C\u5355\u6B4C\u66F2\u8BE6\u60C5\u4E0D\u5B8C\u6574\uFF1A\u5E94\u6709 ${expectedIds.length} \u9996\uFF0C\u5B9E\u9645\u83B7\u53D6 ${actualIds.length} \u9996${missingIds.length ? `\uFF1B\u7F3A\u5C11 ${missingIds.slice(0, 5).join("\u3001")}` : ""}`
    );
  }
  async function getAllSongs(pid, options = {}) {
    const detail = await fetchPlaylistDetail(pid, options);
    if (!detail || detail.code !== 200) throw new Error("playlist/detail failed: " + JSON.stringify(detail));
    const pl = detail.playlist;
    if (!pl) throw new Error("\u6B4C\u5355\u8BE6\u60C5\u683C\u5F0F\u4E0D\u6B63\u786E");
    const originalSongIds = normalizeSongIds(getPlaylistTrackIds(pl));
    const trackCount = Number(pl.trackCount);
    if (!Number.isSafeInteger(trackCount) || trackCount !== originalSongIds.length) {
      throw new Error(
        `\u6B4C\u5355\u6B4C\u66F2\u7D22\u5F15\u4E0D\u5B8C\u6574\uFF1A\u5E94\u6709 ${trackCount} \u9996\uFF0C\u5B9E\u9645\u83B7\u53D6 ${originalSongIds.length} \u9996`
      );
    }
    const originalIndexById = new Map(
      originalSongIds.map((id2, index) => [String(id2), index])
    );
    const items = [];
    if (pl.trackCount > (pl.tracks?.length || 0) && originalSongIds.length) {
      items.push(...await fetchSongItems(originalSongIds, options));
    } else {
      for (const [index, song] of (pl.tracks || []).entries()) {
        items.push(toSongItem(song, originalIndexById.get(String(song.id)) ?? index));
      }
    }
    assertCompleteSongItems(originalSongIds, items);
    return {
      playlist: pl,
      items: stableSort(items, (a, b) => a.originalIndex - b.originalIndex),
      originalSongIds
    };
  }

  // src/ui/styles.js
  var swalClasses = Object.freeze({
    popup: "ncm-sort-popup",
    title: "ncm-sort-popup-title",
    htmlContainer: "ncm-sort-popup-content",
    confirmButton: "ncm-sort-confirm",
    cancelButton: "ncm-sort-cancel",
    closeButton: "ncm-sort-close"
  });
  var dangerSwalClasses = Object.freeze({
    ...swalClasses,
    popup: "ncm-sort-popup ncm-sort-danger-popup"
  });
  function installStyles() {
    GM_addStyle(`
    .ncm-sort-title-btn i {
      font-style: normal;
    }

    .ncm-sort-popup {
      width: min(92vw, 460px) !important;
      padding: 26px 26px 22px !important;
      border: 1px solid #e1e6e8 !important;
      border-radius: 14px !important;
      box-shadow: 0 18px 50px rgba(24, 34, 38, 0.18) !important;
      color: #263238 !important;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif !important;
    }

    .ncm-sort-manual-popup {
      width: min(92vw, 720px) !important;
    }

    .ncm-sort-script-popup {
      width: min(92vw, 760px) !important;
    }

    .ncm-sort-popup .swal2-title {
      margin: 0 0 20px !important;
      padding: 0 !important;
      color: #20282b !important;
      font-size: 21px !important;
      font-weight: 700 !important;
      line-height: 1.35 !important;
    }

    .ncm-sort-popup .swal2-html-container {
      margin: 0 !important;
      color: #4f5b60 !important;
      font-size: 14px !important;
      line-height: 1.6 !important;
    }

    .ncm-sort-popup .swal2-html-container p {
      margin: 0;
    }

    .ncm-sort-popup .swal2-actions {
      width: 100%;
      margin: 22px 0 0 !important;
      gap: 10px;
    }

    .ncm-sort-popup .swal2-confirm,
    .ncm-sort-popup .swal2-deny,
    .ncm-sort-popup .swal2-cancel {
      min-width: 92px;
      min-height: 40px;
      margin: 0 !important;
      padding: 0 18px !important;
      border: 0 !important;
      border-radius: 8px !important;
      box-shadow: none !important;
      font-size: 14px !important;
      font-weight: 600 !important;
      line-height: 40px !important;
      transition: background-color 0.15s ease, transform 0.15s ease !important;
    }

    .ncm-sort-popup .swal2-confirm {
      background: #2f7d75 !important;
      color: #fff !important;
    }

    .ncm-sort-popup .swal2-confirm:hover {
      background: #256860 !important;
    }

    .ncm-sort-popup .swal2-deny,
    .ncm-sort-popup .swal2-cancel {
      background: #eef1f2 !important;
      color: #465257 !important;
    }

    .ncm-sort-popup .swal2-deny:hover,
    .ncm-sort-popup .swal2-cancel:hover {
      background: #e1e6e8 !important;
    }

    .ncm-sort-popup .swal2-confirm:active,
    .ncm-sort-popup .swal2-cancel:active,
    .ncm-sort-menu-button:active,
    .ncm-sort-choice-button:active {
      transform: translateY(1px);
    }

    .ncm-sort-danger-popup .swal2-confirm {
      background: #c84f4f !important;
    }

    .ncm-sort-danger-popup .swal2-confirm:hover {
      background: #ad3f3f !important;
    }

    .ncm-sort-menu,
    .ncm-sort-choice-list {
      display: grid;
      gap: 10px;
    }

    .ncm-sort-menu-button,
    .ncm-sort-choice-button {
      display: flex;
      width: 100%;
      min-height: 44px;
      align-items: center;
      justify-content: flex-start;
      box-sizing: border-box;
      margin: 0 !important;
      padding: 0 16px !important;
      border: 1px solid #dfe5e7 !important;
      border-radius: 8px !important;
      background: #f7f9f9 !important;
      color: #2e393d !important;
      font-size: 14px !important;
      font-weight: 600 !important;
      line-height: 1.4 !important;
      text-align: left;
      cursor: pointer;
      transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease, transform 0.15s ease !important;
    }

    .ncm-sort-menu-button:hover,
    .ncm-sort-choice-button:hover {
      border-color: #73a9a3 !important;
      background: #edf6f4 !important;
      color: #205e58 !important;
    }

    .ncm-sort-choice-button.is-selected {
      border-color: #5c9a93 !important;
      background: #e5f2f0 !important;
      color: #205e58 !important;
      box-shadow: inset 3px 0 0 #2f7d75 !important;
    }

    .ncm-sort-choice-button:disabled {
      cursor: not-allowed;
    }

    .ncm-sort-menu-button-danger {
      border-color: #efd0d0 !important;
      background: #fff7f7 !important;
      color: #a83e3e !important;
    }

    .ncm-sort-menu-button-danger:hover {
      border-color: #d98282 !important;
      background: #fff0f0 !important;
      color: #8f3030 !important;
    }

    .ncm-sort-intro {
      margin-bottom: 18px !important;
      text-align: left;
    }

    .ncm-sort-title-settings {
      display: grid;
      gap: 16px;
      text-align: left;
    }

    .ncm-sort-title-settings .ncm-sort-intro {
      margin-bottom: 0 !important;
    }

    .ncm-sort-switch-row {
      display: flex;
      align-items: flex-start;
      gap: 10px;
      cursor: pointer;
    }

    .ncm-sort-switch-row.is-disabled {
      opacity: 0.48;
      cursor: not-allowed;
    }

    .ncm-sort-date-settings {
      display: grid;
      gap: 12px;
      margin-bottom: 18px;
      padding: 14px;
      border: 1px solid #e0e6e8;
      border-radius: 8px;
      background: #fbfcfc;
      text-align: left;
    }

    .ncm-sort-date-order {
      display: grid;
      gap: 8px;
      margin-bottom: 18px;
      text-align: left;
      transition: opacity 0.15s ease;
    }

    .ncm-sort-date-order.is-disabled {
      opacity: 0.48;
    }

    .ncm-sort-switch-row input {
      position: absolute;
      width: 1px;
      height: 1px;
      overflow: hidden;
      clip: rect(0 0 0 0);
      clip-path: inset(50%);
      white-space: nowrap;
    }

    .ncm-sort-switch {
      position: relative;
      flex: 0 0 auto;
      width: 36px;
      height: 20px;
      margin-top: 1px;
      border-radius: 10px;
      background: #cbd4d6;
      transition: background-color 0.15s ease;
    }

    .ncm-sort-switch::after {
      position: absolute;
      top: 3px;
      left: 3px;
      width: 14px;
      height: 14px;
      border-radius: 50%;
      background: #fff;
      box-shadow: 0 1px 3px rgba(24, 34, 38, 0.2);
      content: '';
      transition: transform 0.15s ease;
    }

    .ncm-sort-switch-row input:checked + .ncm-sort-switch {
      background: #2f7d75;
    }

    .ncm-sort-switch-row input:checked + .ncm-sort-switch::after {
      transform: translateX(16px);
    }

    .ncm-sort-switch-row input:focus-visible + .ncm-sort-switch {
      box-shadow: 0 0 0 3px rgba(92, 154, 147, 0.18);
    }

    .ncm-sort-switch-label {
      display: block;
      color: #2e393d;
      font-size: 14px;
      font-weight: 600;
      line-height: 1.4;
    }

    .ncm-sort-switch-help {
      display: block;
      margin-top: 3px;
      color: #6c787d;
      font-size: 12px;
      line-height: 1.45;
    }

    .ncm-sort-priority-panel {
      min-width: 0;
      margin: 0;
      padding: 14px 14px 12px;
      border: 1px solid #e0e6e8;
      border-radius: 8px;
      text-align: left;
      transition: opacity 0.15s ease, background-color 0.15s ease;
    }

    .ncm-sort-priority-panel legend {
      padding: 0 6px;
      color: #3e4a4f;
      font-size: 13px;
      font-weight: 700;
    }

    .ncm-sort-priority-panel.is-disabled {
      opacity: 0.48;
      background: #f4f6f6;
    }

    .ncm-sort-conditional.is-hidden {
      display: none;
    }

    .ncm-sort-priority-panel .ncm-sort-help {
      margin: 0 0 10px !important;
    }

    .ncm-sort-select-row {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 12px;
      margin-top: 12px;
    }

    .ncm-sort-select {
      min-width: 144px;
      height: 36px;
      box-sizing: border-box;
      padding: 0 30px 0 10px;
      border: 1px solid #d5dddf;
      border-radius: 7px;
      background: #fff;
      color: #344146;
      font: inherit;
      font-size: 13px;
      cursor: pointer;
    }

    .ncm-sort-select:focus {
      border-color: #5c9a93;
      box-shadow: 0 0 0 3px rgba(92, 154, 147, 0.16);
      outline: none;
    }

    .ncm-sort-priority-list {
      display: grid;
      gap: 7px;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .ncm-sort-scroll-container {
      max-height: min(62vh, 560px);
      overflow-y: auto;
      padding: 2px 5px 2px 0;
      scrollbar-color: #a9c8c4 #f1f5f4;
      scrollbar-width: thin;
    }

    .ncm-sort-scroll-container::-webkit-scrollbar {
      width: 8px;
    }

    .ncm-sort-scroll-container::-webkit-scrollbar-track {
      border-radius: 4px;
      background: #f1f5f4;
    }

    .ncm-sort-scroll-container::-webkit-scrollbar-thumb {
      border: 2px solid #f1f5f4;
      border-radius: 4px;
      background: #a9c8c4;
    }

    .ncm-sort-song-item {
      min-height: 52px;
    }

    .ncm-sort-drag-placeholder {
      box-sizing: border-box;
      min-height: 38px;
      border: 1px dashed #8dbbb5;
      border-radius: 7px;
      background: #edf6f4;
    }

    .ncm-sort-song-list .ncm-sort-drag-placeholder {
      min-height: 52px;
    }

    .ncm-sort-song-name {
      flex: 1 1 auto;
    }

    .ncm-sort-song-details {
      display: grid;
      min-width: 0;
      gap: 2px;
      flex: 1 1 auto;
      text-align: left;
    }

    .ncm-sort-song-title,
    .ncm-sort-song-meta {
      display: block;
      min-width: 0;
      overflow-wrap: anywhere;
      text-align: left;
    }

    .ncm-sort-song-title {
      color: #2e393d;
      line-height: 1.4;
    }

    .ncm-sort-song-meta {
      color: #7a8588;
      font-size: 12px;
      font-weight: 400;
      line-height: 1.35;
    }

    .ncm-sort-priority-item {
      display: flex;
      min-height: 38px;
      align-items: center;
      justify-content: space-between;
      gap: 10px;
      box-sizing: border-box;
      padding: 5px 7px 5px 9px;
      border: 1px solid #e1e7e8;
      border-radius: 7px;
      background: #fbfcfc;
      cursor: grab;
      user-select: none;
      transition: border-color 0.15s ease, box-shadow 0.15s ease, opacity 0.15s ease, background-color 0.15s ease;
    }

    .ncm-sort-priority-item:hover {
      border-color: #b9d6d2;
      background: #f6fbfa;
    }

    .ncm-sort-priority-item.is-dragging {
      opacity: 0.55;
      border-color: #5c9a93;
      background: #e5f2f0;
      box-shadow: 0 5px 14px rgba(47, 125, 117, 0.16);
      cursor: grabbing;
    }

    .ncm-sort-priority-item.is-drag-source-hidden {
      position: fixed !important;
      top: -10000px !important;
      left: -10000px !important;
      width: 1px !important;
      height: 1px !important;
      min-height: 0 !important;
      margin: 0 !important;
      padding: 0 !important;
      opacity: 0;
      pointer-events: none;
    }

    body.ncm-sort-is-pointer-dragging,
    body.ncm-sort-is-pointer-dragging * {
      cursor: grabbing !important;
    }

    .ncm-sort-priority-name {
      display: flex;
      min-width: 0;
      align-items: center;
      gap: 9px;
      color: #344146;
      font-size: 13px;
      font-weight: 600;
    }

    .ncm-sort-priority-index {
      display: inline-flex;
      width: 21px;
      height: 21px;
      align-items: center;
      justify-content: center;
      border-radius: 50%;
      background: #edf2f2;
      color: #56706d;
      font-size: 12px;
      font-weight: 700;
    }

    .ncm-sort-song-list .ncm-sort-priority-index {
      width: 3.2em;
      min-width: 3.2em;
      height: 24px;
      border-radius: 6px;
    }

    .ncm-sort-priority-actions {
      display: inline-flex;
      align-items: center;
    }

    .ncm-sort-drag-handle {
      display: inline-flex;
      width: 30px;
      height: 30px;
      align-items: center;
      justify-content: center;
      margin: 0 !important;
      padding: 0 !important;
      border: 1px solid #dce4e5;
      border-radius: 6px !important;
      background: #fff;
      color: #6a777b;
      font-size: 16px;
      font-weight: 700;
      letter-spacing: 1px;
      line-height: 1;
      cursor: grab;
      touch-action: none;
      transition: background-color 0.15s ease, border-color 0.15s ease, color 0.15s ease;
    }

    .ncm-sort-drag-handle:hover,
    .ncm-sort-drag-handle:focus-visible {
      border-color: #73a9a3;
      background: #edf6f4;
      color: #205e58;
      outline: none;
    }

    .ncm-sort-drag-handle:active {
      cursor: grabbing;
    }

    .ncm-sort-priority-panel.is-disabled .ncm-sort-drag-handle {
      cursor: not-allowed;
    }

    .ncm-sort-help {
      margin-top: 6px !important;
      color: #6c787d !important;
      font-size: 13px !important;
      line-height: 1.55 !important;
    }

    .ncm-sort-detected {
      display: inline-block;
      max-width: 100%;
      box-sizing: border-box;
      margin-top: 10px !important;
      padding: 5px 9px;
      border: 1px solid #d7e8e5;
      border-radius: 6px;
      background: #f1f8f7;
      color: #286b64 !important;
      font-size: 12px !important;
      line-height: 1.45 !important;
    }

    .ncm-sort-warning {
      margin-top: 8px !important;
      color: #bd4848 !important;
      font-size: 13px !important;
      line-height: 1.55 !important;
    }

    .ncm-sort-script-editor,
    .ncm-sort-script-preview {
      text-align: left;
    }

    .ncm-sort-script-editor {
      position: relative;
    }

    .ncm-sort-script-preview {
      position: relative;
    }

    .ncm-sort-script-manual-button {
      position: absolute;
      top: -4px;
      right: 0;
      display: inline-flex;
      align-items: center;
      gap: 5px;
      min-height: 28px;
      padding: 0 9px;
      border: 1px solid #d7e3e1;
      border-radius: 6px;
      background: #f7fbfa;
      color: #347b73;
      font-size: 12px;
      cursor: pointer;
    }

    .ncm-sort-script-manual-button:hover,
    .ncm-sort-script-manual-button.is-open {
      border-color: #8dbab5;
      background: #edf6f4;
      color: #205e58;
    }

    .ncm-sort-script-manual-button > span {
      display: inline-grid;
      width: 15px;
      height: 15px;
      place-items: center;
      border: 1px solid currentColor;
      border-radius: 50%;
      font-size: 10px;
      font-weight: 700;
    }

    .ncm-sort-script-manual {
      max-height: min(58vh, 520px);
      overflow-y: auto;
      margin: 0 0 14px;
      padding: 18px 14px 13px;
      border: 1px solid #dce8e5;
      border-radius: 8px;
      background: #f7fbfa;
      color: #566368;
      font-size: 12px;
      line-height: 1.55;
    }

    .ncm-sort-script-manual-title {
      margin: 13px 0 4px;
      color: #263238;
      font-size: 13px;
      font-weight: 700;
      line-height: 1.35;
    }

    .ncm-sort-script-manual > .ncm-sort-script-manual-title:first-child {
      margin-top: 0;
    }

    .ncm-sort-script-manual-grid {
      display: grid;
      grid-template-columns: minmax(0, 1.35fr) minmax(0, 1fr);
      gap: 5px 14px;
      align-items: baseline;
    }

    .ncm-sort-script-manual-grid code,
    .ncm-sort-script-manual pre {
      color: #286b64;
      font: 11px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
    }

    .ncm-sort-script-manual p {
      margin: 0 0 10px;
      color: #626f74;
      font-size: 12px;
    }

    .ncm-sort-script-manual p code,
    .ncm-sort-script-manual li code {
      color: #286b64;
      font: 11px/1.5 ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
    }

    .ncm-sort-script-manual ul {
      display: grid;
      gap: 5px;
      margin: 0 0 12px;
      padding-left: 18px;
      color: #626f74;
      font-size: 12px;
    }

    .ncm-sort-script-manual li {
      padding-left: 2px;
    }

    .ncm-sort-script-manual pre {
      margin: 8px 0 0;
      padding: 7px 9px;
      border-radius: 5px;
      background: #edf6f4;
      white-space: pre-wrap;
    }

    .ncm-sort-script-manual .ncm-sort-script-manual-note {
      margin: 10px 0 0;
      color: #7b878b;
      font-size: 11px;
    }

    .ncm-sort-script-columns {
      display: grid;
      grid-template-columns: minmax(0, 1fr);
      gap: 14px;
      text-align: left;
    }

    .ncm-sort-script-preview-panel,
    .ncm-sort-script-command-panel {
      min-width: 0;
    }

    .ncm-sort-script-panel-title {
      margin-bottom: 7px;
      color: #3e4a4f;
      font-size: 13px;
      font-weight: 700;
    }

    .ncm-sort-script-live-preview {
      --ncm-sort-script-viewport-height: min(58vh, 520px);
      min-height: var(--ncm-sort-script-viewport-height);
      max-height: var(--ncm-sort-script-viewport-height);
      box-sizing: border-box;
      overflow-y: auto;
      padding: 0 10px;
      border: 1px solid #e0e6e8;
      border-radius: 8px;
      background: #fbfcfc;
      scrollbar-color: #a9c8c4 #f1f5f4;
      scrollbar-width: thin;
    }

    .ncm-sort-script-scroll-wrap {
      position: relative;
    }

    .ncm-sort-script-active-line {
      position: absolute;
      display: none;
      z-index: 3;
      right: 1px;
      left: 1px;
      height: 21.45px;
      box-sizing: border-box;
      border-top: 1px solid rgba(47, 125, 117, 0.36);
      border-bottom: 1px solid rgba(47, 125, 117, 0.36);
      background: rgba(92, 154, 147, 0.12);
      pointer-events: none;
    }

    .ncm-sort-script-active-line::after {
      position: absolute;
      top: -1px;
      right: 7px;
      padding: 1px 4px;
      border-radius: 3px;
      background: rgba(47, 125, 117, 0.9);
      color: #fff;
      content: attr(data-order);
      font-size: 10px;
      line-height: 18px;
    }

    .ncm-sort-script-live-summary {
      display: grid;
      grid-template-columns: repeat(2, minmax(0, 1fr));
      gap: 5px 9px;
      margin-bottom: 7px;
      color: #58666a;
      font-size: 12px;
    }

    .ncm-sort-script-live-summary strong {
      color: #2e393d;
      font-size: 13px;
    }

    .ncm-sort-script-live-summary .is-added,
    .ncm-sort-script-preview-row.is-added .ncm-sort-script-preview-marker {
      color: #2f7d75;
    }

    .ncm-sort-script-live-summary .is-removed {
      color: #a83e3e;
    }

    .ncm-sort-script-live-summary .is-loading,
    .ncm-sort-script-live-summary .is-error {
      grid-column: 1 / -1;
    }

    .ncm-sort-script-live-summary .is-loading {
      color: #6c787d;
    }

    .ncm-sort-script-live-summary .is-error {
      color: #a83e3e;
    }

    .ncm-sort-script-preview-list {
      display: grid;
      gap: 4px;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .ncm-sort-script-preview-list::before,
    .ncm-sort-script-preview-list::after {
      display: block;
      height: calc((min(58vh, 520px) - 32px) / 2);
      content: '';
    }

    .ncm-sort-script-preview-group {
      margin: 0;
      padding: 0;
      list-style: none;
      cursor: pointer;
      outline: none;
    }

    .ncm-sort-script-preview-group.is-selected > .ncm-sort-script-preview-row {
      border-color: #347b73;
      background: #e6f3f0;
      box-shadow: 0 0 0 2px rgba(52, 123, 115, 0.2);
    }

    .ncm-sort-script-track-list {
      display: grid;
      gap: 3px;
      margin: 4px 0 0 18px;
      padding: 0;
      list-style: none;
    }

    .ncm-sort-script-track-row {
      display: flex;
      min-width: 0;
      align-items: center;
      gap: 6px;
      box-sizing: border-box;
      padding: 4px;
      border-left: 2px solid #dce9e7;
      color: #58666a;
      font-size: 11px;
    }

    .ncm-sort-script-track-row.is-added {
      border-left-color: #73a9a3;
      background: #f1f8f7;
      color: #2f7d75;
    }

    .ncm-sort-script-track-marker {
      width: 12px;
      flex: 0 0 12px;
      color: #93a0a3;
      font-weight: 700;
      text-align: center;
    }

    .ncm-sort-script-track-row.is-added .ncm-sort-script-track-marker {
      color: #2f7d75;
    }

    .ncm-sort-script-preview-row {
      display: flex;
      min-width: 0;
      align-items: center;
      gap: 6px;
      padding: 5px 4px;
      border-bottom: 1px solid #edf1f1;
      color: #344146;
      font-size: 12px;
    }

    .ncm-sort-script-preview-source-row {
      box-sizing: border-box;
      overflow: hidden;
      padding: 5px 4px;
      border-bottom: 1px solid #edf1f1;
    }

    .ncm-sort-script-preview-source-row.is-blank {
      min-height: 21.45px;
      height: 21.45px;
      padding: 0;
      border-bottom-color: transparent;
      background: transparent;
    }

    .ncm-sort-script-preview-source-row.is-comment {
      min-height: 21.45px;
      height: 21.45px;
      display: block;
      overflow: hidden;
      padding: 0 4px;
      color: #829093;
      font: 12px/21.45px ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .ncm-sort-script-preview-row.is-added {
      background: #f1f8f7;
    }

    .ncm-sort-script-preview-marker {
      width: 12px;
      flex: 0 0 12px;
      color: #93a0a3;
      font-weight: 700;
      text-align: center;
    }

    .ncm-sort-script-preview-details {
      display: grid;
      min-width: 0;
      gap: 1px;
      flex: 1 1 auto;
    }

    .ncm-sort-script-preview-details > span {
      overflow-wrap: anywhere;
    }

    .ncm-sort-script-preview-details small {
      overflow-wrap: anywhere;
      color: #7a8588;
      font-size: 10px;
    }

    .ncm-sort-script-preview-row code {
      flex: 0 0 auto;
      color: #829093;
      font-size: 10px;
    }

    .ncm-sort-script-removed-title {
      margin: 12px 0 5px;
      color: #a83e3e;
      font-size: 11px;
      font-weight: 700;
    }

    .ncm-sort-script-removed-list {
      display: grid;
      gap: 3px;
      margin: 0;
      padding: 0;
      list-style: none;
    }

    .ncm-sort-script-removed-list li {
      display: flex;
      justify-content: space-between;
      gap: 8px;
      padding: 4px;
      background: #fff7f7;
      color: #704747;
      font-size: 11px;
    }

    .ncm-sort-script-removed-list span {
      overflow-wrap: anywhere;
    }

    .ncm-sort-script-removed-list code {
      flex: 0 0 auto;
      color: #ad7777;
      font-size: 10px;
    }

    .ncm-sort-script-preview-state,
    .ncm-sort-script-preview-error {
      margin: 0 !important;
      color: #6c787d !important;
      font-size: 12px !important;
      line-height: 1.55 !important;
    }

    .ncm-sort-script-preview-error {
      color: #a83e3e !important;
    }

    .ncm-sort-script-textarea {
      --ncm-sort-script-viewport-height: min(58vh, 520px);
      display: block;
      width: 100%;
      min-height: var(--ncm-sort-script-viewport-height);
      max-height: var(--ncm-sort-script-viewport-height);
      box-sizing: border-box;
      resize: vertical;
      overflow-y: auto;
      padding: calc((var(--ncm-sort-script-viewport-height) - 21.45px) / 2) 14px;
      border: 1px solid #d5dddf;
      border-radius: 8px;
      outline: none;
      background: #fbfcfc;
      color: #263238;
      font: 13px/1.65 ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
      tab-size: 2;
    }

    .ncm-sort-script-textarea:focus {
      border-color: #5c9a93;
      box-shadow: 0 0 0 3px rgba(92, 154, 147, 0.16);
      background: #fff;
    }

    .ncm-sort-script-command-line {
      margin-top: 14px;
      padding: 13px 14px 14px;
      border: 1px solid #e4e9eb;
      border-radius: 10px;
      background: #f8fafb;
      text-align: left;
    }

    .ncm-sort-script-command-heading {
      display: flex;
      align-items: baseline;
      justify-content: space-between;
      gap: 12px;
      margin-bottom: 8px;
    }

    .ncm-sort-script-command-actions {
      display: inline-flex;
      align-items: center;
      gap: 7px;
    }

    .ncm-sort-script-command-heading .ncm-sort-script-panel-title {
      margin-bottom: 0;
      color: #263238;
      font-size: 12px;
      letter-spacing: 0.02em;
    }

    .ncm-sort-script-command-hint {
      color: #8a969a;
      font-size: 11px;
    }

    .ncm-sort-script-file-button {
      min-height: 26px;
      padding: 0 8px;
      border: 1px solid #d7e3e1;
      border-radius: 5px;
      background: transparent;
      color: #347b73;
      font-size: 11px;
      cursor: pointer;
    }

    .ncm-sort-script-file-button:hover {
      border-color: #8dbab5;
      background: #edf6f4;
      color: #205e58;
    }

    .ncm-sort-script-file-button:disabled {
      opacity: 0.55;
      cursor: wait;
    }

    .ncm-sort-script-command-input-row {
      display: flex;
      gap: 8px;
      align-items: center;
      padding: 4px 4px 4px 10px;
      border: 1px solid #d8e0e2;
      border-radius: 8px;
      background: #fff;
      transition: border-color 0.15s ease, box-shadow 0.15s ease;
    }

    .ncm-sort-script-command-input-row::before {
      color: #2f7d75;
      content: '\u203A';
      font: 700 20px/1 ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
    }

    .ncm-sort-script-command-input-row:focus-within {
      border-color: #73a9a3;
      box-shadow: 0 0 0 3px rgba(92, 154, 147, 0.13);
    }

    .ncm-sort-script-command-input {
      min-width: 0;
      flex: 1 1 auto;
      height: 34px;
      box-sizing: border-box;
      padding: 0 2px;
      border: 0;
      border-radius: 0;
      outline: none;
      background: #fff;
      color: #263238;
      font: 13px ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace;
    }

    .ncm-sort-script-command-input::placeholder {
      color: #a3adb0;
    }

    .ncm-sort-script-command-line .ncm-sort-script-tool-button {
      width: 34px;
      min-height: 34px;
      padding: 0 !important;
      border-color: #2f7d75;
      border-radius: 6px;
      background: #2f7d75;
      color: #fff;
      font-size: 19px;
      font-weight: 700;
      line-height: 1;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    .ncm-sort-script-command-line .ncm-sort-script-tool-button span {
      display: block;
      transform: translateY(2px);
    }

    .ncm-sort-script-command-line .ncm-sort-script-tool-button:hover {
      border-color: #256860;
      background: #256860;
      color: #fff;
    }

    .ncm-sort-script-tool-button {
      min-height: 32px;
      margin: 0 !important;
      padding: 0 11px !important;
      border: 1px solid #d5dddf;
      border-radius: 6px;
      background: #fff;
      color: #4c585d;
      font-size: 12px;
      cursor: pointer;
    }

    .ncm-sort-script-tool-button:hover {
      border-color: #73a9a3;
      background: #edf6f4;
      color: #205e58;
    }

    .ncm-sort-script-help {
      margin: 9px 0 0 !important;
      color: #6c787d !important;
      font-size: 12px !important;
      line-height: 1.5 !important;
    }

    .ncm-sort-script-warning {
      margin-top: 9px !important;
      padding: 9px 11px;
      border: 1px solid #efd0d0;
      border-radius: 7px;
      background: #fff7f7;
      color: #a83e3e !important;
      font-size: 13px !important;
      line-height: 1.55 !important;
    }

    .ncm-sort-script-summary {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 10px;
      margin: 12px 0 0;
    }

    .ncm-sort-script-summary > div {
      display: flex;
      min-height: 64px;
      flex-direction: column;
      justify-content: center;
      gap: 4px;
      box-sizing: border-box;
      padding: 10px 12px;
      border: 1px solid #e0e6e8;
      border-radius: 8px;
      background: #fbfcfc;
    }

    .ncm-sort-script-summary span {
      color: #6c787d;
      font-size: 12px;
    }

    .ncm-sort-script-summary strong {
      color: #2e393d;
      font-size: 18px;
    }

    .ncm-sort-fields {
      display: grid;
      grid-template-columns: repeat(3, minmax(0, 1fr));
      gap: 12px;
      text-align: left;
    }

    .ncm-sort-fields-two {
      grid-template-columns: repeat(2, minmax(0, 1fr));
    }

    .ncm-sort-field {
      display: flex;
      min-width: 0;
      flex-direction: column;
      gap: 6px;
    }

    .ncm-sort-label {
      color: #4c585d;
      font-size: 13px;
      font-weight: 600;
      line-height: 1.4;
    }

    .ncm-sort-input.swal2-input {
      width: 100% !important;
      height: 42px !important;
      box-sizing: border-box;
      margin: 0 !important;
      padding: 0 10px !important;
      border: 1px solid #d5dddf !important;
      border-radius: 8px !important;
      box-shadow: none !important;
      color: #263238 !important;
      font-size: 15px !important;
    }

    .ncm-sort-input.swal2-input:focus {
      border-color: #5c9a93 !important;
      box-shadow: 0 0 0 3px rgba(92, 154, 147, 0.16) !important;
      outline: none !important;
    }

    .ncm-sort-popup .swal2-validation-message {
      margin: 12px 0 0 !important;
      border-radius: 8px !important;
      background: #fff4f4 !important;
      color: #a83e3e !important;
      font-size: 13px !important;
    }

    .ncm-editor-toolbar {
      display: flex; flex-wrap: wrap; align-items: center; gap: 6px; margin: 8px 0;
    }
    .ncm-editor-toolbar button, .ncm-editor-toolbar select,
    .ncm-sort-script-command-actions button, #playlist-script-command-append {
      border: 1px solid #cbded9; border-radius: 6px; padding: 6px 10px;
      background: #f3f8f6; color: #285e57; cursor: pointer; font: inherit;
    }
    .ncm-editor-toolbar button:disabled, .ncm-sort-script-editor button:disabled { opacity: .45; cursor: default; }
    .ncm-editor-toolbar input, #ncm-change-filter {
      border: 1px solid #cbded9; padding: 7px; border-radius: 6px; min-width: 0;
    }
    #playlist-search { flex: 1; }
    #playlist-jump { width: 90px; }
    #playlist-move-target { width: 190px; }
    .ncm-editor-song-list { list-style: none; padding: 0; margin: 0; }
    .ncm-editor-index { min-width: 36px; text-align: right; }
    .ncm-sort-script-editor .ncm-sort-script-live-preview { min-height: 200px; max-height: 38vh; }
    .ncm-sort-script-preview-group:focus-visible { outline: 2px solid #347b73; outline-offset: -2px; }
    .ncm-change-rows { max-height: 45vh; overflow: auto; text-align: left; }
    .ncm-change-row { padding: 8px 0; border-bottom: 1px solid #e0e8e5; }
    .ncm-change-row small { color: #6c787d; }

    /* Shared controls for the editor, recovery and transfer workflows. */
    .ncm-sort-popup *, .ncm-sort-popup *::before, .ncm-sort-popup *::after { box-sizing: border-box; }
    .ncm-sort-popup .swal2-html-container { min-width: 0; text-align: left; }
    .ncm-sort-popup p, .ncm-change-row { overflow-wrap: anywhere; }
    .ncm-sort-popup button:focus-visible, .ncm-sort-popup select:focus-visible, .ncm-sort-popup input:focus-visible {
      outline: 2px solid #347b73; outline-offset: 2px;
    }
    .ncm-sort-popup button:disabled { opacity: .5; cursor: default; }
    .ncm-sort-script-warning:empty, #playlist-data-quality:empty, #manual-error:empty { display: none; }
    .ncm-sort-script-live-summary { display: block; line-height: 1.7; }
    .ncm-sort-script-manual-button { position: static; margin: 0 0 10px auto; display: flex; }
    .ncm-sort-script-command-heading, .ncm-sort-script-command-actions { flex-wrap: wrap; }
    .ncm-editor-toolbar > *, .ncm-sort-script-command-actions > * { max-width: 100%; }
    .ncm-editor-toolbar input, .ncm-editor-toolbar select { font: inherit; }
    .ncm-editor-sort-options { border-top: 1px solid #e0e8e5; padding-top: 10px; }
    .ncm-editor-sort-options small { flex-basis: 100%; color: #626f74; }
    .ncm-empty-state { padding: 18px 10px; color: #626f74; }
    .ncm-form-grid { display: grid; gap: 14px; grid-template-columns: repeat(2, minmax(0, 1fr)); }
    .ncm-form-grid label { display: grid; min-width: 0; gap: 6px; font-weight: 600; }
    .ncm-form-grid .ncm-full-width { grid-column: 1 / -1; }
    .ncm-form-grid input, .ncm-form-grid select, #playlist-duplicate-policy {
      width: 100%; min-width: 0; max-width: 100%; min-height: 38px; padding: 7px 9px;
      border: 1px solid #cbded9; border-radius: 6px; background: #fff; color: #344146; font: inherit;
    }
    .ncm-form-grid small, .ncm-form-note { font-weight: normal; color: #626f74; font-size: 12px; }
    .ncm-form-note { margin-top: 10px !important; }
    #ncm-change-filter { width: 100%; margin: 12px 0; font: inherit; }
    .ncm-change-row[data-kind="\u5220\u9664"] { border-left: 3px solid #bc4949; padding-left: 10px; }
    .ncm-change-row[data-kind="\u65B0\u589E"] { border-left: 3px solid #2f7d75; padding-left: 10px; }
    .ncm-change-row small { display: block; }
    .ncm-change-row { overflow-wrap: anywhere; }
    #manual-error { color: #a83e3e; }
    #playlist-move-target, #manual-source, #manual-target { flex: 1 1 150px; width: auto; }
    .ncm-sort-popup .swal2-deny { min-height: 40px; border-radius: 8px; background: #eef1f2; color: #465257; }

    @media (max-width: 520px) {
      .ncm-form-grid { grid-template-columns: minmax(0, 1fr); }
      #playlist-search { flex: 1 1 100%; }
      .ncm-sort-script-command-actions { display: grid; grid-template-columns: minmax(0, 1fr); width: 100%; }
      .ncm-sort-script-command-actions button { width: 100%; min-height: 38px; }
      .ncm-sort-script-manual-grid { grid-template-columns: minmax(0, 1fr); }
      .ncm-sort-script-manual-grid code { overflow-wrap: anywhere; }

      .ncm-sort-popup {
        width: calc(100vw - 24px) !important;
        padding: 22px 18px 18px !important;
      }

      .ncm-sort-manual-popup {
        width: calc(100vw - 24px) !important;
      }

      .ncm-sort-script-popup {
        width: calc(100vw - 24px) !important;
      }

      .ncm-sort-popup .swal2-title {
        margin-bottom: 16px !important;
        font-size: 19px !important;
      }

      .ncm-sort-priority-panel {
        padding-right: 10px;
        padding-left: 10px;
      }

      .ncm-sort-select-row {
        align-items: flex-start;
        flex-direction: column;
        gap: 6px;
      }

      .ncm-sort-select {
        width: 100%;
      }

      .ncm-sort-scroll-container {
        max-height: 58vh;
      }

      .ncm-sort-fields {
        grid-template-columns: 1fr;
        gap: 10px;
      }

      .ncm-sort-script-summary {
        grid-template-columns: repeat(2, minmax(0, 1fr));
      }

      .ncm-sort-script-columns {
        grid-template-columns: 1fr;
      }

      .ncm-sort-script-live-preview {
        min-height: 220px;
        max-height: 34vh;
      }

      .ncm-sort-popup .swal2-actions {
        flex-wrap: wrap;
      }

      .ncm-sort-popup .swal2-confirm,
      .ncm-sort-popup .swal2-deny,
    .ncm-sort-popup .swal2-cancel {
        flex: 1 1 120px;
      }
    }
  `);
  }

  // src/ui/progress.js
  async function runProgressTask(title, task) {
    const controller = new AbortController();
    let active2 = true;
    const modal = Swal.fire({
      title,
      html: '<p id="ncm-task-progress" role="status">\u6B63\u5728\u5904\u7406\u2026</p>',
      showConfirmButton: false,
      showCancelButton: true,
      cancelButtonText: "\u53D6\u6D88\u4EFB\u52A1",
      allowOutsideClick: false,
      allowEscapeKey: false,
      customClass: swalClasses,
      didOpen: (popup) => {
        if (!active2 || !popup.isConnected) return;
        const cancel = popup.querySelector(".swal2-cancel");
        cancel.addEventListener("click", (event) => {
          event.preventDefault();
          event.stopImmediatePropagation();
          controller.abort();
          cancel.disabled = true;
          cancel.textContent = "\u6B63\u5728\u53D6\u6D88\u2026";
          popup.querySelector("#ncm-task-progress").textContent = "\u6B63\u5728\u7B49\u5F85\u5DF2\u53D1\u51FA\u7684\u8BF7\u6C42\u7ED3\u675F\u5E76\u786E\u8BA4\u5B9E\u9645\u72B6\u6001\uFF0C\u8BF7\u7A0D\u5019\u3002";
        }, { capture: true });
      }
    });
    modal.then((result) => {
      if (active2 && !result.isConfirmed) controller.abort();
    });
    const onProgress = (progress) => {
      const node = document.getElementById("ncm-task-progress");
      if (node && !controller.signal.aborted) node.textContent = progress.total != null ? `${progress.completed}/${progress.total}` : `${{ add: "\u52A0\u5165\u6B4C\u66F2", delete: "\u79FB\u9664\u6B4C\u66F2", order: "\u8C03\u6574\u987A\u5E8F" }[progress.phase] || "\u5904\u7406"} ${progress.count ?? ""}`;
    };
    try {
      return await task({ signal: controller.signal, onProgress });
    } finally {
      active2 = false;
      if (document.getElementById("ncm-task-progress")) Swal.close();
    }
  }

  // src/services/locks.js
  var active = /* @__PURE__ */ new Set();
  function withPlaylistLocks(pids, task, lock = withPlaylistLock) {
    const ordered = [...new Set(pids.map(String))].sort();
    const acquire = (index) => index === ordered.length ? task() : lock(ordered[index], () => acquire(index + 1));
    return acquire(0);
  }
  async function withPlaylistLock(pid, task) {
    const name = `ncm-playlist-write:${String(pid)}`;
    const run = async () => {
      if (active.has(name)) throw new Error("\u8FD9\u4E2A\u6B4C\u5355\u5DF2\u6709\u4EFB\u52A1\u6B63\u5728\u6267\u884C\uFF0C\u8BF7\u7B49\u5F85\u5B8C\u6210");
      active.add(name);
      try {
        return await task();
      } finally {
        active.delete(name);
      }
    };
    if (globalThis.navigator?.locks) {
      return navigator.locks.request(name, { ifAvailable: true }, (lock) => {
        if (!lock) throw new Error("\u8FD9\u4E2A\u6B4C\u5355\u5DF2\u5728\u5176\u4ED6\u9875\u9762\u6267\u884C\u4EFB\u52A1\uFF0C\u8BF7\u7B49\u5F85\u5B8C\u6210");
        return run();
      });
    }
    throw new Error("\u5F53\u524D\u6D4F\u89C8\u5668\u4E0D\u652F\u6301\u8DE8\u9875\u9762\u4EFB\u52A1\u9501\uFF0C\u8BF7\u4F7F\u7528\u652F\u6301 Web Locks \u7684\u6D4F\u89C8\u5668");
  }

  // src/data/playlist-repository.js
  async function readPlaylistSnapshot(pid) {
    const response = await fetchPlaylistDetail(pid);
    if (response?.code !== 200 || !response.playlist) throw new Error("\u65E0\u6CD5\u8BFB\u53D6\u5F53\u524D\u6B4C\u5355\uFF0C\u8BF7\u68C0\u67E5\u767B\u5F55\u72B6\u6001\u548C\u7F51\u7EDC");
    const playlist = response.playlist;
    const ids = normalizeSongIds(getPlaylistTrackIds(playlist));
    const count2 = Number(playlist.trackCount);
    if (!Number.isSafeInteger(count2) || count2 !== ids.length) {
      throw new Error(`\u6B4C\u5355\u7D22\u5F15\u4E0D\u5B8C\u6574\uFF1A\u63A5\u53E3\u62A5\u544A ${playlist.trackCount} \u9996\uFF0C\u7D22\u5F15 ${ids.length} \u9996`);
    }
    return { ids, name: playlist.name || "", playlist };
  }
  var playlistRepository = {
    read: readPlaylistSnapshot,
    add: addSongsToPlaylist,
    delete: deleteSongsFromPlaylist,
    order: updatePlaylistOrder
  };

  // src/settings/storage.js
  function readStoredValue(key) {
    if (typeof globalThis.GM_getValue === "function") {
      return globalThis.GM_getValue(key, null);
    }
    if (typeof globalThis.GM?.getValue === "function") {
      return globalThis.GM.getValue(key, null);
    }
    if (globalThis.localStorage) {
      const raw = globalThis.localStorage.getItem(key);
      return raw ? JSON.parse(raw) : null;
    }
    return null;
  }
  function writeStoredValue(key, value) {
    if (typeof globalThis.GM_setValue === "function") {
      return Promise.resolve(globalThis.GM_setValue(key, value)).then(() => true);
    }
    if (typeof globalThis.GM?.setValue === "function") {
      return Promise.resolve(globalThis.GM.setValue(key, value)).then(() => true);
    }
    if (globalThis.localStorage) {
      globalThis.localStorage.setItem(key, JSON.stringify(value));
      return true;
    }
    return false;
  }

  // src/settings/operation-history.js
  var HISTORY_PREFIX = "ncm-playlist-sort:operation-history:";
  var latestKey = "ncm-playlist-sort:latest-history-playlist";
  var statuses = /* @__PURE__ */ new Set(["pending", "running", "failed", "conflict", "completed", "restoring", "restored", "abandoned"]);
  function validateIds(ids) {
    return Array.isArray(ids) && ids.every((id2) => typeof id2 === "string" && /^[1-9]\d*$/.test(id2)) && new Set(ids).size === ids.length;
  }
  function validateRecord(record) {
    if (!record || record.version !== 1 || typeof record.id !== "string" || typeof record.pid !== "string" || !statuses.has(record.status) || !validateIds(record.beforeIds) || !validateIds(record.targetIds) || !validateIds(record.lastVerifiedIds) || !Number.isFinite(record.createdAt) || !Number.isFinite(record.updatedAt)) {
      throw new Error("\u64CD\u4F5C\u5386\u53F2\u635F\u574F\uFF0C\u5DF2\u505C\u6B62\u5199\u56DE\u3002\u8BF7\u5148\u5BFC\u51FA\u5E76\u68C0\u67E5\u5907\u4EFD");
    }
    if (record.step != null && (!["add", "delete", "order"].includes(record.step) || !validateIds(record.stepBeforeIds) || !validateIds(record.stepExpectedIds))) {
      throw new Error("\u64CD\u4F5C\u6B65\u9AA4\u8BB0\u5F55\u635F\u574F\uFF0C\u5DF2\u505C\u6B62\u5199\u56DE");
    }
    if (record.transfer) {
      const transfer = record.transfer;
      if (typeof transfer.id !== "string" || typeof transfer.sourcePid !== "string" || typeof transfer.destinationPid !== "string" || transfer.sourcePid === transfer.destinationPid || ![transfer.sourcePid, transfer.destinationPid].includes(record.pid) || !["copy", "move"].includes(transfer.mode) || !["sourceBefore", "destinationBefore", "sourceTarget", "destinationTarget"].every((key) => validateIds(transfer[key]))) {
        throw new Error("\u8DE8\u6B4C\u5355\u8BB0\u5F55\u635F\u574F\uFF0C\u5DF2\u505C\u6B62\u5199\u56DE");
      }
    }
    return record;
  }
  async function listOperationHistory(pid) {
    const stored = await readStoredValue(HISTORY_PREFIX + String(pid));
    if (stored == null) return [];
    if (!Array.isArray(stored)) throw new Error("\u64CD\u4F5C\u5386\u53F2\u683C\u5F0F\u4E0D\u6B63\u786E\uFF0C\u5DF2\u505C\u6B62\u5199\u56DE");
    const records = stored.map(validateRecord);
    if (records.some((record) => record.pid !== String(pid)) || new Set(records.map((record) => record.id)).size !== records.length) {
      throw new Error("\u64CD\u4F5C\u5386\u53F2\u5305\u542B\u9519\u8BEF\u6B4C\u5355\u6216\u91CD\u590D\u8BB0\u5F55");
    }
    return records;
  }
  async function persistOperationRecord(record) {
    validateRecord(record);
    const history = await listOperationHistory(record.pid);
    const next = [...history.filter((item) => item.id !== record.id), structuredClone(record)];
    const terminal = next.filter((item) => !item.transferPending && ["completed", "restored", "abandoned"].includes(item.status));
    const keep = new Set(terminal.slice(-50).map((item) => item.id));
    const retained = next.filter((item) => item.transferPending || !["completed", "restored", "abandoned"].includes(item.status) || keep.has(item.id));
    const key = HISTORY_PREFIX + record.pid;
    if (!await writeStoredValue(key, retained)) throw new Error("\u65E0\u6CD5\u4FDD\u5B58\u64CD\u4F5C\u5907\u4EFD\uFF0C\u5DF2\u505C\u6B62\u5199\u56DE");
    const verified = await readStoredValue(key);
    if (JSON.stringify(verified) !== JSON.stringify(retained)) {
      throw new Error("\u5907\u4EFD\u5199\u5165\u6821\u9A8C\u5931\u8D25\uFF0C\u5DF2\u505C\u6B62\u5199\u56DE");
    }
    await writeStoredValue(latestKey, record.pid);
    return structuredClone(record);
  }
  async function getLatestHistoryPlaylist() {
    return readStoredValue(latestKey);
  }
  async function exportOperationHistory(pid) {
    return JSON.stringify({
      format: "ncm-playlist-history",
      version: 1,
      pid: String(pid),
      records: await listOperationHistory(pid)
    }, null, 2);
  }
  async function exportRawOperationHistory(pid) {
    return JSON.stringify({
      format: "ncm-playlist-history-raw",
      version: 1,
      pid: String(pid),
      data: await readStoredValue(HISTORY_PREFIX + String(pid))
    }, null, 2);
  }

  // src/services/playlist-writer.js
  var playlistWriter = createPlaylistExecutor({
    repository: playlistRepository,
    history: { list: listOperationHistory, save: persistOperationRecord },
    withLock: withPlaylistLock
  });
  async function commitPlaylistChange({ pid, originalSongIds, targetIds, playlistName, operation = "sort", signal, onProgress }) {
    const result = await playlistWriter.execute({
      pid,
      beforeIds: originalSongIds,
      targetIds,
      playlistName,
      operation,
      signal,
      onProgress
    });
    return { code: 200, ...result };
  }

  // src/utils/text.js
  function escapeHtml(value) {
    return String(value ?? "").replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;").replaceAll("'", "&#39;");
  }
  function downloadText(filename, text, type = "text/plain;charset=utf-8") {
    const url = URL.createObjectURL(new Blob([text], { type }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename.replace(/[\\/:*?"<>|]/g, "_");
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1e3);
  }

  // src/ui/change-preview.js
  function describeChanges(beforeIds, targetIds) {
    const before = new Map(beforeIds.map((id2, index) => [String(id2), index + 1]));
    const after = new Map(targetIds.map((id2, index) => [String(id2), index + 1]));
    return [.../* @__PURE__ */ new Set([...before.keys(), ...after.keys()])].flatMap((id2) => {
      const from = before.get(id2) ?? null, to = after.get(id2) ?? null;
      if (from === to) return [];
      return [{ id: id2, from, to, kind: from === null ? "\u65B0\u589E" : to === null ? "\u5220\u9664" : "\u79FB\u52A8" }];
    });
  }
  function showChangePreview({
    beforeIds,
    targetIds,
    items = [],
    playlistName = "",
    title = "\u786E\u8BA4\u6B4C\u5355\u53D8\u66F4",
    warning = "",
    cancelButtonText = "\u53D6\u6D88",
    confirmButtonText = "\u786E\u8BA4\u5199\u56DE"
  }) {
    const changes = describeChanges(beforeIds, targetIds);
    const names = new Map(items.map((item) => [String(item.id), item]));
    let page = 0;
    let filter = "";
    return Swal.fire({
      title,
      html: `<p>${escapeHtml(playlistName)} \xB7 ${beforeIds.length} \u2192 ${targetIds.length} \u9996</p>
    ${warning ? `<p class="ncm-sort-script-warning">${escapeHtml(warning)}</p>` : ""}
    <p>\u65B0\u589E ${changes.filter((row) => row.kind === "\u65B0\u589E").length} \xB7 \u5220\u9664 ${changes.filter((row) => row.kind === "\u5220\u9664").length} \xB7 \u4F4D\u7F6E\u53D8\u5316 ${changes.filter((row) => row.kind === "\u79FB\u52A8").length}</p>
    <input id="ncm-change-filter" type="search" placeholder="\u7B5B\u9009\u6B4C\u540D\u3001ID \u6216\u65B0\u589E/\u5220\u9664/\u79FB\u52A8" aria-label="\u7B5B\u9009\u53D8\u66F4">
    <div id="ncm-change-rows" class="ncm-change-rows"></div>
    <div class="ncm-editor-toolbar"><button id="ncm-change-prev" type="button">\u4E0A\u4E00\u9875</button><span id="ncm-change-page"></span><button id="ncm-change-next" type="button">\u4E0B\u4E00\u9875</button></div>`,
      showConfirmButton: true,
      showCancelButton: true,
      confirmButtonText,
      cancelButtonText,
      focusConfirm: false,
      customClass: { ...swalClasses, popup: "ncm-sort-popup ncm-sort-script-popup" },
      didOpen: () => {
        const get = (id2) => document.getElementById(id2);
        const render = () => {
          const selected = changes.filter((row) => {
            const item = names.get(row.id);
            return !filter || [row.id, row.kind, item?.title, item?.artist, item?.album].some((value) => String(value || "").toLocaleLowerCase().includes(filter));
          });
          page = Math.min(page, Math.max(0, Math.ceil(selected.length / 100) - 1));
          get("ncm-change-rows").innerHTML = selected.slice(page * 100, (page + 1) * 100).map((row) => {
            const item = names.get(row.id);
            return `<div class="ncm-change-row" data-kind="${row.kind}"><strong>${row.kind}</strong> ${row.from ?? "\u2014"} \u2192 ${row.to ?? "\u2014"} \xB7 ${escapeHtml(item?.title || `\u6B4C\u66F2 ${row.id}`)} <small>${escapeHtml(item?.artist || "")} \xB7 ID ${row.id}</small></div>`;
          }).join("") || `<p class="ncm-empty-state">${changes.length ? "\u6CA1\u6709\u5339\u914D\u7684\u53D8\u66F4\uFF0C\u8BF7\u66F4\u6362\u5173\u952E\u8BCD\u3002" : "\u6B4C\u66F2\u548C\u987A\u5E8F\u5747\u65E0\u53D8\u5316\u3002"}</p>`;
          get("ncm-change-page").textContent = `${page + 1}/${Math.max(1, Math.ceil(selected.length / 100))} \u9875`;
          get("ncm-change-prev").disabled = page === 0;
          get("ncm-change-next").disabled = (page + 1) * 100 >= selected.length;
        };
        get("ncm-change-filter").addEventListener("input", (event) => {
          filter = event.target.value.toLocaleLowerCase().trim();
          page = 0;
          render();
        });
        get("ncm-change-prev").addEventListener("click", () => {
          page--;
          render();
          get("ncm-change-rows").scrollTop = 0;
        });
        get("ncm-change-next").addEventListener("click", () => {
          page++;
          render();
          get("ncm-change-rows").scrollTop = 0;
        });
        render();
      }
    });
  }

  // src/operations/commit-change.js
  async function reviewAndCommitChange(options) {
    if (sameOrder(options.originalSongIds.map(String), options.targetIds.map(String))) {
      await Swal.fire({ icon: "info", title: "\u6B4C\u5355\u6CA1\u6709\u53D8\u5316", text: "\u4FDD\u7559\u539F\u6709\u5907\u4EFD\uFF0C\u672A\u5199\u56DE\u6B4C\u5355\u3002", customClass: swalClasses });
      return { cancelled: true, changed: false };
    }
    const preview = await showChangePreview({
      beforeIds: options.originalSongIds,
      targetIds: options.targetIds,
      items: options.items,
      playlistName: options.playlistName,
      warning: options.warning
    });
    if (!preview.isConfirmed) return { cancelled: true };
    return runProgressTask("\u6B63\u5728\u5199\u56DE\u5E76\u6838\u9A8C\u6B4C\u5355", (task) => commitPlaylistChange({ ...options, ...task }));
  }

  // src/operations/common.js
  var loadPlaylist = (pid) => runProgressTask("\u8BFB\u53D6\u6B4C\u5355\u6B4C\u66F2", (options) => getAllSongs(pid, options));
  async function saveSettings(save, value) {
    if (!await save(value)) throw new Error("\u8BBE\u7F6E\u4FDD\u5B58\u5931\u8D25\uFF0C\u8BF7\u68C0\u67E5\u6D4F\u89C8\u5668\u5B58\u50A8\u540E\u91CD\u8BD5");
  }
  function metricWarning(summary, label, position = "last") {
    return summary?.missing ? `${summary.missing} \u9996\u6B4C\u66F2\u7F3A\u5C11${label}\uFF0C\u5C06\u6392\u5728${position === "first" ? "\u6700\u524D" : "\u6700\u540E"}${summary.failed ? `\uFF08\u5176\u4E2D ${summary.failed} \u9996\u83B7\u53D6\u5931\u8D25\uFF09` : ""}\u3002` : "";
  }
  async function applyOrder(pid, snapshot, targetIds, { operation = "sort", title = "\u6392\u5E8F\u5B8C\u6210", warning = "" } = {}) {
    const result = await reviewAndCommitChange({
      pid,
      originalSongIds: snapshot.originalSongIds,
      targetIds,
      playlistName: snapshot.playlist.name,
      items: snapshot.items,
      operation,
      warning
    });
    if (result.cancelled) return result;
    await Swal.fire({ icon: "success", title, text: `${snapshot.playlist.name}
\u5DF2\u6838\u9A8C ${result.ids.length} \u9996\u6B4C\u66F2\u53CA\u987A\u5E8F\u3002
\u53EF\u4ECE\u201C\u64CD\u4F5C\u5386\u53F2\u4E0E\u6062\u590D\u201D\u67E5\u770B\u5907\u4EFD\u3002\u5237\u65B0\u9875\u9762\u67E5\u770B\u7ED3\u679C\u3002`, customClass: swalClasses });
    return result;
  }

  // src/sort/title.js
  var collator = new Intl.Collator("en", {
    numeric: false,
    sensitivity: "base",
    usage: "sort"
  });
  var strokeCollator = new Intl.Collator("zh-u-co-stroke", {
    numeric: false,
    sensitivity: "base",
    usage: "sort"
  });
  var pinyinCollator = new Intl.Collator("en", {
    numeric: false,
    sensitivity: "base",
    usage: "sort"
  });
  var TITLE_CATEGORIES = Object.freeze([
    { id: "latin", label: "\u62C9\u4E01\u5B57\u6BCD" },
    { id: "han", label: "\u6C49\u5B57" },
    { id: "kana", label: "\u65E5\u6587\u5047\u540D" },
    { id: "hangul", label: "\u97E9\u6587" },
    { id: "cyrillic", label: "\u897F\u91CC\u5C14\u5B57\u6BCD" },
    { id: "greek", label: "\u5E0C\u814A\u5B57\u6BCD" },
    { id: "arabic", label: "\u963F\u62C9\u4F2F\u5B57\u6BCD" },
    { id: "number", label: "\u6570\u5B57" },
    { id: "other", label: "\u5176\u4ED6" }
  ]);
  var TITLE_CHINESE_SORTS = Object.freeze([
    { id: "pinyin", label: "\u62FC\u97F3\u987A\u5E8F" },
    { id: "stroke", label: "\u7B14\u753B\u987A\u5E8F" },
    { id: "unicode", label: "Unicode \u987A\u5E8F" }
  ]);
  var TITLE_CHINESE_SORT_IDS = new Set(TITLE_CHINESE_SORTS.map((sort) => sort.id));
  var TITLE_CATEGORY_IDS = new Set(TITLE_CATEGORIES.map((category) => category.id));
  var DEFAULT_TITLE_SORT_CONFIG = Object.freeze({
    directStringCompare: false,
    categoryOrder: Object.freeze([
      "latin",
      "han",
      "kana",
      "hangul",
      "cyrillic",
      "greek",
      "arabic",
      "number",
      "other"
    ]),
    chineseSort: "pinyin"
  });
  var CATEGORY_ID_ALIASES = Object.freeze({
    english: "latin",
    chinese: "han"
  });
  function normalizeTitleSortConfig(config = DEFAULT_TITLE_SORT_CONFIG) {
    const source = config && typeof config === "object" ? config : DEFAULT_TITLE_SORT_CONFIG;
    const requestedOrder = Array.isArray(source.categoryOrder) ? source.categoryOrder : [];
    const categoryOrder = [];
    for (const requestedCategoryId of requestedOrder) {
      const categoryId = CATEGORY_ID_ALIASES[requestedCategoryId] || requestedCategoryId;
      if (TITLE_CATEGORY_IDS.has(categoryId) && !categoryOrder.includes(categoryId)) {
        categoryOrder.push(categoryId);
      }
    }
    for (const category of TITLE_CATEGORIES) {
      if (!categoryOrder.includes(category.id)) {
        categoryOrder.push(category.id);
      }
    }
    return {
      directStringCompare: Boolean(source.directStringCompare),
      categoryOrder,
      chineseSort: TITLE_CHINESE_SORT_IDS.has(source.chineseSort) ? source.chineseSort : DEFAULT_TITLE_SORT_CONFIG.chineseSort
    };
  }
  function classifyCharacter(character) {
    if (/\p{Script=Latin}/u.test(character)) return "latin";
    if (/\p{Decimal_Number}/u.test(character)) return "number";
    if (/\p{Script=Han}/u.test(character)) return "han";
    if (/\p{Script_Extensions=Hiragana}|\p{Script_Extensions=Katakana}/u.test(character)) {
      return "kana";
    }
    if (/\p{Script=Hangul}/u.test(character)) return "hangul";
    if (/\p{Script=Cyrillic}/u.test(character)) return "cyrillic";
    if (/\p{Script=Greek}/u.test(character)) return "greek";
    if (/\p{Script=Arabic}/u.test(character)) return "arabic";
    return "other";
  }
  function detectTextCategoryIds(texts = []) {
    const detected = /* @__PURE__ */ new Set();
    for (const text of texts) {
      for (const character of Array.from(text || "")) {
        detected.add(classifyCharacter(character));
      }
    }
    if (!detected.size) detected.add("other");
    return TITLE_CATEGORIES.filter((category) => detected.has(category.id)).map((category) => category.id);
  }
  function compareUnicodeCharacters(a, b) {
    return (a.codePointAt(0) || 0) - (b.codePointAt(0) || 0);
  }
  function compareUnicodeStrings(a, b) {
    const charsA = Array.from(a);
    const charsB = Array.from(b);
    const length = Math.min(charsA.length, charsB.length);
    for (let index = 0; index < length; index++) {
      const result = compareUnicodeCharacters(charsA[index], charsB[index]);
      if (result) return result;
    }
    return charsA.length - charsB.length;
  }
  var pinyinCache = /* @__PURE__ */ new Map();
  function getPinyinKey(character) {
    if (pinyinCache.has(character)) return pinyinCache.get(character);
    const pinyin = globalThis.pinyinPro?.pinyin;
    if (typeof pinyin !== "function") {
      throw new Error("\u62FC\u97F3\u6392\u5E8F\u5E93\u52A0\u8F7D\u5931\u8D25\uFF0C\u8BF7\u5237\u65B0\u9875\u9762\u540E\u91CD\u8BD5");
    }
    const result = pinyin(character, {
      toneType: "none",
      type: "array",
      v: true
    });
    const key = Array.isArray(result) && result[0] ? result[0] : character;
    pinyinCache.set(character, key);
    return key;
  }
  function compareCharacters(a, b, category, chineseSort) {
    if (category === "han") {
      if (chineseSort === "unicode") {
        return compareUnicodeCharacters(a, b);
      }
      if (chineseSort === "pinyin") {
        return pinyinCollator.compare(getPinyinKey(a), getPinyinKey(b));
      }
      return strokeCollator.compare(a, b);
    }
    const result = collator.compare(a, b);
    if (result) return result;
    return 0;
  }
  function compareTitles(titleA, titleB, config, categoryRanks) {
    if (config.directStringCompare) {
      const result = collator.compare(titleA, titleB);
      return result || compareUnicodeStrings(titleA, titleB);
    }
    const charsA = Array.from(titleA);
    const charsB = Array.from(titleB);
    const length = Math.min(charsA.length, charsB.length);
    for (let index = 0; index < length; index++) {
      const charA = charsA[index];
      const charB = charsB[index];
      const categoryA = classifyCharacter(charA);
      const categoryB = classifyCharacter(charB);
      const rankA = categoryRanks[categoryA];
      const rankB = categoryRanks[categoryB];
      if (rankA !== rankB) return rankA - rankB;
      const characterResult = compareCharacters(charA, charB, categoryA, config.chineseSort);
      if (characterResult) return characterResult;
    }
    const lengthResult = charsA.length - charsB.length;
    if (lengthResult) return lengthResult;
    return compareUnicodeStrings(titleA, titleB);
  }
  function createTextComparator(config = DEFAULT_TITLE_SORT_CONFIG) {
    const normalizedConfig = normalizeTitleSortConfig(config);
    const categoryRanks = Object.fromEntries(
      normalizedConfig.categoryOrder.map((categoryId, index) => [categoryId, index])
    );
    return (textA = "", textB = "") => compareTitles(textA, textB, normalizedConfig, categoryRanks);
  }
  function createTitleComparator(config = DEFAULT_TITLE_SORT_CONFIG) {
    const compareText = createTextComparator(config);
    return (a, b) => {
      const titleA = a.title || "";
      const titleB = b.title || "";
      const titleResult = compareText(titleA, titleB);
      if (titleResult) return titleResult;
      const artistResult = collator.compare(a.artist || "", b.artist || "");
      if (artistResult) return artistResult;
      const albumResult = collator.compare(a.album || "", b.album || "");
      if (albumResult) return albumResult;
      return compareOriginalOrder(a, b);
    };
  }
  var cmpByTitle = createTitleComparator();

  // src/settings/title-sort.js
  var TITLE_SORT_SETTINGS_KEY = "ncm-playlist-sort:title-sort-config";
  async function loadTitleSortConfig() {
    try {
      const stored = await Promise.resolve(readStoredValue(TITLE_SORT_SETTINGS_KEY));
      return normalizeTitleSortConfig(stored);
    } catch (error) {
      console.warn("[NCM-SORT] \u8BFB\u53D6\u6807\u9898\u6392\u5E8F\u8BBE\u7F6E\u5931\u8D25\uFF0C\u4F7F\u7528\u9ED8\u8BA4\u8BBE\u7F6E", error);
      return normalizeTitleSortConfig(DEFAULT_TITLE_SORT_CONFIG);
    }
  }
  async function saveTitleSortConfig(config) {
    const normalized = normalizeTitleSortConfig(config);
    try {
      return await Promise.resolve(writeStoredValue(TITLE_SORT_SETTINGS_KEY, normalized));
    } catch (error) {
      console.warn("[NCM-SORT] \u4FDD\u5B58\u6807\u9898\u6392\u5E8F\u8BBE\u7F6E\u5931\u8D25", error);
      return false;
    }
  }

  // src/ui/sortable-list.js
  function createDragHandle() {
    return `
    <span
      class="ncm-sort-drag-handle"
      role="button"
      tabindex="0"
      title="\u62D6\u52A8\u8C03\u6574\u987A\u5E8F"
      aria-label="\u62D6\u52A8\u8C03\u6574\u987A\u5E8F"
    >\u22EE\u22EE</span>
  `;
  }
  function refreshPriorityIndexes(list) {
    [...list.querySelectorAll(".ncm-sort-priority-item")].forEach((item, index) => {
      item.querySelector(".ncm-sort-priority-index").textContent = index + 1 + Number(list.dataset.indexOffset || 0);
    });
  }
  function movePriorityItem(list, item, direction) {
    const sibling = direction === "up" ? item.previousElementSibling : item.nextElementSibling;
    if (!sibling) return;
    if (direction === "up") {
      list.insertBefore(item, sibling);
    } else {
      list.insertBefore(sibling, item);
    }
    refreshPriorityIndexes(list);
    item.querySelector(".ncm-sort-drag-handle").focus();
  }
  function bindSortableList(list, onChange = () => {
  }) {
    const dragThreshold = 5;
    let pendingDrag = null;
    let draggedItem = null;
    let dropPlaceholder = null;
    let dragFrame = 0;
    let latestDragPosition = null;
    let originalNextSibling = null;
    const cancelDragFrame = () => {
      if (!dragFrame) return;
      cancelAnimationFrame(dragFrame);
      dragFrame = 0;
    };
    const scheduleDragFrame = () => {
      if (!dragFrame) {
        dragFrame = requestAnimationFrame(updateDropPlaceholder);
      }
    };
    const updateDropPlaceholder = () => {
      dragFrame = 0;
      if (!draggedItem || !dropPlaceholder || !latestDragPosition) return;
      const { clientX, clientY } = latestDragPosition;
      const scrollContainer = list.closest(".ncm-sort-scroll-container");
      let didScroll = false;
      if (scrollContainer) {
        const rect = scrollContainer.getBoundingClientRect();
        const edgeSize = 44;
        const previousScrollTop = scrollContainer.scrollTop;
        if (clientY < rect.top + edgeSize) {
          scrollContainer.scrollTop -= 14;
        } else if (clientY > rect.bottom - edgeSize) {
          scrollContainer.scrollTop += 14;
        }
        didScroll = scrollContainer.scrollTop !== previousScrollTop;
      }
      const target = document.elementFromPoint(clientX, clientY)?.closest(".ncm-sort-priority-item");
      if (target?.parentElement === list) {
        const rect = target.getBoundingClientRect();
        const insertBefore = clientY < rect.top + rect.height / 2;
        if (insertBefore) {
          if (dropPlaceholder.nextElementSibling !== target) {
            list.insertBefore(dropPlaceholder, target);
          }
        } else if (target.nextElementSibling !== dropPlaceholder) {
          list.insertBefore(dropPlaceholder, target.nextSibling);
        }
      } else {
        const listRect = list.getBoundingClientRect();
        if (clientY <= listRect.top) {
          list.prepend(dropPlaceholder);
        } else if (clientY >= listRect.bottom) {
          list.append(dropPlaceholder);
        }
      }
      if (didScroll) {
        scheduleDragFrame();
      }
    };
    const startDrag = (item) => {
      draggedItem = item;
      originalNextSibling = item.nextElementSibling;
      dropPlaceholder = document.createElement("li");
      dropPlaceholder.className = "ncm-sort-drag-placeholder";
      dropPlaceholder.setAttribute("aria-hidden", "true");
      dropPlaceholder.style.height = `${item.getBoundingClientRect().height}px`;
      list.insertBefore(dropPlaceholder, item);
      item.classList.add("is-dragging", "is-drag-source-hidden");
      document.body.classList.add("ncm-sort-is-pointer-dragging");
    };
    const removePointerListeners = () => {
      window.removeEventListener("pointermove", handlePointerMove, true);
      window.removeEventListener("pointerup", handlePointerUp, true);
      window.removeEventListener("pointercancel", handlePointerCancel, true);
      window.removeEventListener("blur", handlePointerCancel);
      window.removeEventListener("keydown", handleDragKeydown, true);
    };
    const finishDrag = (commit) => {
      if (commit && dragFrame) {
        cancelDragFrame();
        updateDropPlaceholder();
      }
      cancelDragFrame();
      latestDragPosition = null;
      if (draggedItem && dropPlaceholder?.parentElement === list) {
        if (commit) {
          list.insertBefore(draggedItem, dropPlaceholder);
        } else if (originalNextSibling?.parentElement === list) {
          list.insertBefore(draggedItem, originalNextSibling);
        } else {
          list.append(draggedItem);
        }
        dropPlaceholder.remove();
        draggedItem.classList.remove("is-dragging", "is-drag-source-hidden");
        refreshPriorityIndexes(list);
      }
      document.body.classList.remove("ncm-sort-is-pointer-dragging");
      pendingDrag = null;
      draggedItem = null;
      dropPlaceholder = null;
      originalNextSibling = null;
      removePointerListeners();
      if (commit) onChange();
    };
    function handlePointerMove(event) {
      if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return;
      if (!draggedItem) {
        const distance = Math.hypot(
          event.clientX - pendingDrag.startX,
          event.clientY - pendingDrag.startY
        );
        if (distance < dragThreshold) return;
        startDrag(pendingDrag.item);
      }
      event.preventDefault();
      latestDragPosition = {
        clientX: event.clientX,
        clientY: event.clientY
      };
      scheduleDragFrame();
    }
    function handlePointerUp(event) {
      if (!pendingDrag || event.pointerId !== pendingDrag.pointerId) return;
      finishDrag(Boolean(draggedItem));
    }
    function handlePointerCancel(event) {
      if (event?.pointerId != null && pendingDrag && event.pointerId !== pendingDrag.pointerId) return;
      finishDrag(false);
    }
    function handleDragKeydown(event) {
      if (event.key !== "Escape") return;
      event.preventDefault();
      event.stopImmediatePropagation();
      finishDrag(false);
    }
    const onPointerDown = (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      if (list.closest("fieldset")?.disabled) return;
      const item = event.target.closest(".ncm-sort-priority-item");
      if (!item || item.parentElement !== list) return;
      if (event.pointerType !== "mouse" && !event.target.closest(".ncm-sort-drag-handle")) return;
      event.preventDefault();
      event.target.closest(".ncm-sort-drag-handle")?.focus({ preventScroll: true });
      pendingDrag = {
        item,
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY
      };
      window.addEventListener("pointermove", handlePointerMove, { capture: true, passive: false });
      window.addEventListener("pointerup", handlePointerUp, true);
      window.addEventListener("pointercancel", handlePointerCancel, true);
      window.addEventListener("blur", handlePointerCancel);
      window.addEventListener("keydown", handleDragKeydown, true);
    };
    const onKeydown = (event) => {
      const handle = event.target.closest(".ncm-sort-drag-handle");
      if (!handle) return;
      if (list.closest("fieldset")?.disabled) return;
      const item = handle.closest(".ncm-sort-priority-item");
      if (event.key === "ArrowUp") {
        event.preventDefault();
        movePriorityItem(list, item, "up");
        onChange();
      } else if (event.key === "ArrowDown") {
        event.preventDefault();
        movePriorityItem(list, item, "down");
        onChange();
      }
    };
    list.addEventListener("pointerdown", onPointerDown);
    list.addEventListener("keydown", onKeydown);
    return () => {
      finishDrag(false);
      list.removeEventListener("pointerdown", onPointerDown);
      list.removeEventListener("keydown", onKeydown);
    };
  }

  // src/sort/date.js
  var collator2 = new Intl.Collator("en", {
    numeric: false,
    sensitivity: "base",
    usage: "sort"
  });
  var DEFAULT_DATE_SORT_CONFIG = Object.freeze({
    missingDatePosition: "last",
    sortAlbumsByName: false,
    sortAlbumTracks: false
  });
  function normalizeDateSortConfig(config = DEFAULT_DATE_SORT_CONFIG) {
    const source = config && typeof config === "object" ? config : DEFAULT_DATE_SORT_CONFIG;
    const sortAlbumsByName = Boolean(source.sortAlbumsByName);
    return {
      missingDatePosition: source.missingDatePosition === "first" ? "first" : "last",
      sortAlbumsByName,
      sortAlbumTracks: sortAlbumsByName && Boolean(source.sortAlbumTracks)
    };
  }
  function compareAlbumTrackOrder(a, b) {
    const discA = a.albumDiscNo || 0;
    const discB = b.albumDiscNo || 0;
    if (discA !== discB) {
      if (!discA) return 1;
      if (!discB) return -1;
      return discA - discB;
    }
    const trackA = a.albumTrackNo || 0;
    const trackB = b.albumTrackNo || 0;
    if (trackA !== trackB) {
      if (!trackA) return 1;
      if (!trackB) return -1;
      return trackA - trackB;
    }
    return 0;
  }
  function albumKey(item) {
    return item.albumId ? `id:${String(item.albumId)}` : `name:${item.album || ""}`;
  }
  function releaseTime(item) {
    const value = Number(item.publishTime);
    return Number.isFinite(value) && value !== 0 ? value : null;
  }
  function cmpByDate(descending, config = DEFAULT_DATE_SORT_CONFIG, textSortConfig) {
    const normalizedConfig = normalizeDateSortConfig(config);
    const compareTitle = createTitleComparator(textSortConfig);
    const compareAlbum = textSortConfig ? createTextComparator(textSortConfig) : collator2.compare;
    return (a, b) => {
      const timeA = releaseTime(a);
      const timeB = releaseTime(b);
      if (timeA === null !== (timeB === null)) {
        const missingOrder = normalizedConfig.missingDatePosition === "first" ? -1 : 1;
        return timeA === null ? missingOrder : -missingOrder;
      }
      if (timeA !== timeB) {
        return descending ? timeB - timeA : timeA - timeB;
      }
      if (normalizedConfig.sortAlbumsByName) {
        const albumResult = compareAlbum(a.album || "", b.album || "");
        if (albumResult) return albumResult;
        if (normalizedConfig.sortAlbumTracks) {
          const keyA = albumKey(a);
          const keyB = albumKey(b);
          if (keyA !== keyB) return keyA < keyB ? -1 : 1;
          const trackResult = compareAlbumTrackOrder(a, b);
          if (trackResult) return trackResult;
        }
      }
      return compareTitle(a, b);
    };
  }

  // src/sort/artist.js
  var DEFAULT_ARTIST_SORT_CONFIG = Object.freeze({
    sortArtistsByName: true,
    sortSameArtistByDate: false
  });
  function normalizeArtistSortConfig(config = DEFAULT_ARTIST_SORT_CONFIG) {
    const source = config && typeof config === "object" ? config : DEFAULT_ARTIST_SORT_CONFIG;
    const sortArtistsByName = source.sortArtistsByName !== false;
    return {
      sortArtistsByName,
      sortSameArtistByDate: Boolean(source.sortSameArtistByDate)
    };
  }
  function sortSongsByArtist(items, config, textSortConfig, dateSortConfig) {
    const normalizedConfig = normalizeArtistSortConfig(config);
    const compareArtist = createTextComparator(textSortConfig);
    const compareDate = cmpByDate(
      dateSortConfig?.descending !== false,
      dateSortConfig,
      textSortConfig
    );
    const groups = [];
    const groupsByArtist = /* @__PURE__ */ new Map();
    items.forEach((item, index) => {
      const originalIndex = getOriginalIndex(item, index);
      const artist = item.artist || "";
      const identity = item.artists?.length ? JSON.stringify(item.artists.map((person) => person.id && person.id !== "0" ? `id:${person.id}` : `name:${person.name}`).sort()) : artist;
      let group = groupsByArtist.get(identity);
      if (!group) {
        group = { artist, index: originalIndex, items: [] };
        groupsByArtist.set(identity, group);
        groups.push(group);
      }
      group.items.push({ item, index: originalIndex });
    });
    const orderedGroups = normalizedConfig.sortArtistsByName ? stableSort(groups, (a, b) => compareArtist(a.artist, b.artist), (group) => group.index) : groups;
    return orderedGroups.flatMap((group) => {
      if (normalizedConfig.sortSameArtistByDate) {
        group.items = stableSort(
          group.items,
          (a, b) => compareDate(a.item, b.item),
          (item) => item.index
        );
      }
      return group.items.map(({ item }) => item);
    });
  }

  // src/settings/artist-sort.js
  var ARTIST_SORT_SETTINGS_KEY = "ncm-playlist-sort:artist-sort-config";
  var DEFAULT_ARTIST_SORT_SETTINGS = Object.freeze({
    ...DEFAULT_ARTIST_SORT_CONFIG
  });
  function normalizeArtistSortSettings(settings = DEFAULT_ARTIST_SORT_SETTINGS) {
    const source = settings && typeof settings === "object" ? settings : DEFAULT_ARTIST_SORT_SETTINGS;
    const artistConfig = normalizeArtistSortConfig(source);
    return artistConfig;
  }
  async function loadArtistSortSettings() {
    try {
      const stored = await Promise.resolve(readStoredValue(ARTIST_SORT_SETTINGS_KEY));
      return normalizeArtistSortSettings(stored);
    } catch (error) {
      console.warn("[NCM-SORT] \u8BFB\u53D6\u6B4C\u624B\u6392\u5E8F\u8BBE\u7F6E\u5931\u8D25\uFF0C\u4F7F\u7528\u9ED8\u8BA4\u8BBE\u7F6E", error);
      return normalizeArtistSortSettings(DEFAULT_ARTIST_SORT_SETTINGS);
    }
  }
  async function saveArtistSortSettings(settings) {
    const normalized = normalizeArtistSortSettings(settings);
    try {
      return await Promise.resolve(writeStoredValue(ARTIST_SORT_SETTINGS_KEY, normalized));
    } catch (error) {
      console.warn("[NCM-SORT] \u4FDD\u5B58\u6B4C\u624B\u6392\u5E8F\u8BBE\u7F6E\u5931\u8D25", error);
      return false;
    }
  }

  // src/settings/date-sort.js
  var DATE_SORT_SETTINGS_KEY = "ncm-playlist-sort:date-sort-config";
  var DEFAULT_DATE_SORT_SETTINGS = Object.freeze({
    descending: true,
    ...DEFAULT_DATE_SORT_CONFIG
  });
  function normalizeDateSortSettings(settings = DEFAULT_DATE_SORT_SETTINGS) {
    const source = settings && typeof settings === "object" ? settings : DEFAULT_DATE_SORT_SETTINGS;
    return {
      descending: source.descending !== false,
      ...normalizeDateSortConfig(source)
    };
  }
  async function loadDateSortSettings() {
    try {
      const stored = await Promise.resolve(readStoredValue(DATE_SORT_SETTINGS_KEY));
      return normalizeDateSortSettings(stored);
    } catch (error) {
      console.warn("[NCM-SORT] \u8BFB\u53D6\u53D1\u884C\u65E5\u671F\u6392\u5E8F\u8BBE\u7F6E\u5931\u8D25\uFF0C\u4F7F\u7528\u9ED8\u8BA4\u8BBE\u7F6E", error);
      return normalizeDateSortSettings(DEFAULT_DATE_SORT_SETTINGS);
    }
  }
  async function saveDateSortSettings(settings) {
    const normalized = normalizeDateSortSettings(settings);
    try {
      return await Promise.resolve(writeStoredValue(DATE_SORT_SETTINGS_KEY, normalized));
    } catch (error) {
      console.warn("[NCM-SORT] \u4FDD\u5B58\u53D1\u884C\u65E5\u671F\u6392\u5E8F\u8BBE\u7F6E\u5931\u8D25", error);
      return false;
    }
  }

  // src/sort/heat.js
  var HEAT_SORT_METRICS = Object.freeze([
    { id: "popularity", label: "\u70ED\u5EA6\u503C" },
    { id: "redCount", label: "\u7EA2\u5FC3\u6570\u91CF" },
    { id: "commentCount", label: "\u8BC4\u8BBA\u6570\u91CF" }
  ]);
  var HEAT_SORT_METRIC_IDS = new Set(HEAT_SORT_METRICS.map((metric) => metric.id));
  var DEFAULT_HEAT_SORT_CONFIG = Object.freeze({
    metric: "popularity",
    descending: true
  });
  function normalizeHeatSortConfig(config = DEFAULT_HEAT_SORT_CONFIG) {
    const source = config && typeof config === "object" ? config : DEFAULT_HEAT_SORT_CONFIG;
    return {
      metric: HEAT_SORT_METRIC_IDS.has(source.metric) ? source.metric : DEFAULT_HEAT_SORT_CONFIG.metric,
      descending: source.descending !== false
    };
  }
  function getMetricValue(item, metric) {
    if (item?.[metric] === null || item?.[metric] === void 0 || item?.[metric] === "") {
      return null;
    }
    const value = Number(item?.[metric]);
    return Number.isFinite(value) && value >= 0 ? value : null;
  }
  function cmpByHeat(config = DEFAULT_HEAT_SORT_CONFIG) {
    const normalizedConfig = normalizeHeatSortConfig(config);
    return (a, b) => {
      const valueA = getMetricValue(a, normalizedConfig.metric);
      const valueB = getMetricValue(b, normalizedConfig.metric);
      const knownA = valueA !== null;
      const knownB = valueB !== null;
      if (knownA !== knownB) return knownA ? -1 : 1;
      if (!knownA) return 0;
      if (valueA === valueB) return 0;
      return normalizedConfig.descending ? valueB - valueA : valueA - valueB;
    };
  }
  function sortSongsByHeat(items, config = DEFAULT_HEAT_SORT_CONFIG) {
    return stableSort(items, cmpByHeat(config));
  }

  // src/utils/input.js
  function parseIntegerInput(value, { minimum = 0, label = "\u4F4D\u7F6E" } = {}) {
    const text = String(value ?? "").trim();
    const number = Number(text);
    if (!/^\d+$/.test(text) || !Number.isSafeInteger(number) || number < minimum) {
      throw new Error(`${label}\u5FC5\u987B\u662F\u5927\u4E8E\u7B49\u4E8E ${minimum} \u7684\u6574\u6570`);
    }
    return number;
  }
  function mergeVisibleOrder(savedOrder, visibleOrder) {
    const visible = new Set(visibleOrder);
    const base = [.../* @__PURE__ */ new Set([...savedOrder, ...visibleOrder])];
    let index = 0;
    return base.map((id2) => visible.has(id2) ? visibleOrder[index++] : id2);
  }

  // src/sort/random.js
  function shuffleItems(items, random = Math.random) {
    const result = [...items];
    for (let index = result.length - 1; index > 0; index -= 1) {
      const value = Number(random());
      const normalized = Number.isFinite(value) ? Math.min(Math.max(value, 0), 0.9999999999999999) : 0;
      const swapIndex = Math.floor(normalized * (index + 1));
      [result[index], result[swapIndex]] = [result[swapIndex], result[index]];
    }
    return result;
  }

  // src/data/playlist-script-protocol.js
  var PLAYLIST_SCRIPT_VERSION = 1;
  function normalizePlaylistId(value) {
    const id2 = String(value ?? "").trim();
    return /^[1-9]\d*$/.test(id2) ? id2 : null;
  }
  function createPlaylistScriptError(message, line = null) {
    const error = new Error(line ? `\u7B2C ${line} \u884C\uFF1A${message}` : message);
    error.name = "PlaylistScriptError";
    error.line = line;
    return error;
  }
  function parsePosition(value) {
    if (value === void 0) return null;
    if (!/^\d+$/.test(value)) {
      throw createPlaylistScriptError("position \u5FC5\u987B\u662F\u975E\u8D1F\u6574\u6570");
    }
    const position = Number(value);
    if (!Number.isSafeInteger(position)) {
      throw createPlaylistScriptError("position \u8D85\u51FA\u5B89\u5168\u6574\u6570\u8303\u56F4");
    }
    return position;
  }
  function parseSongPosition(value, label = "\u4F4D\u7F6E") {
    if (!/^\d+$/.test(value)) {
      throw createPlaylistScriptError(`${label}\u5FC5\u987B\u662F\u6B63\u6574\u6570`);
    }
    const position = Number(value);
    if (!Number.isSafeInteger(position) || position < 1) {
      throw createPlaylistScriptError(`${label}\u5FC5\u987B\u662F\u6B63\u6574\u6570`);
    }
    return position;
  }
  function isUnsignedIntegerToken(value) {
    return /^\d+$/.test(value) && Number.isSafeInteger(Number(value));
  }
  function parseSortCommand(tokens) {
    if (!tokens.length) {
      throw createPlaylistScriptError("sort \u540E\u9700\u8981\u6307\u5B9A title\u3001date\u3001artist \u6216 heat");
    }
    let end = null;
    let start = null;
    if (tokens.length >= 3 && isUnsignedIntegerToken(tokens[tokens.length - 1]) && isUnsignedIntegerToken(tokens[tokens.length - 2])) {
      start = parseSongPosition(tokens[tokens.length - 2], "\u6392\u5E8F\u8D77\u59CB\u4F4D\u7F6E");
      end = parseSongPosition(tokens[tokens.length - 1], "\u6392\u5E8F\u7ED3\u675F\u4F4D\u7F6E");
      tokens = tokens.slice(0, -2);
    }
    const key = tokens.shift().toLowerCase();
    const options = {};
    const seen = /* @__PURE__ */ new Set();
    const addOption = (name, value) => {
      if (seen.has(name)) throw createPlaylistScriptError(`sort \u53C2\u6570\u91CD\u590D\uFF1A${name}`);
      seen.add(name);
      options[name] = value;
    };
    if (!["title", "date", "artist", "heat", "random"].includes(key)) {
      throw createPlaylistScriptError(`\u4E0D\u652F\u6301\u7684\u6392\u5E8F\u7C7B\u578B\uFF1A${key}`);
    }
    if (key === "random" && tokens.length) {
      throw createPlaylistScriptError(`random \u4E0D\u652F\u6301\u53C2\u6570\uFF1A${tokens[0]}`);
    }
    if (key === "heat") {
      const metric = tokens.shift()?.toLowerCase();
      const metricAliases = {
        popularity: "popularity",
        red: "redCount",
        redcount: "redCount",
        comments: "commentCount",
        comment: "commentCount",
        commentcount: "commentCount"
      };
      if (!metricAliases[metric]) {
        throw createPlaylistScriptError("heat \u5FC5\u987B\u6307\u5B9A popularity\u3001red \u6216 comments");
      }
      addOption("metric", metricAliases[metric]);
    }
    for (const rawOption of tokens) {
      const option = rawOption.toLowerCase();
      if (key === "title") {
        throw createPlaylistScriptError(`title \u4E0D\u652F\u6301\u53C2\u6570\uFF1A${rawOption}`);
      }
      if (option === "asc" || option === "desc") {
        addOption("descending", option === "desc");
        continue;
      }
      if (key === "date" || key === "artist") {
        if (option === "album" || option === "noalbum") {
          addOption("sortAlbumsByName", option === "album");
          continue;
        }
        if (option === "track" || option === "notrack") {
          addOption("sortAlbumTracks", option === "track");
          continue;
        }
      }
      if (key === "artist") {
        if (option === "name" || option === "original") {
          addOption("sortArtistsByName", option === "name");
          continue;
        }
        if (option === "date" || option === "nodate") {
          addOption("sortSameArtistByDate", option === "date");
          continue;
        }
      }
      if (key === "heat" && (option === "asc" || option === "desc")) continue;
      throw createPlaylistScriptError(`\u4E0D\u652F\u6301\u7684 sort \u53C2\u6570\uFF1A${rawOption}`);
    }
    if (key === "heat" && !Object.hasOwn(options, "metric")) {
      throw createPlaylistScriptError("heat \u5FC5\u987B\u6307\u5B9A\u6392\u5E8F\u6307\u6807");
    }
    if (options.sortAlbumTracks === true && options.sortAlbumsByName === false) {
      throw createPlaylistScriptError("track \u9700\u8981\u5148\u542F\u7528 album");
    }
    return {
      type: "sort",
      key,
      options,
      start,
      end,
      line: 1
    };
  }
  function validateCommandPosition(command, currentCount) {
    if (command.position === null || command.position === void 0) return;
    if (!Number.isInteger(currentCount) || currentCount < 0) {
      throw createPlaylistScriptError("\u65E0\u6CD5\u786E\u8BA4\u5F53\u524D\u6B4C\u5355\u6B4C\u66F2\u6570\u91CF");
    }
    if (command.position > currentCount) {
      throw createPlaylistScriptError(
        `position ${command.position} \u8D85\u51FA\u5F53\u524D\u6B4C\u5355\u8303\u56F4\uFF080-${currentCount}\uFF09`
      );
    }
  }
  function parsePlaylistScript(text, { allowEmpty = false } = {}) {
    if (typeof text !== "string") {
      throw createPlaylistScriptError("\u811A\u672C\u5185\u5BB9\u5FC5\u987B\u662F\u6587\u672C");
    }
    const commands = [];
    const lines = text.replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n");
    lines.forEach((rawLine, index) => {
      const lineNumber = index + 1;
      const line = rawLine.trim();
      if (!line) return;
      if (line.startsWith("#")) {
        const header = line.match(/^#\s*ncm-playlist\s*:\s*(\d+)$/i);
        if (header && Number(header[1]) !== PLAYLIST_SCRIPT_VERSION) {
          throw createPlaylistScriptError(`\u4E0D\u652F\u6301\u7684\u811A\u672C\u7248\u672C\uFF1A${header[1]}`, lineNumber);
        }
        return;
      }
      const match = line.match(/^(song|album)\s+(\S+)$/i);
      if (!match) {
        throw createPlaylistScriptError("\u53EA\u652F\u6301 song <\u6B4C\u66F2ID> \u6216 album <\u4E13\u8F91ID>", lineNumber);
      }
      const id2 = normalizePlaylistId(match[2]);
      if (!id2) {
        throw createPlaylistScriptError("ID \u5FC5\u987B\u662F\u6B63\u6574\u6570", lineNumber);
      }
      commands.push({ type: match[1].toLowerCase(), id: id2, line: lineNumber });
    });
    if (!commands.length && !allowEmpty) {
      throw createPlaylistScriptError("\u811A\u672C\u81F3\u5C11\u9700\u8981\u5305\u542B\u4E00\u6761 song \u6216 album \u547D\u4EE4");
    }
    return commands;
  }
  function parseScriptDocument(text) {
    const commands = parsePlaylistScript(text, { allowEmpty: true });
    const albumCommand = commands.find((command) => command.type === "album");
    if (albumCommand) {
      throw createPlaylistScriptError("\u811A\u672C\u6587\u672C\u53EA\u652F\u6301 song <\u6B4C\u66F2ID>", albumCommand.line);
    }
    return commands;
  }
  function parseSongOnlyPlaylistScript(text) {
    return parseScriptDocument(text);
  }
  function parseCommandLine(text) {
    if (typeof text !== "string" || !text.trim()) {
      throw createPlaylistScriptError("\u8BF7\u8F93\u5165\u547D\u4EE4");
    }
    const normalizedText = text.replaceAll("\r\n", "\n").replaceAll("\r", "\n").trim();
    if (normalizedText.includes("\n")) {
      throw createPlaylistScriptError("\u547D\u4EE4\u884C\u4E00\u6B21\u53EA\u80FD\u8F93\u5165\u4E00\u6761\u547D\u4EE4");
    }
    if (/^clear$/i.test(normalizedText)) {
      return { type: "clear", line: 1 };
    }
    const tokens = normalizedText.split(/\s+/);
    const verb = tokens.shift().toLowerCase();
    if (verb === "order") {
      if (!tokens.length || tokens.some((id2) => !normalizePlaylistId(id2))) {
        throw createPlaylistScriptError("order \u540E\u9700\u8981\u5B8C\u6574\u7684\u6B4C\u66F2 ID \u987A\u5E8F");
      }
      return { type: "order", ids: tokens, line: 1 };
    }
    if (verb === "song" || verb === "album") {
      if (tokens.length < 1 || tokens.length > 2) {
        throw createPlaylistScriptError("\u53EA\u652F\u6301 song ID [position] \u6216 album ID [position]");
      }
      const id2 = normalizePlaylistId(tokens[0]);
      if (!id2) {
        throw createPlaylistScriptError("ID \u5FC5\u987B\u662F\u6B63\u6574\u6570");
      }
      const command = { type: verb, id: id2, line: 1 };
      if (tokens[1] !== void 0) command.position = parsePosition(tokens[1]);
      return command;
    }
    if (verb === "remove") {
      if (tokens.length < 1 || tokens.length > 2) {
        throw createPlaylistScriptError("remove \u9700\u8981 start [end]");
      }
      const start = parseSongPosition(tokens[0], "\u8D77\u59CB\u4F4D\u7F6E");
      const end = tokens[1] === void 0 ? start : parseSongPosition(tokens[1], "\u7ED3\u675F\u4F4D\u7F6E");
      return { type: "remove", start, end, line: 1 };
    }
    if (verb === "move") {
      if (tokens.length !== 3) throw createPlaylistScriptError("move \u9700\u8981 start end target");
      return {
        type: "move",
        start: parseSongPosition(tokens[0], "\u8D77\u59CB\u4F4D\u7F6E"),
        end: parseSongPosition(tokens[1], "\u7ED3\u675F\u4F4D\u7F6E"),
        target: parsePosition(tokens[2]),
        line: 1
      };
    }
    if (verb === "swap") {
      if (tokens.length !== 2) throw createPlaylistScriptError("swap \u9700\u8981\u4E24\u4E2A\u6B4C\u66F2\u4F4D\u7F6E");
      return {
        type: "swap",
        positionA: parseSongPosition(tokens[0], "\u6B4C\u66F2\u4F4D\u7F6E"),
        positionB: parseSongPosition(tokens[1], "\u6B4C\u66F2\u4F4D\u7F6E"),
        line: 1
      };
    }
    if (verb === "sort") return parseSortCommand(tokens);
    throw createPlaylistScriptError(
      "\u652F\u6301 song ID [position]\u3001album ID [position]\u3001clear\u3001remove\u3001move\u3001swap \u6216 sort"
    );
  }
  function buildSongScript(songIds) {
    if (!Array.isArray(songIds)) {
      throw createPlaylistScriptError("\u6B4C\u66F2 ID \u5217\u8868\u5FC5\u987B\u662F\u6570\u7EC4");
    }
    return songIds.map((id2) => {
      const normalizedId = normalizePlaylistId(id2);
      if (!normalizedId) throw createPlaylistScriptError(`\u65E0\u6548\u6B4C\u66F2 ID\uFF1A${id2}`);
      return `song ${normalizedId}`;
    }).join("\n");
  }
  function buildPlaylistScript(songIds) {
    return buildSongScript(songIds);
  }

  // src/data/playlist-plan.js
  function getAlbumSongs(response) {
    if (!response || response.code !== 200) return null;
    const nestedSongs = response.album?.songs;
    if (Array.isArray(nestedSongs) && nestedSongs.length) return nestedSongs;
    if (Array.isArray(response.songs) && response.songs.length) return response.songs;
    return Array.isArray(nestedSongs) ? nestedSongs : null;
  }
  function createSongBlock(id2, line = null, item = { id: id2 }) {
    return {
      type: "song",
      id: id2,
      line,
      position: null,
      songIds: [id2],
      items: [item]
    };
  }
  function normalizeSongIds2(songIds) {
    if (!Array.isArray(songIds)) {
      throw createPlaylistScriptError("\u6B4C\u66F2 ID \u5217\u8868\u5FC5\u987B\u662F\u6570\u7EC4");
    }
    return songIds.map((id2) => {
      const normalizedId = normalizePlaylistId(id2);
      if (!normalizedId) throw createPlaylistScriptError(`\u65E0\u6548\u6B4C\u66F2 ID\uFF1A${id2}`);
      return normalizedId;
    });
  }
  function assertUniqueSongIds(songIds) {
    const seenIds = /* @__PURE__ */ new Set();
    const duplicateIds = /* @__PURE__ */ new Set();
    for (const id2 of songIds) {
      const normalizedId = String(id2);
      if (seenIds.has(normalizedId)) duplicateIds.add(normalizedId);
      seenIds.add(normalizedId);
    }
    if (duplicateIds.size) {
      throw createPlaylistScriptError(`\u6267\u884C\u65B9\u6848\u4E2D\u5B58\u5728\u91CD\u590D\u6B4C\u66F2\uFF1A${[...duplicateIds].join("\u3001")}`);
    }
  }
  function createSongPlan(songIds, items = []) {
    const ids = normalizeSongIds2(songIds);
    assertUniqueSongIds(ids);
    const itemMap = new Map(items.map((item) => [String(item.id), item]));
    const planItems = ids.map((id2) => itemMap.get(id2) || { id: id2 });
    return {
      songIds: ids,
      blocks: ids.map((id2, index) => createSongBlock(id2, index + 1, planItems[index])),
      items: planItems
    };
  }
  function insertSongIds(songIds, insertedIds, position) {
    const currentIds = normalizeSongIds2(songIds);
    const idsToInsert = normalizeSongIds2(insertedIds);
    if (!Number.isInteger(position) || position < 0 || position > currentIds.length) {
      throw createPlaylistScriptError(`\u63D2\u5165\u4F4D\u7F6E\u8D85\u51FA\u5F53\u524D\u6B4C\u5355\u8303\u56F4\uFF080-${currentIds.length}\uFF09`);
    }
    return [
      ...currentIds.slice(0, position),
      ...idsToInsert,
      ...currentIds.slice(position)
    ];
  }
  function validateSongRange(start, end, currentCount, label = "\u4F4D\u7F6E") {
    if (!Number.isInteger(currentCount) || currentCount < 0) {
      throw createPlaylistScriptError(`\u65E0\u6CD5\u786E\u8BA4\u5F53\u524D\u6B4C\u5355\u6B4C\u66F2\u6570\u91CF`);
    }
    if (!Number.isInteger(start) || !Number.isInteger(end) || start < 1 || end < 1) {
      throw createPlaylistScriptError(`${label}\u5FC5\u987B\u662F\u6B63\u6574\u6570`);
    }
    if (start > end) {
      throw createPlaylistScriptError("\u8D77\u59CB\u4F4D\u7F6E\u4E0D\u80FD\u5927\u4E8E\u7ED3\u675F\u4F4D\u7F6E");
    }
    if (end > currentCount) {
      throw createPlaylistScriptError(
        `${label}\u8D85\u51FA\u5F53\u524D\u6B4C\u5355\u8303\u56F4\uFF081-${currentCount}\uFF09`
      );
    }
  }
  function removeSongRange(songIds, start, end = start) {
    const ids = normalizeSongIds2(songIds);
    validateSongRange(start, end, ids.length);
    return [...ids.slice(0, start - 1), ...ids.slice(end)];
  }
  function moveSongRange(songIds, start, end, target) {
    const ids = normalizeSongIds2(songIds);
    validateSongRange(start, end, ids.length);
    if (!Number.isInteger(target) || target < 0 || target > ids.length) {
      throw createPlaylistScriptError(`\u76EE\u6807\u4F4D\u7F6E\u8D85\u51FA\u5F53\u524D\u6B4C\u5355\u8303\u56F4\uFF080-${ids.length}\uFF09`);
    }
    const sourceStart = start - 1;
    const sourceEnd = end;
    if (target > sourceStart && target < sourceEnd) {
      throw createPlaylistScriptError("\u76EE\u6807\u4F4D\u7F6E\u4E0D\u80FD\u4F4D\u4E8E\u79FB\u52A8\u533A\u95F4\u5185\u90E8");
    }
    const movedIds = ids.slice(sourceStart, sourceEnd);
    const remainingIds = [...ids.slice(0, sourceStart), ...ids.slice(sourceEnd)];
    const insertAt = target <= sourceStart ? target : target - movedIds.length;
    return [
      ...remainingIds.slice(0, insertAt),
      ...movedIds,
      ...remainingIds.slice(insertAt)
    ];
  }
  function swapSongPositions(songIds, positionA, positionB) {
    const ids = normalizeSongIds2(songIds);
    validateSongRange(positionA, positionA, ids.length, "\u6B4C\u66F2\u4F4D\u7F6E");
    validateSongRange(positionB, positionB, ids.length, "\u6B4C\u66F2\u4F4D\u7F6E");
    const nextIds = [...ids];
    const indexA = positionA - 1;
    const indexB = positionB - 1;
    [nextIds[indexA], nextIds[indexB]] = [nextIds[indexB], nextIds[indexA]];
    return nextIds;
  }
  function resolveSelectionAfterTransform(nextIds, selectedSongId = null, fallbackIndex = null) {
    if (selectedSongId != null) {
      const selectedIndex = nextIds.indexOf(String(selectedSongId));
      if (selectedIndex >= 0) return selectedIndex;
    }
    if (fallbackIndex == null || !nextIds.length) return null;
    return Math.min(Math.max(fallbackIndex, 0), nextIds.length - 1);
  }
  function mergeDateSortConfig(settings = {}, options = {}) {
    const base = {
      descending: settings.descending !== false,
      ...DEFAULT_DATE_SORT_CONFIG,
      ...normalizeDateSortConfig(settings)
    };
    return {
      ...base,
      ...Object.hasOwn(options, "descending") ? { descending: options.descending } : {},
      ...Object.hasOwn(options, "sortAlbumsByName") ? { sortAlbumsByName: options.sortAlbumsByName } : {},
      ...Object.hasOwn(options, "sortAlbumTracks") ? { sortAlbumTracks: options.sortAlbumTracks } : {}
    };
  }
  function resolveSortConfig(command, settings = {}) {
    const options = command?.options || {};
    const title = normalizeTitleSortConfig(settings.title);
    const date = mergeDateSortConfig(settings.date, options);
    if (command?.key === "title") return { title };
    if (command?.key === "date") return { date, title };
    if (command?.key === "artist") {
      const artist = {
        ...normalizeArtistSortConfig(settings.artist),
        ...Object.hasOwn(options, "sortArtistsByName") ? { sortArtistsByName: options.sortArtistsByName } : {},
        ...Object.hasOwn(options, "sortSameArtistByDate") ? { sortSameArtistByDate: options.sortSameArtistByDate } : {}
      };
      return { title, date, artist };
    }
    if (command?.key === "heat") {
      return {
        heat: {
          ...normalizeHeatSortConfig(settings.heat),
          ...Object.hasOwn(options, "metric") ? { metric: options.metric } : {},
          ...Object.hasOwn(options, "descending") ? { descending: options.descending } : {}
        }
      };
    }
    if (command?.key === "random") return { random: true };
    throw createPlaylistScriptError(`\u4E0D\u652F\u6301\u7684\u6392\u5E8F\u7C7B\u578B\uFF1A${command?.key}`);
  }
  function sortSongRange(plan, command, sortConfig) {
    const count2 = plan.songIds.length;
    if (count2 === 0 && command.start == null && command.end == null) {
      return createSongPlan([]);
    }
    const start = command.start ?? 1;
    const end = command.end ?? count2;
    validateSongRange(start, end, count2, "\u6392\u5E8F\u4F4D\u7F6E");
    if (!sortConfig || !sortConfig[command.key]) {
      throw createPlaylistScriptError("\u6392\u5E8F\u914D\u7F6E\u65E0\u6548");
    }
    const selectedItems = plan.items.slice(start - 1, end).map((item, index) => ({ ...item, originalIndex: start - 1 + index }));
    let orderedItems;
    if (command.key === "title") {
      orderedItems = stableSort(selectedItems, createTitleComparator(sortConfig.title));
    } else if (command.key === "date") {
      orderedItems = stableSort(
        selectedItems,
        cmpByDate(sortConfig.date.descending, sortConfig.date, sortConfig.title)
      );
    } else if (command.key === "artist") {
      orderedItems = sortSongsByArtist(
        selectedItems,
        sortConfig.artist,
        sortConfig.title,
        sortConfig.date
      );
    } else if (command.key === "heat") {
      orderedItems = sortSongsByHeat(selectedItems, sortConfig.heat);
    } else if (command.key === "random") {
      orderedItems = shuffleItems(selectedItems, sortConfig.randomFn);
    } else {
      throw createPlaylistScriptError(`\u4E0D\u652F\u6301\u7684\u6392\u5E8F\u7C7B\u578B\uFF1A${command.key}`);
    }
    const nextItems = [
      ...plan.items.slice(0, start - 1),
      ...orderedItems,
      ...plan.items.slice(end)
    ];
    return createSongPlan(nextItems.map((item) => item.id), nextItems);
  }
  async function resolveCommand(command, { fetchAlbum, sortConfig, sortItems } = {}) {
    if (!command || typeof command !== "object") {
      throw createPlaylistScriptError("\u547D\u4EE4\u5FC5\u987B\u662F\u5BF9\u8C61");
    }
    if (command.type === "clear") {
      return { type: "clear", command };
    }
    if (["remove", "move", "swap"].includes(command.type)) {
      return { type: command.type, command };
    }
    if (command.type === "sort") {
      const resolvedSortConfig = command.key === "random" ? { random: true, randomFn: sortConfig?.randomFn || Math.random } : sortConfig;
      if (!resolvedSortConfig) throw createPlaylistScriptError("\u6392\u5E8F\u914D\u7F6E\u65E0\u6548", command.line);
      return { type: "sort", command, sortConfig: resolvedSortConfig, items: sortItems };
    }
    const id2 = normalizePlaylistId(command.id);
    if (!id2) throw createPlaylistScriptError("ID \u5FC5\u987B\u662F\u6B63\u6574\u6570", command.line);
    if (command.type === "song") {
      const item = { id: id2 };
      return {
        type: "insert",
        command: { ...command, id: id2 },
        songIds: [id2],
        items: [item],
        blocks: [createSongBlock(id2, command.line, item)]
      };
    }
    if (command.type !== "album") {
      throw createPlaylistScriptError(`\u4E0D\u652F\u6301\u7684\u6267\u884C\u547D\u4EE4\uFF1A${command.type}`, command.line);
    }
    if (typeof fetchAlbum !== "function") {
      throw createPlaylistScriptError(`\u65E0\u6CD5\u8BFB\u53D6\u4E13\u8F91 ${id2}`, command.line);
    }
    let response;
    try {
      response = await fetchAlbum(id2);
    } catch (error) {
      throw createPlaylistScriptError(`\u83B7\u53D6\u4E13\u8F91 ${id2} \u5931\u8D25\uFF1A${error?.message || String(error)}`, command.line);
    }
    const songs = getAlbumSongs(response);
    if (!songs) {
      throw createPlaylistScriptError(`\u65E0\u6CD5\u83B7\u53D6\u4E13\u8F91 ${id2} \u7684\u66F2\u76EE`, command.line);
    }
    if (!songs.length) {
      throw createPlaylistScriptError(`\u4E13\u8F91 ${id2} \u6CA1\u6709\u53EF\u7528\u6B4C\u66F2`, command.line);
    }
    const songIds = songs.map((song) => normalizePlaylistId(song?.id));
    if (songIds.some((songId) => !songId)) {
      throw createPlaylistScriptError(`\u4E13\u8F91 ${id2} \u7684\u66F2\u76EE\u6570\u636E\u4E0D\u5B8C\u6574\uFF0C\u65E0\u6CD5\u5B89\u5168\u5C55\u5F00`, command.line);
    }
    const items = songs.map((song) => toSongItem(song));
    return {
      type: "insert",
      command: { ...command, id: id2 },
      songIds,
      items,
      blocks: [{
        ...command,
        id: id2,
        songIds,
        items,
        albumName: response.album?.name || "",
        albumArtist: response.album?.artist?.name || response.album?.artists?.map((artist) => artist.name).join("/") || ""
      }]
    };
  }
  function applyCommand(plan, resolvedCommand, {
    position = null,
    selectedIndex = null,
    selectedSongId = null
  } = {}) {
    if (!plan || !Array.isArray(plan.songIds)) {
      throw createPlaylistScriptError("\u6267\u884C\u65B9\u6848\u65E0\u6548");
    }
    if (!resolvedCommand || typeof resolvedCommand !== "object") {
      throw createPlaylistScriptError("\u5DF2\u89E3\u6790\u547D\u4EE4\u65E0\u6548");
    }
    if (resolvedCommand.type === "clear") return { ...createSongPlan([]), selectedIndex: null };
    const currentSelectedId = selectedSongId == null && Number.isInteger(selectedIndex) && selectedIndex >= 0 ? plan.songIds[selectedIndex] : selectedSongId == null ? null : String(selectedSongId);
    const findSelectedIndex = (nextIds2, fallbackIndex = null) => resolveSelectionAfterTransform(
      nextIds2,
      currentSelectedId,
      fallbackIndex
    );
    if (resolvedCommand.type === "remove") {
      const { start, end } = resolvedCommand.command;
      const nextIds2 = removeSongRange(plan.songIds, start, end);
      const nextPlan2 = createSongPlan(nextIds2, plan.items.filter((_, index) => index < start - 1 || index >= end));
      return { ...nextPlan2, selectedIndex: findSelectedIndex(nextIds2, start - 1) };
    }
    if (resolvedCommand.type === "move") {
      const { start, end, target } = resolvedCommand.command;
      const movedId = plan.songIds[start - 1];
      const nextIds2 = moveSongRange(plan.songIds, start, end, target);
      const itemMap = new Map(plan.items.map((item) => [String(item.id), item]));
      const nextPlan2 = createSongPlan(nextIds2, nextIds2.map((id2) => itemMap.get(String(id2)) || { id: id2 }));
      return { ...nextPlan2, selectedIndex: nextIds2.indexOf(String(movedId)) };
    }
    if (resolvedCommand.type === "swap") {
      const { positionA, positionB } = resolvedCommand.command;
      const nextIds2 = swapSongPositions(plan.songIds, positionA, positionB);
      const itemMap = new Map(plan.items.map((item) => [String(item.id), item]));
      const nextPlan2 = createSongPlan(nextIds2, nextIds2.map((id2) => itemMap.get(String(id2)) || { id: id2 }));
      return { ...nextPlan2, selectedIndex: findSelectedIndex(nextIds2) };
    }
    if (resolvedCommand.type === "sort") {
      const sortPlan = resolvedCommand.items ? createSongPlan(plan.songIds, resolvedCommand.items) : plan;
      const nextPlan2 = sortSongRange(sortPlan, resolvedCommand.command, resolvedCommand.sortConfig);
      return { ...nextPlan2, selectedIndex: findSelectedIndex(nextPlan2.songIds) };
    }
    if (resolvedCommand.type !== "insert") {
      throw createPlaylistScriptError("\u5DF2\u89E3\u6790\u547D\u4EE4\u4E0D\u662F\u53EF\u6267\u884C\u547D\u4EE4");
    }
    const insertAt = position ?? (Number.isInteger(selectedIndex) && selectedIndex >= 0 ? selectedIndex + 1 : plan.songIds.length);
    validateCommandPosition({ position: insertAt }, plan.songIds.length);
    const nextIds = insertSongIds(plan.songIds, resolvedCommand.songIds, insertAt);
    assertUniqueSongIds(nextIds);
    const existingItems = new Map((plan.items || []).map((item) => [String(item.id), item]));
    const insertedItems = new Map((resolvedCommand.items || []).map((item) => [String(item.id), item]));
    const items = nextIds.map((id2) => insertedItems.get(id2) || existingItems.get(id2) || { id: id2 });
    const nextPlan = createSongPlan(nextIds, items);
    return {
      ...nextPlan,
      insertedRange: {
        start: insertAt,
        end: insertAt + resolvedCommand.songIds.length - 1
      },
      selectedIndex: insertAt + resolvedCommand.songIds.length - 1
    };
  }
  async function resolvePlaylistCommands(commands, { fetchAlbum } = {}) {
    if (!Array.isArray(commands)) {
      throw createPlaylistScriptError("\u547D\u4EE4\u5217\u8868\u5FC5\u987B\u662F\u6570\u7EC4");
    }
    const songIds = [];
    const blocks = [];
    const items = [];
    for (const command of commands) {
      const resolved = await resolveCommand(command, { fetchAlbum });
      if (resolved.type === "clear") {
        songIds.length = 0;
        blocks.length = 0;
        items.length = 0;
        continue;
      }
      songIds.push(...resolved.songIds);
      blocks.push(...resolved.blocks);
      items.push(...resolved.items);
    }
    assertUniqueSongIds(songIds);
    return { songIds, blocks, items };
  }
  function getPlaylistScriptDiff(currentIds, targetIds) {
    const current = currentIds.map((id2) => String(id2));
    const target = targetIds.map((id2) => String(id2));
    const currentSet = new Set(current);
    const targetSet = new Set(target);
    const addedIds = target.filter((id2) => !currentSet.has(id2));
    const removedIds = current.filter((id2) => !targetSet.has(id2));
    const currentCommon = current.filter((id2) => targetSet.has(id2));
    const targetCommon = target.filter((id2) => currentSet.has(id2));
    return {
      addedIds,
      removedIds,
      changedOrder: !sameSongOrder(currentCommon, targetCommon)
    };
  }
  function sameSongOrder(left, right) {
    return Array.isArray(left) && Array.isArray(right) && left.length === right.length && left.every((id2, index) => String(id2) === String(right[index]));
  }
  function getPlaylistScriptState(currentSongIds, savedScript) {
    if (!savedScript) {
      return {
        hasSavedScript: false,
        currentChanged: false,
        localChanged: false,
        conflicted: false
      };
    }
    const appliedSongIds = Array.isArray(savedScript.appliedSongIds) ? savedScript.appliedSongIds : [];
    const appliedScriptText = typeof savedScript.appliedScriptText === "string" ? savedScript.appliedScriptText : "";
    const currentChanged = !sameSongOrder(currentSongIds, appliedSongIds);
    const localChanged = savedScript.scriptText !== appliedScriptText;
    return {
      hasSavedScript: true,
      currentChanged,
      localChanged,
      conflicted: currentChanged && localChanged
    };
  }

  // src/ui/manual-dialog.js
  function createManualSongList(items, offset = 0) {
    return items.map((item, index) => `
    <li class="ncm-sort-priority-item ncm-sort-song-item" data-song-id="${escapeHtml(item.id)}">
      <span class="ncm-sort-priority-name ncm-sort-song-name">
        <span class="ncm-sort-priority-index">${offset + index + 1}</span>
        <span class="ncm-sort-song-details">
          <span class="ncm-sort-song-title">${escapeHtml(item.title || "\u672A\u547D\u540D\u6B4C\u66F2")}</span>
          <span class="ncm-sort-song-meta">${escapeHtml(item.artist || "\u672A\u77E5\u6B4C\u624B")}${item.album ? ` \xB7 ${escapeHtml(item.album)}` : ""}</span>
        </span>
      </span>
      <span class="ncm-sort-priority-actions">
        ${createDragHandle()}
      </span>
    </li>
  `).join("");
  }
  function showManualSortDialog(items) {
    let ids = items.map((item) => String(item.id));
    const itemMap = new Map(items.map((item) => [String(item.id), item]));
    let page = 0;
    let dispose;
    return Swal.fire({
      title: "\u624B\u52A8\u6392\u5E8F",
      html: `<p>\u62D6\u52A8\u6216\u805A\u7126\u624B\u67C4\u540E\u6309\u4E0A\u4E0B\u952E\u8C03\u6574\u987A\u5E8F\uFF1B\u6BCF\u9875\u663E\u793A 100 \u9996\u3002</p>
      <div class="ncm-editor-toolbar"><button id="manual-prev" type="button">\u4E0A\u4E00\u9875</button><span id="manual-page"></span><button id="manual-next" type="button">\u4E0B\u4E00\u9875</button></div>
      <div class="ncm-sort-scroll-container"><ol id="manual-song-list" class="ncm-sort-priority-list ncm-sort-song-list"></ol></div>
      <div class="ncm-editor-toolbar"><input id="manual-source" type="number" min="1" placeholder="\u6B4C\u66F2\u5E8F\u53F7" aria-label="\u79FB\u52A8\u6B4C\u66F2\u5E8F\u53F7"><input id="manual-target" type="number" min="0" placeholder="\u79FB\u5230\u5E8F\u53F7\u4E4B\u540E\uFF0C0 \u4E3A\u6700\u524D" aria-label="\u624B\u52A8\u79FB\u52A8\u76EE\u6807"><button id="manual-move" type="button">\u8DE8\u9875\u79FB\u52A8</button></div>
      <p id="manual-error" role="alert"></p>`,
      showConfirmButton: true,
      showCancelButton: true,
      confirmButtonText: "\u9884\u89C8\u6392\u5E8F",
      cancelButtonText: "\u53D6\u6D88",
      focusConfirm: false,
      customClass: { ...swalClasses, popup: "ncm-sort-popup ncm-sort-manual-popup" },
      didOpen: () => {
        const get = (id2) => document.getElementById(id2);
        const list = get("manual-song-list");
        const render = () => {
          page = Math.min(page, Math.max(0, Math.ceil(ids.length / 100) - 1));
          list.dataset.indexOffset = String(page * 100);
          list.innerHTML = createManualSongList(ids.slice(page * 100, (page + 1) * 100).map((id2) => itemMap.get(id2)), page * 100);
          get("manual-page").textContent = `${page + 1}/${Math.max(1, Math.ceil(ids.length / 100))} \u9875 \xB7 ${ids.length} \u9996`;
          get("manual-prev").disabled = page === 0;
          get("manual-next").disabled = (page + 1) * 100 >= ids.length;
        };
        dispose = bindSortableList(list, () => {
          const visible = [...list.querySelectorAll("[data-song-id]")].map((row) => row.dataset.songId);
          ids.splice(page * 100, visible.length, ...visible);
        });
        get("manual-prev").addEventListener("click", () => {
          page--;
          render();
        });
        get("manual-next").addEventListener("click", () => {
          page++;
          render();
        });
        get("manual-move").addEventListener("click", () => {
          try {
            const source = parseIntegerInput(get("manual-source").value, { minimum: 1 });
            const target = parseIntegerInput(get("manual-target").value);
            ids = moveSongRange(ids, source, source, target);
            get("manual-error").textContent = "";
            render();
          } catch (error) {
            get("manual-error").textContent = error.message;
          }
        });
        render();
      },
      preConfirm: () => ({ orderedSongIds: ids }),
      willClose: () => dispose?.()
    });
  }

  // src/editor/model.js
  function parseCommandFile(text) {
    if (typeof text !== "string") throw new Error("\u547D\u4EE4\u6587\u4EF6\u5FC5\u987B\u662F\u6587\u672C");
    if (text.length > 10 * 1024 * 1024) throw new Error("\u547D\u4EE4\u6587\u4EF6\u8D85\u8FC7 10 MB\uFF0C\u8BF7\u62C6\u5206\u540E\u5BFC\u5165");
    const commands = [];
    for (const [index, raw] of text.replace(/^\uFEFF/, "").replaceAll("\r\n", "\n").replaceAll("\r", "\n").split("\n").entries()) {
      const line = raw.trim();
      if (!line) continue;
      if (line.startsWith("#")) {
        const header = line.match(/^#\s*ncm-playlist-command\s*:\s*(\S+)\s*$/i);
        if (/^#\s*ncm-playlist-command\b/i.test(line) && !header) throw new Error(`\u6587\u4EF6\u7B2C ${index + 1} \u884C\uFF1A\u547D\u4EE4\u7248\u672C\u5934\u683C\u5F0F\u9519\u8BEF`);
        if (header && !["1", "2"].includes(header[1])) throw new Error(`\u6587\u4EF6\u7B2C ${index + 1} \u884C\uFF1A\u4E0D\u652F\u6301\u7684\u547D\u4EE4\u7248\u672C ${header[1]}`);
        continue;
      }
      try {
        commands.push({ command: parseCommandLine(line), text: line, line: index + 1 });
      } catch (error) {
        throw new Error(`\u6587\u4EF6\u7B2C ${index + 1} \u884C\uFF1A${error.message}`);
      }
    }
    if (!commands.length) throw new Error("\u6587\u4EF6\u4E2D\u6CA1\u6709\u53EF\u6267\u884C\u7684\u547D\u4EE4");
    return commands;
  }
  var snapshotCommands = (ids) => ["clear", ...ids.map((id2) => `song ${id2}`)];
  var fileText = (commands) => `# ncm-playlist-command: 2
${commands.join("\n")}
`;
  var PlaylistEditorModel = class {
    constructor(scriptText, { resolveCommand: resolveCommand2, resolveSongItems = async (ids) => ids.map((id2) => ({ id: id2 })), onSave = async () => {
    } } = {}) {
      this.ids = createSongPlan(parseSongOnlyPlaylistScript(scriptText).map((item) => item.id)).songIds;
      this.initialIds = [...this.ids];
      this.items = [];
      this.resolveCommand = resolveCommand2;
      this.resolveSongItems = resolveSongItems;
      this.onSave = onSave;
      this.selectedIds = /* @__PURE__ */ new Set();
      this.anchorId = null;
      this.undoStack = [];
      this.redoStack = [];
      this.commands = snapshotCommands(this.ids);
      this.busy = false;
      this.error = null;
      this.closed = false;
      this.controller = null;
      this.progress = null;
      this.onProgress = () => {
      };
      this.quality = "";
      this.duplicatePolicy = "reject";
    }
    get scriptText() {
      return buildSongScript(this.ids);
    }
    get selectedIndexes() {
      return this.ids.flatMap((id2, index) => this.selectedIds.has(id2) ? [index] : []);
    }
    snapshot() {
      return { ids: [...this.ids], commands: [...this.commands], selected: [...this.selectedIds], anchorId: this.anchorId, quality: this.quality };
    }
    restore(snapshot) {
      this.ids = [...snapshot.ids];
      this.commands = [...snapshot.commands];
      this.selectedIds = new Set(snapshot.selected);
      this.anchorId = snapshot.anchorId;
      this.quality = snapshot.quality || "";
    }
    select(id2, { toggle = false, range = false } = {}) {
      if (!this.ids.includes(id2)) return;
      if (range && this.anchorId && this.ids.includes(this.anchorId)) {
        const start = this.ids.indexOf(this.anchorId), end = this.ids.indexOf(id2);
        this.selectedIds = new Set(this.ids.slice(Math.min(start, end), Math.max(start, end) + 1));
      } else if (toggle) {
        if (this.selectedIds.has(id2)) this.selectedIds.delete(id2);
        else this.selectedIds.add(id2);
        this.anchorId = id2;
      } else {
        this.selectedIds = /* @__PURE__ */ new Set([id2]);
        this.anchorId = id2;
      }
    }
    async validate(options = {}) {
      const ids = [...this.ids];
      const signal = options.signal || this.controller?.signal;
      const items = await this.resolveSongItems(ids, { signal, onProgress: this.onProgress });
      checkCancelled(signal);
      const map = new Map(items.map((item) => [String(item.id), item]));
      if (ids.some((id2) => !map.has(id2))) throw new Error("\u6B4C\u66F2\u8BE6\u60C5\u4E0D\u5B8C\u6574\uFF0C\u4E0D\u80FD\u786E\u8BA4\u6B64\u5217\u8868");
      this.items = ids.map((id2, index) => ({ ...map.get(id2), originalIndex: index }));
      this.error = null;
      return this.items;
    }
    async transact(action) {
      if (this.busy || this.closed) throw new Error("\u8BF7\u7B49\u5F85\u5F53\u524D\u547D\u4EE4\u5B8C\u6210");
      this.busy = true;
      this.error = null;
      this.controller = new AbortController();
      const before = this.snapshot();
      try {
        await action();
        await this.validate();
        if (this.closed) throw new Error("\u7F16\u8F91\u5668\u5DF2\u5173\u95ED");
        await this.onSave(this.scriptText);
        this.undoStack.push(before);
        if (this.undoStack.length > 100) this.undoStack.shift();
        this.redoStack = [];
      } catch (error) {
        this.restore(before);
        this.error = error.message;
        throw error;
      } finally {
        this.busy = false;
        this.controller = null;
      }
    }
    async apply(command, sourceText) {
      if (command.type === "order") {
        const ids = new Set(command.ids);
        if (command.ids.length !== this.ids.length || ids.size !== this.ids.length || this.ids.some((id2) => !ids.has(id2))) throw new Error("order \u5FC5\u987B\u5305\u542B\u5F53\u524D\u5217\u8868\u4E2D\u6BCF\u9996\u6B4C\u66F2\u4E14\u4EC5\u4E00\u6B21");
        this.ids = [...command.ids];
      } else {
        const plan = createSongPlan(this.ids, this.items);
        const selectedIndex = this.anchorId ? this.ids.indexOf(this.anchorId) : -1;
        let resolved = await this.resolveCommand(command, plan, { signal: this.controller?.signal, onProgress: this.onProgress });
        checkCancelled(this.controller?.signal);
        if (resolved.quality) this.quality = resolved.quality;
        if (resolved.type === "insert" && this.duplicatePolicy === "skip") {
          const seen = new Set(this.ids);
          const ids = resolved.songIds.filter((id2) => {
            if (seen.has(String(id2))) return false;
            seen.add(String(id2));
            return true;
          });
          if (!ids.length) return;
          resolved = { ...resolved, songIds: ids };
        }
        const next = applyCommand(plan, resolved, { position: command.position, selectedIndex });
        if (resolved.type === "insert") {
          const at = next.insertedRange.start;
          this.commands.push(...resolved.songIds.map((id2, index) => `song ${id2} ${at + index}`));
        } else if (command.type === "sort") {
          this.commands.push(next.songIds.length ? `order ${next.songIds.join(" ")}` : "clear");
        } else this.commands.push(sourceText);
        this.ids = next.songIds;
        this.selectedIds = new Set([...this.selectedIds].filter((id2) => this.ids.includes(id2)));
        if (!this.ids.includes(this.anchorId)) this.anchorId = null;
        return;
      }
      this.commands.push(sourceText);
    }
    async execute(text) {
      const command = parseCommandLine(text);
      await this.transact(() => this.apply(command, text.trim()));
    }
    async importFile(text) {
      const commands = parseCommandFile(text);
      await this.transact(async () => {
        this.anchorId = null;
        this.selectedIds.clear();
        for (let index = 0; index < commands.length; index++) {
          checkCancelled(this.controller?.signal);
          const entry = commands[index];
          try {
            if (entry.command.type === "song" && entry.command.position == null) {
              const seen = new Set(this.ids);
              const appended = [];
              for (; index < commands.length; index++) {
                const candidate = commands[index];
                if (candidate.command.type !== "song" || candidate.command.position != null) {
                  index--;
                  break;
                }
                const id2 = candidate.command.id;
                if (seen.has(id2)) {
                  if (this.duplicatePolicy === "skip") continue;
                  throw new Error(`\u6587\u4EF6\u7B2C ${candidate.line} \u884C\uFF1A\u5B58\u5728\u91CD\u590D\u6B4C\u66F2 ${id2}`);
                }
                seen.add(id2);
                appended.push(id2);
              }
              this.ids = [...this.ids, ...appended];
              this.commands.push(...appended.map((id2) => `song ${id2}`));
            } else await this.apply(entry.command, entry.text);
          } catch (error) {
            throw new Error(`\u6587\u4EF6\u7B2C ${entry.line} \u884C\uFF1A${error.message}`);
          }
        }
      });
    }
    async removeSelected() {
      const indexes = this.selectedIndexes.reverse();
      if (!indexes.length) throw new Error("\u8BF7\u5148\u9009\u62E9\u6B4C\u66F2");
      await this.transact(async () => {
        for (const index of indexes) await this.apply(parseCommandLine(`remove ${index + 1}`), `remove ${index + 1}`);
      });
    }
    async moveSelected(target) {
      const selected = this.ids.filter((id2) => this.selectedIds.has(id2));
      if (!selected.length) throw new Error("\u8BF7\u5148\u9009\u62E9\u6B4C\u66F2");
      if (!Number.isSafeInteger(target) || target < 0 || target > this.ids.length) throw new Error("\u76EE\u6807\u4F4D\u7F6E\u8D85\u51FA\u8303\u56F4");
      const anchor = target === 0 ? null : this.ids[target - 1];
      if (this.selectedIds.has(anchor)) throw new Error("\u76EE\u6807\u6B4C\u66F2\u4E0D\u80FD\u662F\u9009\u4E2D\u7684\u6B4C\u66F2");
      const remaining = this.ids.filter((id2) => !this.selectedIds.has(id2));
      const at = anchor === null ? 0 : remaining.indexOf(anchor) + 1;
      const ids = [...remaining.slice(0, at), ...selected, ...remaining.slice(at)];
      await this.execute(`order ${ids.join(" ")}`);
    }
    async sortSelected(text) {
      if (!this.selectedIds.size) return this.execute(text);
      const command = parseCommandLine(text);
      if (command.type !== "sort") throw new Error("\u8BF7\u9009\u62E9\u6392\u5E8F\u547D\u4EE4");
      await this.transact(async () => {
        const ids = this.ids.filter((id2) => this.selectedIds.has(id2));
        const plan = createSongPlan(ids, this.items);
        const resolved = await this.resolveCommand(command, plan, { signal: this.controller?.signal, onProgress: this.onProgress });
        checkCancelled(this.controller?.signal);
        if (resolved.quality) this.quality = resolved.quality;
        const sorted = applyCommand(plan, resolved).songIds;
        let index = 0;
        this.ids = this.ids.map((id2) => this.selectedIds.has(id2) ? sorted[index++] : id2);
        this.commands.push(`order ${this.ids.join(" ")}`);
      });
    }
    async travel(from, to) {
      if (this.busy || !from.length) return;
      const current = this.snapshot();
      const target = from.at(-1);
      this.busy = true;
      try {
        this.restore(target);
        await this.validate();
        await this.onSave(this.scriptText);
        from.pop();
        to.push(current);
      } catch (error) {
        this.restore(current);
        this.error = error.message;
        throw error;
      } finally {
        this.busy = false;
      }
    }
    undo() {
      return this.travel(this.undoStack, this.redoStack);
    }
    redo() {
      return this.travel(this.redoStack, this.undoStack);
    }
    cancel() {
      this.controller?.abort();
    }
    exportSnapshot() {
      return fileText(snapshotCommands(this.ids));
    }
    exportReplay() {
      return fileText(this.commands);
    }
  };

  // src/ui/command-help.js
  function getCommandManualHtml() {
    return `
    <button id="playlist-script-command-manual" type="button" class="ncm-sort-script-manual-button" aria-expanded="false">
      <span aria-hidden="true">?</span> \u547D\u4EE4\u884C\u4F7F\u7528\u5E2E\u52A9
    </button>
    <div id="playlist-script-command-manual-content" class="ncm-sort-script-manual" hidden>
      <div class="ncm-sort-script-manual-title">\u600E\u4E48\u4F7F\u7528</div>
      <p>\u5728\u4E0B\u65B9\u7684\u547D\u4EE4\u8F93\u5165\u6846\u4E2D\u8F93\u5165\u4E00\u6761\u547D\u4EE4\uFF0C\u6309 Enter \u6216\u70B9\u51FB\u56DE\u8F66\u6309\u94AE\u5373\u53EF\u6267\u884C\u3002\u6267\u884C\u7ED3\u679C\u663E\u793A\u5728\u6B4C\u66F2\u5217\u8868\u4E2D\u5E76\u4FDD\u5B58\u4E3A\u8349\u7A3F\uFF1B\u786E\u8BA4\u5199\u56DE\u524D\uFF0C\u53EF\u4EE5\u64A4\u9500\u3001\u91CD\u505A\u3001\u641C\u7D22\u6216\u8C03\u6574\u3002</p>

      <div class="ncm-sort-script-manual-title">\u6DFB\u52A0\u6B4C\u66F2</div>
      <div class="ncm-sort-script-manual-grid">
        <code>song \u6B4C\u66F2ID</code><span>\u6DFB\u52A0\u4E00\u9996\u6B4C\u66F2</span>
        <code>song \u6B4C\u66F2ID \u4F4D\u7F6E</code><span>\u6DFB\u52A0\u5230\u6307\u5B9A\u4F4D\u7F6E</span>
        <code>album \u4E13\u8F91ID</code><span>\u8BFB\u53D6\u4E13\u8F91\u5E76\u6DFB\u52A0\u5176\u4E2D\u7684\u5168\u90E8\u6B4C\u66F2</span>
        <code>album \u4E13\u8F91ID \u4F4D\u7F6E</code><span>\u628A\u4E13\u8F91\u6B4C\u66F2\u6DFB\u52A0\u5230\u6307\u5B9A\u4F4D\u7F6E</span>
      </div>

      <div class="ncm-sort-script-manual-title">\u5220\u9664\u548C\u8C03\u6574\u987A\u5E8F</div>
      <div class="ncm-sort-script-manual-grid">
        <code>remove \u4F4D\u7F6E</code><span>\u5220\u9664\u6307\u5B9A\u4F4D\u7F6E\u7684\u4E00\u9996\u6B4C\u66F2</span>
        <code>remove \u8D77\u59CB\u4F4D\u7F6E \u7ED3\u675F\u4F4D\u7F6E</code><span>\u5220\u9664\u4E00\u6BB5\u6B4C\u66F2</span>
        <code>move \u8D77\u59CB\u4F4D\u7F6E \u7ED3\u675F\u4F4D\u7F6E \u76EE\u6807\u4F4D\u7F6E</code><span>\u79FB\u52A8\u4E00\u6BB5\u6B4C\u66F2\uFF1B\u76EE\u6807\u4E3A 0 \u8868\u793A\u79FB\u5230\u6700\u524D</span>
        <code>swap \u4F4D\u7F6E1 \u4F4D\u7F6E2</code><span>\u4EA4\u6362\u4E24\u9996\u6B4C\u66F2\u7684\u4F4D\u7F6E</span>
        <code>clear</code><span>\u6E05\u7A7A\u5F53\u524D\u7F16\u8F91\u7ED3\u679C</span>
        <code>order ID1 ID2 ...</code><span>\u660E\u786E\u6307\u5B9A\u5F53\u524D\u6240\u6709\u6B4C\u66F2\u7684\u987A\u5E8F\uFF0C\u4E0D\u80FD\u65B0\u589E\u6216\u9057\u6F0F\u6B4C\u66F2</span>
      </div>

      <div class="ncm-sort-script-manual-title">\u6392\u5E8F</div>
      <div class="ncm-sort-script-manual-grid">
        <code>sort title</code><span>\u6309\u6B4C\u66F2\u6807\u9898\u6392\u5E8F\uFF08\u4F7F\u7528\u6807\u9898\u6392\u5E8F\u8BBE\u7F6E\uFF09</span>
        <code>sort date [asc|desc]</code><span>\u6309\u53D1\u884C\u65E5\u671F\u6392\u5E8F\uFF0C\u7701\u7565\u65B9\u5411\u65F6\u4F7F\u7528\u5F53\u524D\u8BBE\u7F6E</span>
        <code>sort artist [name|original] [date|nodate]</code><span>\u6309\u6B4C\u624B\u6392\u5E8F\uFF0C\u53EF\u63A7\u5236\u6B4C\u624B\u5206\u7EC4\u548C\u7EC4\u5185\u65E5\u671F</span>
        <code>sort heat \u6307\u6807 [asc|desc]</code><span>\u6309\u70ED\u5EA6\u6392\u5E8F\uFF1Apopularity\u3001red \u6216 comments</span>
        <code>sort random</code><span>\u968F\u673A\u6253\u4E71\u987A\u5E8F</span>
      </div>
      <p>\u4EFB\u4F55\u6392\u5E8F\u547D\u4EE4\u6700\u540E\u90FD\u53EF\u4EE5\u52A0\u201C\u8D77\u59CB\u4F4D\u7F6E \u7ED3\u675F\u4F4D\u7F6E\u201D\uFF0C\u53EA\u6392\u5E8F\u8FD9\u4E00\u6BB5\u3002\u4F8B\u5982\uFF1A<code>sort title 2 10</code>\u3002</p>

      <div class="ncm-sort-script-manual-title">\u4F4D\u7F6E\u600E\u4E48\u8BA1\u7B97\uFF1F</div>
      <ul>
        <li><strong>\u6DFB\u52A0\u4F4D\u7F6E</strong>\u4ECE 0 \u5F00\u59CB\uFF1A<code>0</code> \u662F\u6700\u524D\u9762\uFF0C<code>1</code> \u662F\u7B2C\u4E00\u9996\u6B4C\u540E\u9762\u3002</li>
        <li><strong>\u5220\u9664\u3001\u79FB\u52A8\u3001\u4EA4\u6362\u548C\u6392\u5E8F</strong>\u4F7F\u7528\u4ECE 1 \u5F00\u59CB\u7684\u6B4C\u66F2\u5E8F\u53F7\uFF0C\u5E76\u4E14\u5305\u542B\u8D77\u70B9\u548C\u7EC8\u70B9\u3002</li>
        <li>\u4E0D\u5199\u6DFB\u52A0\u4F4D\u7F6E\u65F6\uFF0C\u5982\u679C\u9884\u89C8\u4E2D\u4E3B\u52A8\u9009\u4E2D\u4E86\u6B4C\u66F2\uFF0C\u5C31\u4F1A\u63D2\u5165\u5230\u9009\u4E2D\u6B4C\u66F2\u540E\u9762\uFF1B\u6CA1\u6709\u9009\u4E2D\u6B4C\u66F2\u65F6\u6DFB\u52A0\u5230\u672B\u5C3E\u3002</li>
        <li>\u4E0D\u5199\u6392\u5E8F\u8303\u56F4\u65F6\uFF0C\u4F1A\u5BF9\u6574\u4E2A\u6B4C\u5355\u6392\u5E8F\u3002</li>
      </ul>

      <div class="ncm-sort-script-manual-title">\u53EF\u4EE5\u76F4\u63A5\u8BD5\u8BD5</div>
      <pre>song 123
album 456 0
sort date desc
sort heat popularity desc 1 20
move 2 5 0
remove 8 10</pre>
      <p class="ncm-sort-script-manual-note">\u5176\u4E2D\u7684\u6B4C\u66F2 ID \u548C\u4E13\u8F91 ID \u9700\u8981\u66FF\u6362\u6210\u7F51\u6613\u4E91\u97F3\u4E50\u5B9E\u9645\u7684\u6570\u5B57 ID\u3002\u547D\u4EE4\u53EA\u5728\u5F53\u524D\u7F16\u8F91\u7A97\u53E3\u4E2D\u4FEE\u6539\u987A\u5E8F\uFF0C\u6700\u540E\u70B9\u51FB\u201C\u67E5\u770B\u5199\u56DE\u5DEE\u5F02\u201D\u5E76\u786E\u8BA4\u540E\u624D\u4F1A\u5199\u56DE\u6B4C\u5355\u3002</p>
    </div>
  `;
  }
  function bindCommandManual() {
    const manualButton = document.getElementById("playlist-script-command-manual");
    const manual = document.getElementById("playlist-script-command-manual-content");
    manualButton?.addEventListener("click", () => {
      const isOpen = !manual.hidden;
      manual.hidden = isOpen;
      manualButton.setAttribute("aria-expanded", String(!isOpen));
      manualButton.classList.toggle("is-open", !isOpen);
    });
  }

  // src/ui/editor-dialog.js
  function showPlaylistEditor(scriptText, {
    playlistName = "\u5F53\u524D\u6B4C\u5355",
    currentItems = [],
    currentCount = currentItems.length,
    resolveCommand: resolveCommand2,
    resolveSongItems,
    onSave,
    onDiscard,
    onRefresh,
    onReload,
    onReloadAccepted,
    warning = "",
    missingDatePosition = "last",
    onMissingDateChange
  } = {}) {
    const model = new PlaylistEditorModel(scriptText, { resolveCommand: resolveCommand2, resolveSongItems, onSave });
    let render = () => {
    };
    let initialized = false;
    let refreshing = false;
    let actionPending = false;
    let actionController = null;
    let error = "";
    let page = 0;
    let filter = "";
    const pageSize = 100;
    return Swal.fire({
      title: "\u6B4C\u5355\u7F16\u8F91\u5668",
      html: `<div class="ncm-sort-script-editor">
      ${getCommandManualHtml()}
      <p id="playlist-current-summary">${escapeHtml(playlistName)} \xB7 \u5F53\u524D\u6B4C\u5355 ${currentCount} \u9996</p>
      ${warning ? `<p class="ncm-sort-script-warning">${escapeHtml(warning)}</p>` : ""}
      <div class="ncm-editor-toolbar">
        <button id="playlist-undo" type="button">\u64A4\u9500</button><button id="playlist-redo" type="button">\u91CD\u505A</button>
        <button id="playlist-refresh" type="button">\u5237\u65B0\u6B4C\u66F2\u6570\u636E</button>
        <button id="playlist-reload" type="button">\u8F7D\u5165\u5F53\u524D\u6B4C\u5355</button>
        <button id="playlist-cancel-command" type="button" disabled>\u53D6\u6D88\u5F53\u524D\u547D\u4EE4</button><span id="playlist-draft-status" role="status"></span>
      </div>
      <div class="ncm-editor-toolbar">
        <input id="playlist-search" type="search" placeholder="\u641C\u7D22\u6B4C\u540D\u3001\u6B4C\u624B\u3001\u4E13\u8F91\u6216 ID" aria-label="\u641C\u7D22\u6B4C\u66F2">
        <input id="playlist-jump" type="number" min="1" placeholder="\u6B4C\u66F2\u5E8F\u53F7" aria-label="\u8DF3\u8F6C\u5E8F\u53F7">
        <button id="playlist-jump-button" type="button">\u8DF3\u8F6C</button>
      </div>
      <div id="playlist-script-live-summary" class="ncm-sort-script-live-summary" role="status"></div>
      <div id="playlist-data-quality" role="status"></div>
      <div id="playlist-editor-error" role="alert" class="ncm-sort-script-warning"></div>
      <p class="ncm-sort-help">\u70B9\u51FB\u6B4C\u66F2\u8BBE\u7F6E\u63D2\u5165\u4F4D\u7F6E\uFF1B\u52FE\u9009\u53EF\u591A\u9009\u3002\u6392\u5E8F\u6240\u9009\u53EA\u8C03\u6574\u9009\u4E2D\u6B4C\u66F2\u5360\u636E\u7684\u4F4D\u7F6E\u3002</p>
      <div class="ncm-editor-toolbar">
        <button id="playlist-select-page" type="button">\u9009\u62E9\u672C\u9875</button><button id="playlist-clear-selection" type="button">\u53D6\u6D88\u9009\u62E9</button>
        <button id="playlist-remove-selected" type="button">\u5220\u9664\u6240\u9009</button>
        <input id="playlist-move-target" type="number" min="0" placeholder="\u79FB\u5230\u5E8F\u53F7\u4E4B\u540E\uFF0C0 \u4E3A\u6700\u524D" aria-label="\u79FB\u52A8\u76EE\u6807">
        <button id="playlist-move-selected" type="button">\u79FB\u52A8\u6240\u9009</button>
        <select id="playlist-sort-type" aria-label="\u6392\u5E8F\u65B9\u5F0F"><option value="title">\u6807\u9898</option><option value="date">\u65E5\u671F</option><option value="artist">\u6B4C\u624B</option><option value="heat popularity">\u70ED\u5EA6</option><option value="random">\u968F\u673A</option></select>
        <button id="playlist-sort-selected" type="button">\u6392\u5E8F\u5168\u90E8</button>
      </div>
      <div class="ncm-editor-toolbar ncm-editor-sort-options">
        <label for="playlist-missing-position">\u7F3A\u5931\u53D1\u884C\u65E5\u671F</label>
        <select id="playlist-missing-position"><option value="last" ${missingDatePosition !== "first" ? "selected" : ""}>\u653E\u5728\u6700\u540E</option><option value="first" ${missingDatePosition === "first" ? "selected" : ""}>\u653E\u5728\u6700\u524D</option></select>
        <small>\u65E5\u671F\u6392\u5E8F\u4E0E\u6B4C\u624B\u5185\u65E5\u671F\u6392\u5E8F\u5171\u7528\uFF1B\u4FEE\u6539\u540E\u9700\u91CD\u65B0\u6392\u5E8F\u3002</small>
      </div>
      <div id="playlist-script-live-preview" class="ncm-sort-script-live-preview" role="listbox" aria-multiselectable="true"></div>
      <div class="ncm-editor-toolbar"><button id="playlist-prev" type="button">\u4E0A\u4E00\u9875</button><span id="playlist-page-status"></span><button id="playlist-next" type="button">\u4E0B\u4E00\u9875</button></div>
      <label>\u91CD\u590D\u6B4C\u66F2\u5904\u7406 <select id="playlist-duplicate-policy"><option value="reject">\u62A5\u9519\u5E76\u4FDD\u7559\u539F\u7ED3\u679C</option><option value="skip">\u8DF3\u8FC7\u5DF2\u5B58\u5728\u6B4C\u66F2</option></select></label>
      <div class="ncm-sort-script-command-line">
        <div class="ncm-sort-script-command-heading"><span>\u547D\u4EE4\u884C</span>
          <div class="ncm-sort-script-command-actions">
            <button id="playlist-script-upload" type="button">\u4E0A\u4F20 .nplc</button>
            <button id="playlist-script-download" type="button">\u4E0B\u8F7D\u5B8C\u6574\u7ED3\u679C</button>
            <button id="playlist-replay-download" type="button">\u4E0B\u8F7D\u53EF\u91CD\u653E\u547D\u4EE4</button>
          </div>
        </div>
        <div class="ncm-sort-script-command-input-row">
          <input id="playlist-script-command-input" type="text" disabled aria-label="\u6B4C\u5355\u547D\u4EE4" class="ncm-sort-script-command-input" placeholder="\u4F8B\u5982\uFF1Asong 123 \u6216 sort title" autocomplete="off">
          <button id="playlist-script-command-append" type="button" aria-label="\u6267\u884C\u547D\u4EE4">\u21B5</button>
        </div>
        <input id="playlist-script-file-input" type="file" accept=".nplc,text/plain" hidden>
      </div>
    </div>`,
      showConfirmButton: true,
      showCancelButton: true,
      showDenyButton: true,
      denyButtonText: "\u5173\u95ED\u4F46\u4E0D\u4FDD\u5B58",
      confirmButtonText: "\u67E5\u770B\u5199\u56DE\u5DEE\u5F02",
      cancelButtonText: "\u4FDD\u5B58\u8349\u7A3F\u5E76\u5173\u95ED",
      focusConfirm: false,
      customClass: { ...swalClasses, denyButton: "ncm-sort-cancel", popup: "ncm-sort-popup ncm-sort-script-popup" },
      allowOutsideClick: () => !model.busy && !refreshing && !actionPending && initialized,
      allowEscapeKey: () => !model.busy && !refreshing && !actionPending && initialized,
      didOpen: () => {
        bindCommandManual();
        const get = (id2) => document.getElementById(id2);
        const preview = get("playlist-script-live-preview");
        const input = get("playlist-script-command-input");
        const actionIds = [
          "playlist-undo",
          "playlist-redo",
          "playlist-refresh",
          "playlist-reload",
          "playlist-remove-selected",
          "playlist-move-selected",
          "playlist-sort-selected",
          "playlist-script-command-append",
          "playlist-script-upload",
          "playlist-script-download",
          "playlist-replay-download",
          "playlist-select-page",
          "playlist-clear-selection",
          "playlist-jump-button"
        ];
        const filtered = () => {
          const map = new Map(model.items.map((item) => [String(item.id), item]));
          return model.ids.map((id2, index) => ({ ...map.get(id2), id: id2, index })).filter((item) => !filter || [item.title, item.artist, item.album, item.id].some((text) => String(text || "").toLocaleLowerCase().includes(filter)));
        };
        render = () => {
          if (model.closed) return;
          const busy = model.busy || refreshing || actionPending || !initialized;
          get("playlist-current-summary").textContent = `${playlistName} \xB7 \u5F53\u524D\u6B4C\u5355 ${currentCount} \u9996`;
          const diff = getPlaylistScriptDiff(currentItems.map((item) => item.id), model.ids);
          const rows = filtered();
          page = Math.min(page, Math.max(0, Math.ceil(rows.length / pageSize) - 1));
          const visible = rows.slice(page * pageSize, (page + 1) * pageSize);
          preview.innerHTML = !rows.length ? `<p class="ncm-empty-state">${filter ? "\u6CA1\u6709\u5339\u914D\u7684\u6B4C\u66F2\uFF0C\u8BF7\u66F4\u6362\u5173\u952E\u8BCD\u3002" : "\u5F53\u524D\u7ED3\u679C\u4E3A\u7A7A\u3002\u53EF\u8F93\u5165 song \u6B4C\u66F2ID\uFF0C\u6216\u4E0A\u4F20 .nplc \u6587\u4EF6\u6DFB\u52A0\u6B4C\u66F2\u3002"}</p>` : `<ol class="ncm-editor-song-list">${visible.map((item) => {
            const selected = model.selectedIds.has(item.id);
            return `<li data-source-line="${item.index + 1}" data-song-id="${item.id}" class="ncm-sort-script-preview-group ${selected ? "is-selected" : ""}" tabindex="0" role="option" aria-selected="${selected}" aria-label="\u9009\u62E9\u6B4C\u66F2 ${item.index + 1}">
            <div class="ncm-sort-script-preview-row"><input type="checkbox" data-select="${item.id}" aria-label="\u9009\u62E9\u7B2C ${item.index + 1} \u9996" ${selected ? "checked" : ""}>
            <strong class="ncm-editor-index">${item.index + 1}</strong><span class="ncm-sort-script-preview-details"><span>${escapeHtml(item.title || `\u6B4C\u66F2 ${item.id}`)}</span><small>${escapeHtml([item.artist, item.album].filter(Boolean).join(" \xB7 "))}</small></span><code>${item.id}</code></div></li>`;
          }).join("")}</ol>`;
          get("playlist-script-live-summary").textContent = `\u76EE\u6807 ${model.ids.length} \u9996 \xB7 \u65B0\u589E ${diff.addedIds.length} \xB7 \u79FB\u9664 ${diff.removedIds.length} \xB7 \u5DF2\u9009 ${model.selectedIds.size} \xB7 \u63D2\u5165\u4F4D\u7F6E\uFF1A${model.anchorId && model.ids.includes(model.anchorId) ? `\u7B2C ${model.ids.indexOf(model.anchorId) + 1} \u9996\u4E4B\u540E` : "\u672B\u5C3E"}`;
          get("playlist-editor-error").textContent = error || model.error || "";
          get("playlist-data-quality").textContent = model.quality;
          get("playlist-cancel-command").disabled = !model.controller && !actionController;
          get("playlist-duplicate-policy").disabled = busy;
          get("playlist-missing-position").disabled = busy || !onMissingDateChange;
          get("playlist-page-status").textContent = `${page + 1} / ${Math.max(1, Math.ceil(rows.length / pageSize))} \u9875 \xB7 \u5339\u914D ${rows.length} \u9996`;
          get("playlist-prev").disabled = page === 0;
          get("playlist-next").disabled = (page + 1) * pageSize >= rows.length;
          for (const id2 of actionIds) get(id2).disabled = busy;
          input.disabled = busy;
          get("playlist-undo").disabled = busy || !model.undoStack.length;
          get("playlist-redo").disabled = busy || !model.redoStack.length;
          get("playlist-remove-selected").disabled = busy || !model.selectedIds.size;
          get("playlist-move-selected").disabled = busy || !model.selectedIds.size;
          get("playlist-clear-selection").disabled = busy || !model.selectedIds.size && !model.anchorId;
          get("playlist-select-page").disabled = busy || !visible.length;
          get("playlist-sort-selected").disabled = busy || !model.ids.length;
          get("playlist-sort-selected").textContent = model.selectedIds.size ? `\u6392\u5E8F\u6240\u9009\uFF08${model.selectedIds.size} \u9996\uFF09` : `\u6392\u5E8F\u5168\u90E8\uFF08${model.ids.length} \u9996\uFF09`;
          get("playlist-refresh").disabled = busy || !onRefresh;
          get("playlist-reload").disabled = busy || !onReload;
          const confirm = Swal.getConfirmButton?.() || document.getElementById("test-confirm");
          const cancel = Swal.getCancelButton?.() || document.getElementById("test-cancel");
          if (confirm) confirm.disabled = busy || Boolean(error || model.error);
          if (cancel) {
            cancel.disabled = busy;
            cancel.textContent = error || model.error ? "\u5173\u95ED\uFF08\u4FDD\u7559\u5DF2\u4FDD\u5B58\u8349\u7A3F\uFF09" : "\u4FDD\u5B58\u8349\u7A3F\u5E76\u5173\u95ED";
          }
          const discard = Swal.getDenyButton?.();
          if (discard) discard.disabled = busy;
          get("playlist-draft-status").textContent = busy ? "\u6B63\u5728\u5904\u7406\u2026" : error || model.error ? "\u8BF7\u5904\u7406\u9519\u8BEF" : "\u8349\u7A3F\u5DF2\u4FDD\u5B58";
        };
        model.onProgress = (progress) => {
          const node = get("playlist-draft-status");
          if (node) node.textContent = `\u6B63\u5728\u5904\u7406 ${progress.completed ?? ""}/${progress.total ?? ""}`;
        };
        get("playlist-cancel-command").addEventListener("click", () => {
          model.cancel();
          actionController?.abort();
        });
        get("playlist-duplicate-policy").addEventListener("change", (event) => {
          model.duplicatePolicy = event.target.value;
        });
        const run = async (action) => {
          if (model.busy || refreshing || actionPending || !initialized) return;
          error = "";
          actionPending = true;
          actionController = new AbortController();
          try {
            const pending = action();
            render();
            await pending;
          } catch (caught) {
            error = caught.message || String(caught);
          } finally {
            actionPending = false;
            actionController = null;
            render();
            if (!model.closed) input.focus();
          }
        };
        const bind = (id2, action) => get(id2).addEventListener("click", () => run(action));
        bind("playlist-script-command-append", async () => {
          await model.execute(input.value);
          input.value = "";
        });
        input.addEventListener("keydown", (event) => {
          if (event.key === "Enter" && !event.isComposing) {
            event.preventDefault();
            run(async () => {
              await model.execute(input.value);
              input.value = "";
            });
          }
        });
        get("playlist-missing-position").addEventListener("change", () => run(async () => {
          const selected = get("playlist-missing-position").value;
          try {
            await onMissingDateChange(selected);
            missingDatePosition = selected;
            model.quality = "";
          } catch (caught) {
            get("playlist-missing-position").value = missingDatePosition;
            throw caught;
          }
        }));
        bind("playlist-undo", () => model.undo());
        bind("playlist-redo", () => model.redo());
        bind("playlist-remove-selected", () => model.removeSelected());
        bind("playlist-move-selected", () => model.moveSelected(parseIntegerInput(get("playlist-move-target").value)));
        bind("playlist-sort-selected", () => model.sortSelected(`sort ${get("playlist-sort-type").value}`));
        bind("playlist-refresh", async () => {
          refreshing = true;
          try {
            await onRefresh();
            await model.validate({ signal: actionController.signal });
          } finally {
            refreshing = false;
          }
        });
        bind("playlist-reload", async () => {
          refreshing = true;
          try {
            const snapshot = await onReload({ signal: actionController.signal, onProgress: model.onProgress });
            const ids = Array.isArray(snapshot) ? snapshot : snapshot.originalSongIds;
            if (actionController.signal.aborted) throw new Error("\u4EFB\u52A1\u5DF2\u53D6\u6D88");
            await model.importFile(`# ncm-playlist-command: 2
clear
${ids.map((id2) => `song ${id2}`).join("\n")}`);
            if (!Array.isArray(snapshot)) {
              currentItems = snapshot.items;
              currentCount = ids.length;
              playlistName = snapshot.playlist.name;
            }
            await onReloadAccepted?.(snapshot);
          } finally {
            refreshing = false;
          }
        });
        get("playlist-search").addEventListener("input", (event) => {
          filter = event.target.value.toLocaleLowerCase().trim();
          page = 0;
          render();
        });
        get("playlist-jump-button").addEventListener("click", () => {
          try {
            const index = parseIntegerInput(get("playlist-jump").value, { minimum: 1 }) - 1;
            if (index >= model.ids.length) throw new Error("\u6B4C\u66F2\u5E8F\u53F7\u8D85\u51FA\u8303\u56F4");
            filter = "";
            get("playlist-search").value = "";
            page = Math.floor(index / pageSize);
            model.select(model.ids[index]);
            error = "";
            render();
            preview.querySelector(`[data-source-line="${index + 1}"]`)?.scrollIntoView({ block: "nearest" });
          } catch (caught) {
            error = caught.message;
            render();
          }
        });
        get("playlist-prev").addEventListener("click", () => {
          page--;
          render();
          preview.scrollTop = 0;
        });
        get("playlist-next").addEventListener("click", () => {
          page++;
          render();
          preview.scrollTop = 0;
        });
        get("playlist-select-page").addEventListener("click", () => {
          for (const item of filtered().slice(page * pageSize, (page + 1) * pageSize)) model.selectedIds.add(item.id);
          render();
        });
        get("playlist-clear-selection").addEventListener("click", () => {
          model.selectedIds.clear();
          model.anchorId = null;
          render();
        });
        preview.addEventListener("click", (event) => {
          const row = event.target.closest("[data-song-id]");
          if (!row || model.busy || actionPending || refreshing) return;
          model.select(row.dataset.songId, { toggle: Boolean(event.target.dataset.select) || event.metaKey || event.ctrlKey, range: event.shiftKey });
          render();
        });
        preview.addEventListener("keydown", (event) => {
          if (!["Enter", " "].includes(event.key)) return;
          const row = event.target.closest("[data-song-id]");
          if (!row || model.busy || actionPending || refreshing || event.target.matches("input")) return;
          event.preventDefault();
          model.select(row.dataset.songId, { toggle: event.metaKey || event.ctrlKey, range: event.shiftKey });
          render();
          preview.querySelector(`[data-song-id="${row.dataset.songId}"]`)?.focus();
        });
        get("playlist-script-upload").addEventListener("click", () => get("playlist-script-file-input").click());
        get("playlist-script-file-input").addEventListener("change", (event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) run(async () => {
            if (file.size > 10 * 1024 * 1024) throw new Error("\u547D\u4EE4\u6587\u4EF6\u8D85\u8FC7 10 MB");
            const text = await file.text();
            if (actionController.signal.aborted) throw new Error("\u4EFB\u52A1\u5DF2\u53D6\u6D88");
            await model.importFile(text);
          });
        });
        get("playlist-script-download").addEventListener("click", () => downloadText(`${playlistName}.nplc`, model.exportSnapshot()));
        get("playlist-replay-download").addEventListener("click", () => downloadText(`${playlistName}-\u547D\u4EE4.nplc`, model.exportReplay()));
        render();
        model.validate().then(() => {
          if (!model.closed) return model.onSave(model.scriptText);
        }).catch((caught) => {
          error = caught.message;
        }).finally(() => {
          initialized = true;
          render();
        });
      },
      preDeny: async () => {
        if (!initialized || model.busy || refreshing || actionPending) return false;
        refreshing = true;
        render();
        try {
          await onDiscard?.();
          return true;
        } catch (caught) {
          error = caught.message;
          Swal.showValidationMessage(error);
          return false;
        } finally {
          refreshing = false;
          render();
        }
      },
      preConfirm: async () => {
        if (!initialized || model.busy || refreshing || actionPending) {
          Swal.showValidationMessage("\u8BF7\u7B49\u5F85\u5F53\u524D\u4EFB\u52A1\u5B8C\u6210");
          return false;
        }
        if (error || model.error) {
          Swal.showValidationMessage(error || model.error);
          return false;
        }
        refreshing = true;
        render();
        try {
          await model.validate();
          await model.onSave(model.scriptText);
          return { scriptText: model.scriptText };
        } catch (caught) {
          error = caught.message;
          Swal.showValidationMessage(error);
          return false;
        } finally {
          refreshing = false;
          render();
        }
      },
      willClose: () => {
        model.closed = true;
        model.cancel();
        actionController?.abort();
      }
    });
  }

  // src/ui/dialogs.js
  function getVisibleTextCategories(categoryIds) {
    const requestedIds = Array.isArray(categoryIds) ? new Set(categoryIds) : new Set(TITLE_CATEGORIES.map((category) => category.id));
    const categories = TITLE_CATEGORIES.filter((category) => requestedIds.has(category.id));
    return categories.length ? categories : [TITLE_CATEGORIES.find((category) => category.id === "other")];
  }
  function orderTitleCategories(categories, savedOrder) {
    const visibleIds = new Set(categories.map((category) => category.id));
    const ordered = [];
    for (const categoryId of savedOrder) {
      const category = categories.find((item) => item.id === categoryId);
      if (visibleIds.has(categoryId) && category && !ordered.includes(category)) {
        ordered.push(category);
      }
    }
    for (const category of categories) {
      if (!ordered.includes(category)) ordered.push(category);
    }
    return ordered;
  }
  function createTitleCategoryList(categories) {
    return categories.map((category, index) => `
    <li class="ncm-sort-priority-item" data-category="${category.id}">
      <span class="ncm-sort-priority-name">
        <span class="ncm-sort-priority-index">${index + 1}</span>
        ${category.label}
      </span>
      <span class="ncm-sort-priority-actions">
        ${createDragHandle()}
      </span>
    </li>
  `).join("");
  }
  function readTextSortConfig(prefix, fallbackCategoryOrder = []) {
    const list = document.getElementById(`${prefix}-priority-list`);
    const directStringCompare = document.getElementById(`${prefix}-direct-compare`).checked;
    const chineseSort = document.getElementById(`${prefix}-chinese-sort`).value;
    const visibleOrder = [...list.querySelectorAll("[data-category]")].map((item) => item.dataset.category);
    return {
      directStringCompare,
      categoryOrder: mergeVisibleOrder(fallbackCategoryOrder, visibleOrder),
      chineseSort
    };
  }
  function readTitleSortConfig(savedConfig) {
    return readTextSortConfig("title", savedConfig.categoryOrder);
  }
  function setPriorityDisabled(disabled, prefix = "title") {
    const fieldset = document.getElementById(`${prefix}-category-priority`);
    fieldset.disabled = disabled;
    fieldset.classList.toggle("is-disabled", disabled);
    fieldset.querySelectorAll(".ncm-sort-priority-item").forEach((item) => {
      item.querySelector(".ncm-sort-drag-handle")?.setAttribute("aria-disabled", String(disabled));
    });
  }
  function readDateSortConfig(prefix = "date") {
    const selectedOrder = document.querySelector(`[data-${prefix}-order].is-selected`);
    return {
      descending: selectedOrder?.dataset.descending !== "false",
      missingDatePosition: document.getElementById(`${prefix}-missing-position`).value,
      sortAlbumsByName: document.getElementById(`${prefix}-sort-albums`).checked,
      sortAlbumTracks: document.getElementById(`${prefix}-sort-tracks`).checked
    };
  }
  function readHeatSortConfig() {
    const selected = document.querySelector("[data-heat-sort].is-selected");
    return {
      metric: selected?.dataset.metric || HEAT_SORT_METRICS[0].id,
      descending: selected?.dataset.descending !== "false"
    };
  }
  function setDateTrackSortDisabled(disabled, prefix = "date") {
    const input = document.getElementById(`${prefix}-sort-tracks`);
    const row = document.getElementById(`${prefix}-sort-tracks-row`);
    input.disabled = disabled;
    if (disabled) input.checked = false;
    row.classList.toggle("is-disabled", disabled);
  }
  function readArtistSortConfig(textCategoryOrder) {
    return {
      sortArtistsByName: document.getElementById("artist-sort-name").checked,
      sortSameArtistByDate: document.getElementById("artist-sort-date").checked,
      textSortConfig: readTextSortConfig("artist", textCategoryOrder),
      dateSortConfig: readDateSortConfig("artist-date")
    };
  }
  async function showTitleSortDialog(categoryIds) {
    let dispose;
    const savedConfig = await loadTitleSortConfig();
    const visibleCategories = getVisibleTextCategories(categoryIds);
    const categories = orderTitleCategories(visibleCategories, savedConfig.categoryOrder);
    const categoryNames = categories.map((category) => category.label).join("\u3001");
    return Swal.fire({
      title: "\u6309\u6807\u9898\u6392\u5E8F",
      html: `
      <div class="ncm-sort-title-settings">
        <div class="ncm-sort-intro">
          <p>\u9009\u62E9\u6807\u9898\u6392\u5E8F\u65B9\u5F0F</p>
          <p class="ncm-sort-help">\u4ECE\u5DE6\u5230\u53F3\u9010\u4E2A\u5B57\u7B26\u6BD4\u8F83</p>
          <p class="ncm-sort-detected">\u5F53\u524D\u6807\u9898\uFF1A${categories.length} \u7C7B\uFF08${categoryNames}\uFF09</p>
        </div>

        <label class="ncm-sort-switch-row">
          <input id="title-direct-compare" type="checkbox" ${savedConfig.directStringCompare ? "checked" : ""}>
          <span class="ncm-sort-switch" aria-hidden="true"></span>
          <span>
            <span class="ncm-sort-switch-label">\u4F7F\u7528\u76F4\u63A5\u5B57\u7B26\u4E32\u6BD4\u8F83</span>
            <span class="ncm-sort-switch-help">\u5F00\u542F\u540E\u4E0D\u4F7F\u7528\u4E0B\u9762\u7684\u5B57\u7B26\u7C7B\u522B\u4F18\u5148\u7EA7\u3002</span>
          </span>
        </label>

        <fieldset id="title-category-priority" class="ncm-sort-priority-panel">
          <legend>\u6587\u5B57\u4F53\u7CFB\u4F18\u5148\u7EA7</legend>
          <ol id="title-priority-list" class="ncm-sort-priority-list">
            ${createTitleCategoryList(categories)}
          </ol>
          <label class="ncm-sort-select-row">
            <span class="ncm-sort-label">\u6C49\u5B57\u6392\u5E8F\u65B9\u5F0F\uFF1A</span>
            <select id="title-chinese-sort" class="ncm-sort-select">
              ${TITLE_CHINESE_SORTS.map((sort) => `
                <option value="${sort.id}" ${sort.id === savedConfig.chineseSort ? "selected" : ""}>
                  ${sort.label}
                </option>
              `).join("")}
            </select>
          </label>
        </fieldset>
      </div>
    `,
      showCancelButton: true,
      confirmButtonText: "\u5F00\u59CB\u6392\u5E8F",
      cancelButtonText: "\u53D6\u6D88",
      focusConfirm: false,
      customClass: swalClasses,
      didOpen: () => {
        const directCompare = document.getElementById("title-direct-compare");
        const list = document.querySelector(".ncm-sort-priority-list");
        directCompare.addEventListener("change", () => {
          setPriorityDisabled(directCompare.checked);
        });
        dispose = bindSortableList(list);
        setPriorityDisabled(directCompare.checked);
      },
      willClose: () => dispose?.(),
      preConfirm: () => readTitleSortConfig(savedConfig)
    });
  }
  async function showDateSortDialog() {
    const savedConfig = await loadDateSortSettings();
    return Swal.fire({
      title: "\u6309\u53D1\u884C\u65E5\u671F\u6392\u5E8F",
      html: `
      <div class="ncm-sort-intro">
        <p>\u9009\u62E9\u53D1\u884C\u65E5\u671F\u6392\u5E8F\u65B9\u5F0F</p>
      </div>
      <div class="ncm-sort-date-order">
        <div class="ncm-sort-choice-list">
          <button type="button" class="ncm-sort-choice-button ${savedConfig.descending ? "is-selected" : ""}" data-date-order data-descending="true" aria-pressed="${savedConfig.descending}">\u4ECE\u65B0\u5230\u65E7\uFF08\u5012\u5E8F\uFF09</button>
          <button type="button" class="ncm-sort-choice-button ${savedConfig.descending ? "" : "is-selected"}" data-date-order data-descending="false" aria-pressed="${!savedConfig.descending}">\u4ECE\u65E7\u5230\u65B0\uFF08\u987A\u5E8F\uFF09</button>
        </div>
      </div>
      <div class="ncm-sort-date-settings">
        <label class="ncm-sort-select-row" for="date-missing-position">
          <span class="ncm-sort-label">\u7F3A\u5931\u53D1\u884C\u65E5\u671F\u7684\u6B4C\u66F2</span>
          <select id="date-missing-position" class="ncm-sort-select">
            <option value="last" ${savedConfig.missingDatePosition !== "first" ? "selected" : ""}>\u653E\u5728\u6700\u540E</option>
            <option value="first" ${savedConfig.missingDatePosition === "first" ? "selected" : ""}>\u653E\u5728\u6700\u524D</option>
          </select>
        </label>
        <p class="ncm-sort-help">\u4E0D\u53D7\u65E5\u671F\u5347\u5E8F\uFF0F\u964D\u5E8F\u5F71\u54CD\uFF1B\u4E0E\u7F16\u8F91\u5668\u5171\u4EAB\u6B64\u8BBE\u7F6E\u3002</p>
        <label class="ncm-sort-switch-row">
          <input id="date-sort-albums" type="checkbox" ${savedConfig.sortAlbumsByName ? "checked" : ""}>
          <span class="ncm-sort-switch" aria-hidden="true"></span>
          <span>
            <span class="ncm-sort-switch-label">\u4E0D\u540C\u4E13\u8F91\u6309\u4E13\u8F91\u540D\u79F0\u6392\u5E8F</span>
            <span class="ncm-sort-switch-help">\u5C06\u540C\u4E00\u53D1\u884C\u65E5\u671F\u4E0B\u7684\u6B4C\u66F2\u6309\u4E13\u8F91\u540D\u79F0\u805A\u62E2\u3002</span>
          </span>
        </label>
        <label id="date-sort-tracks-row" class="ncm-sort-switch-row ${savedConfig.sortAlbumsByName ? "" : "is-disabled"}">
          <input id="date-sort-tracks" type="checkbox" ${savedConfig.sortAlbumTracks ? "checked" : ""} ${savedConfig.sortAlbumsByName ? "" : "disabled"}>
          <span class="ncm-sort-switch" aria-hidden="true"></span>
          <span>
            <span class="ncm-sort-switch-label">\u540C\u4E00\u4E13\u8F91\u6309\u4E13\u8F91\u5185\u6B4C\u66F2\u987A\u5E8F\u6392\u5E8F</span>
            <span class="ncm-sort-switch-help">\u9700\u8981\u5148\u5F00\u542F\u4E0A\u9762\u7684\u4E13\u8F91\u540D\u79F0\u6392\u5E8F\u3002</span>
          </span>
        </label>
      </div>
    `,
      showConfirmButton: true,
      showCancelButton: true,
      confirmButtonText: "\u5F00\u59CB\u6392\u5E8F",
      cancelButtonText: "\u53D6\u6D88",
      customClass: swalClasses,
      didOpen: () => {
        const orderButtons = [...document.querySelectorAll("[data-date-order]")];
        const albumSort = document.getElementById("date-sort-albums");
        orderButtons.forEach((button) => {
          button.addEventListener("click", () => {
            orderButtons.forEach((item) => {
              const selected = item === button;
              item.classList.toggle("is-selected", selected);
              item.setAttribute("aria-pressed", String(selected));
            });
          });
        });
        albumSort.addEventListener("change", () => {
          setDateTrackSortDisabled(!albumSort.checked);
        });
        setDateTrackSortDisabled(!albumSort.checked);
      },
      preConfirm: () => readDateSortConfig()
    });
  }
  async function showArtistSortDialog(categoryIds, savedSettings) {
    let dispose;
    const artistConfig = savedSettings || await loadArtistSortSettings();
    const textConfig = await loadTitleSortConfig();
    const dateConfig = await loadDateSortSettings();
    const visibleCategories = getVisibleTextCategories(categoryIds);
    const categories = orderTitleCategories(visibleCategories, textConfig.categoryOrder);
    const categoryNames = categories.map((category) => category.label).join("\u3001");
    return Swal.fire({
      title: "\u6309\u6B4C\u624B\u6392\u5E8F",
      html: `
      <div class="ncm-sort-intro">
        <p>\u9009\u62E9\u6B4C\u624B\u6392\u5E8F\u65B9\u5F0F</p>
        <p class="ncm-sort-help">\u4ECE\u5DE6\u5230\u53F3\u9010\u4E2A\u5B57\u7B26\u6BD4\u8F83</p>
        <p class="ncm-sort-detected">\u5F53\u524D\u6B4C\u624B\u540D\u79F0\uFF1A${categories.length} \u7C7B\uFF08${categoryNames}\uFF09</p>
      </div>
      <div id="artist-text-settings" class="ncm-sort-priority-panel">
        <label class="ncm-sort-switch-row">
          <input id="artist-direct-compare" type="checkbox" ${textConfig.directStringCompare ? "checked" : ""}>
          <span class="ncm-sort-switch" aria-hidden="true"></span>
          <span>
            <span class="ncm-sort-switch-label">\u4F7F\u7528\u76F4\u63A5\u5B57\u7B26\u4E32\u6BD4\u8F83</span>
            <span class="ncm-sort-switch-help">\u5F00\u542F\u540E\u4E0D\u4F7F\u7528\u4E0B\u9762\u7684\u6587\u5B57\u4F53\u7CFB\u4F18\u5148\u7EA7\u3002</span>
          </span>
        </label>
        <fieldset id="artist-category-priority" class="ncm-sort-priority-panel">
          <legend>\u6587\u5B57\u4F53\u7CFB\u4F18\u5148\u7EA7</legend>
          <ol id="artist-priority-list" class="ncm-sort-priority-list">
            ${createTitleCategoryList(categories)}
          </ol>
          <label class="ncm-sort-select-row">
            <span class="ncm-sort-label">\u6C49\u5B57\u6392\u5E8F\u65B9\u5F0F\uFF1A</span>
            <select id="artist-chinese-sort" class="ncm-sort-select">
              ${TITLE_CHINESE_SORTS.map((sort) => `
                <option value="${sort.id}" ${sort.id === textConfig.chineseSort ? "selected" : ""}>
                  ${sort.label}
                </option>
              `).join("")}
            </select>
          </label>
        </fieldset>
      </div>
      <div class="ncm-sort-date-settings">
        <label class="ncm-sort-switch-row">
          <input id="artist-sort-name" type="checkbox" ${artistConfig.sortArtistsByName ? "checked" : ""}>
          <span class="ncm-sort-switch" aria-hidden="true"></span>
          <span>
            <span class="ncm-sort-switch-label">\u6309\u6B4C\u624B\u540D\u79F0\u6392\u5E8F</span>
            <span class="ncm-sort-switch-help">\u5173\u95ED\u540E\u6B4C\u624B\u5206\u7EC4\u6309\u7167\u539F\u6B4C\u5355\u4E2D\u9996\u6B21\u51FA\u73B0\u7684\u987A\u5E8F\u6392\u5217\u3002</span>
          </span>
        </label>
        <label class="ncm-sort-switch-row">
          <input id="artist-sort-date" type="checkbox" ${artistConfig.sortSameArtistByDate ? "checked" : ""}>
          <span class="ncm-sort-switch" aria-hidden="true"></span>
          <span>
            <span class="ncm-sort-switch-label">\u540C\u4E00\u6B4C\u624B\u6309\u53D1\u884C\u65F6\u95F4\u6392\u5E8F</span>
            <span class="ncm-sort-switch-help">\u5173\u95ED\u540E\u4FDD\u6301\u540C\u4E00\u6B4C\u624B\u7684\u539F\u6B4C\u5355\u76F8\u5BF9\u987A\u5E8F\u3002</span>
          </span>
        </label>
      </div>
      <div id="artist-date-settings" class="ncm-sort-conditional ${artistConfig.sortSameArtistByDate ? "" : "is-hidden"}">
        <div class="ncm-sort-date-order">
          <p class="ncm-sort-help">\u540C\u4E00\u6B4C\u624B\u5185\u6309\u53D1\u884C\u65E5\u671F\u6392\u5E8F\u65F6\uFF0C\u4F7F\u7528\u4E0B\u9762\u7684\u53D1\u884C\u65E5\u671F\u89C4\u5219</p>
          <div class="ncm-sort-choice-list">
            <button type="button" class="ncm-sort-choice-button ${dateConfig.descending ? "is-selected" : ""}" data-artist-date-order data-descending="true" aria-pressed="${dateConfig.descending}">\u4ECE\u65B0\u5230\u65E7\uFF08\u5012\u5E8F\uFF09</button>
            <button type="button" class="ncm-sort-choice-button ${dateConfig.descending ? "" : "is-selected"}" data-artist-date-order data-descending="false" aria-pressed="${!dateConfig.descending}">\u4ECE\u65E7\u5230\u65B0\uFF08\u987A\u5E8F\uFF09</button>
          </div>
        </div>
        <div class="ncm-sort-date-settings">
          <label class="ncm-sort-select-row" for="artist-date-missing-position">
          <span class="ncm-sort-label">\u7F3A\u5931\u53D1\u884C\u65E5\u671F\u7684\u6B4C\u66F2</span>
          <select id="artist-date-missing-position" class="ncm-sort-select">
            <option value="last" ${dateConfig.missingDatePosition !== "first" ? "selected" : ""}>\u653E\u5728\u6700\u540E</option>
            <option value="first" ${dateConfig.missingDatePosition === "first" ? "selected" : ""}>\u653E\u5728\u6700\u524D</option>
          </select>
        </label>
        <p class="ncm-sort-help">\u4E0D\u53D7\u65E5\u671F\u5347\u5E8F\uFF0F\u964D\u5E8F\u5F71\u54CD\uFF1B\u4E0E\u7F16\u8F91\u5668\u5171\u4EAB\u6B64\u8BBE\u7F6E\u3002</p>
        <label class="ncm-sort-switch-row">
            <input id="artist-date-sort-albums" type="checkbox" ${dateConfig.sortAlbumsByName ? "checked" : ""}>
            <span class="ncm-sort-switch" aria-hidden="true"></span>
            <span>
              <span class="ncm-sort-switch-label">\u4E0D\u540C\u4E13\u8F91\u6309\u4E13\u8F91\u540D\u79F0\u6392\u5E8F</span>
              <span class="ncm-sort-switch-help">\u5C06\u540C\u4E00\u53D1\u884C\u65E5\u671F\u4E0B\u7684\u6B4C\u66F2\u6309\u4E13\u8F91\u540D\u79F0\u805A\u62E2\u3002</span>
            </span>
          </label>
          <label id="artist-date-sort-tracks-row" class="ncm-sort-switch-row ${dateConfig.sortAlbumsByName ? "" : "is-disabled"}">
            <input id="artist-date-sort-tracks" type="checkbox" ${dateConfig.sortAlbumTracks ? "checked" : ""} ${dateConfig.sortAlbumsByName ? "" : "disabled"}>
            <span class="ncm-sort-switch" aria-hidden="true"></span>
            <span>
              <span class="ncm-sort-switch-label">\u540C\u4E00\u4E13\u8F91\u6309\u4E13\u8F91\u5185\u6B4C\u66F2\u987A\u5E8F\u6392\u5E8F</span>
              <span class="ncm-sort-switch-help">\u9700\u8981\u5148\u5F00\u542F\u4E0A\u9762\u7684\u4E13\u8F91\u540D\u79F0\u6392\u5E8F\u3002</span>
            </span>
          </label>
        </div>
      </div>
    `,
      showConfirmButton: true,
      showCancelButton: true,
      confirmButtonText: "\u5F00\u59CB\u6392\u5E8F",
      cancelButtonText: "\u53D6\u6D88",
      customClass: swalClasses,
      didOpen: () => {
        const directCompare = document.getElementById("artist-direct-compare");
        const list = document.getElementById("artist-priority-list");
        const orderButtons = [...document.querySelectorAll("[data-artist-date-order]")];
        const albumSort = document.getElementById("artist-date-sort-albums");
        const sameArtistDate = document.getElementById("artist-sort-date");
        const artistDateSettings = document.getElementById("artist-date-settings");
        directCompare.addEventListener("change", () => {
          setPriorityDisabled(directCompare.checked, "artist");
        });
        dispose = bindSortableList(list);
        orderButtons.forEach((button) => {
          button.addEventListener("click", () => {
            orderButtons.forEach((item) => {
              const selected = item === button;
              item.classList.toggle("is-selected", selected);
              item.setAttribute("aria-pressed", String(selected));
            });
          });
        });
        albumSort.addEventListener("change", () => {
          setDateTrackSortDisabled(!albumSort.checked, "artist-date");
        });
        sameArtistDate.addEventListener("change", () => {
          artistDateSettings.classList.toggle("is-hidden", !sameArtistDate.checked);
        });
        setPriorityDisabled(directCompare.checked, "artist");
        setDateTrackSortDisabled(!albumSort.checked, "artist-date");
      },
      willClose: () => dispose?.(),
      preConfirm: () => readArtistSortConfig(textConfig.categoryOrder)
    });
  }
  function showHeatSortDialog(savedConfig) {
    const config = normalizeHeatSortConfig(savedConfig);
    const options = HEAT_SORT_METRICS.flatMap((metric) => [
      {
        metric: metric.id,
        descending: true,
        label: `${metric.label}\uFF1A${metric.id === "commentCount" ? "\u591A\u5230\u5C11" : "\u9AD8\u5230\u4F4E"}`
      },
      {
        metric: metric.id,
        descending: false,
        label: `${metric.label}\uFF1A${metric.id === "commentCount" ? "\u5C11\u5230\u591A" : "\u4F4E\u5230\u9AD8"}`
      }
    ]);
    return Swal.fire({
      title: "\u6309\u70ED\u5EA6\u6392\u5E8F",
      html: `
      <div class="ncm-sort-intro">
        <p>\u9009\u62E9\u70ED\u5EA6\u6307\u6807\u548C\u6392\u5E8F\u65B9\u5411\uFF1A</p>
      </div>
      <div class="ncm-sort-choice-list">
        ${options.map((option) => {
        const selected = option.metric === config.metric && option.descending === config.descending;
        return `<button type="button" class="ncm-sort-choice-button ${selected ? "is-selected" : ""}" data-heat-sort data-metric="${option.metric}" data-descending="${option.descending}" aria-pressed="${selected}">${option.label}</button>`;
      }).join("")}
      </div>
    `,
      showConfirmButton: true,
      showCancelButton: true,
      confirmButtonText: "\u5F00\u59CB\u6392\u5E8F",
      cancelButtonText: "\u53D6\u6D88",
      customClass: swalClasses,
      didOpen: () => {
        const buttons = [...document.querySelectorAll("[data-heat-sort]")];
        buttons.forEach((button) => {
          button.addEventListener("click", () => {
            buttons.forEach((item) => {
              const selected = item === button;
              item.classList.toggle("is-selected", selected);
              item.setAttribute("aria-pressed", String(selected));
            });
          });
        });
      },
      preConfirm: () => readHeatSortConfig()
    });
  }
  function showBatchMoveDialog() {
    return Swal.fire({
      title: "\u6279\u91CF\u79FB\u52A8\u6B4C\u66F2",
      html: `
      <div class="ncm-sort-intro">
        <p>\u8F93\u5165\u4E09\u4E2A\u6570\u5B57\u6765\u79FB\u52A8\u6B4C\u66F2\uFF1A</p>
        <p class="ncm-sort-help">
          \u4F8B\u5982\uFF1A2, 6, 10<br>
          \u8868\u793A\u5C06\u5E8F\u53F7 2-6 \u7684\u6B4C\u66F2\u79FB\u5230\u5E8F\u53F7 10 \u7684\u6B4C\u66F2\u540E\u9762\uFF1B\u76EE\u6807\u4F4D\u7F6E\u586B 0 \u8868\u793A\u79FB\u5230\u6700\u524D\u9762
        </p>
      </div>
      <div class="ncm-sort-fields">
        <label class="ncm-sort-field">
          <span class="ncm-sort-label">\u8D77\u59CB\u4F4D\u7F6E\uFF1A</span>
          <input id="start-pos" type="number" min="1" class="swal2-input ncm-sort-input" placeholder="\u8D77\u59CB">
        </label>
        <label class="ncm-sort-field">
          <span class="ncm-sort-label">\u7ED3\u675F\u4F4D\u7F6E\uFF1A</span>
          <input id="end-pos" type="number" min="1" class="swal2-input ncm-sort-input" placeholder="\u7ED3\u675F">
        </label>
        <label class="ncm-sort-field">
          <span class="ncm-sort-label">\u76EE\u6807\u4F4D\u7F6E\uFF1A</span>
          <input id="target-pos" type="number" min="0" class="swal2-input ncm-sort-input" placeholder="\u76EE\u6807">
        </label>
      </div>
    `,
      showCancelButton: true,
      confirmButtonText: "\u5F00\u59CB\u79FB\u52A8",
      cancelButtonText: "\u53D6\u6D88",
      focusConfirm: false,
      customClass: swalClasses,
      preConfirm: () => {
        let start, end, target;
        try {
          start = parseIntegerInput(document.getElementById("start-pos").value, { minimum: 1 });
          end = parseIntegerInput(document.getElementById("end-pos").value, { minimum: 1 });
          target = parseIntegerInput(document.getElementById("target-pos").value, { minimum: 0 });
        } catch (error) {
          Swal.showValidationMessage(error.message);
          return false;
        }
        if (isNaN(start) || isNaN(end) || isNaN(target)) {
          Swal.showValidationMessage("\u8BF7\u8F93\u5165\u6709\u6548\u7684\u6570\u5B57");
          return false;
        }
        if (start < 1 || end < 1 || target < 0) {
          Swal.showValidationMessage("\u8D77\u59CB\u3001\u7ED3\u675F\u4F4D\u7F6E\u5FC5\u987B\u5927\u4E8E\u7B49\u4E8E 1\uFF0C\u76EE\u6807\u4F4D\u7F6E\u5FC5\u987B\u5927\u4E8E\u7B49\u4E8E 0");
          return false;
        }
        if (start > end) {
          Swal.showValidationMessage("\u8D77\u59CB\u4F4D\u7F6E\u4E0D\u80FD\u5927\u4E8E\u7ED3\u675F\u4F4D\u7F6E");
          return false;
        }
        return { start, end, target };
      }
    });
  }
  function showBatchDeleteDialog() {
    return Swal.fire({
      title: "\u6279\u91CF\u5220\u9664\u6B4C\u66F2",
      html: `
      <div class="ncm-sort-intro">
        <p>\u8F93\u5165\u4E24\u4E2A\u6570\u5B57\u6765\u5220\u9664\u6B4C\u66F2\uFF1A</p>
        <p class="ncm-sort-help">
          \u4F8B\u5982\uFF1A2, 6<br>
          \u8868\u793A\u5220\u9664\u5E8F\u53F7 2-6\uFF08\u5305\u542B\uFF09\u7684\u6240\u6709\u6B4C\u66F2
        </p>
        <p class="ncm-sort-warning">
          \u5C06\u5148\u5C55\u793A\u5177\u4F53\u5220\u9664\u540D\u5355\uFF0C\u5E76\u4FDD\u5B58\u64CD\u4F5C\u5907\u4EFD\u3002\u6062\u590D\u6B4C\u66F2\u53EF\u80FD\u53D7\u4E0B\u67B6\u6216\u6743\u9650\u9650\u5236\u3002
        </p>
      </div>
      <div class="ncm-sort-fields ncm-sort-fields-two">
        <label class="ncm-sort-field">
          <span class="ncm-sort-label">\u8D77\u59CB\u4F4D\u7F6E\uFF1A</span>
          <input id="del-start-pos" type="number" min="1" class="swal2-input ncm-sort-input" placeholder="\u8D77\u59CB">
        </label>
        <label class="ncm-sort-field">
          <span class="ncm-sort-label">\u7ED3\u675F\u4F4D\u7F6E\uFF1A</span>
          <input id="del-end-pos" type="number" min="1" class="swal2-input ncm-sort-input" placeholder="\u7ED3\u675F">
        </label>
      </div>
    `,
      showCancelButton: true,
      confirmButtonText: "\u786E\u8BA4\u5220\u9664",
      cancelButtonText: "\u53D6\u6D88",
      confirmButtonColor: "#e74c3c",
      focusConfirm: false,
      customClass: dangerSwalClasses,
      preConfirm: () => {
        let start, end;
        try {
          start = parseIntegerInput(document.getElementById("del-start-pos").value, { minimum: 1 });
          end = parseIntegerInput(document.getElementById("del-end-pos").value, { minimum: 1 });
        } catch (error) {
          Swal.showValidationMessage(error.message);
          return false;
        }
        if (isNaN(start) || isNaN(end)) {
          Swal.showValidationMessage("\u8BF7\u8F93\u5165\u6709\u6548\u7684\u6570\u5B57");
          return false;
        }
        if (start < 1 || end < 1) {
          Swal.showValidationMessage("\u4F4D\u7F6E\u5FC5\u987B\u5927\u4E8E\u7B49\u4E8E 1");
          return false;
        }
        if (start > end) {
          Swal.showValidationMessage("\u8D77\u59CB\u4F4D\u7F6E\u4E0D\u80FD\u5927\u4E8E\u7ED3\u675F\u4F4D\u7F6E");
          return false;
        }
        return { start, end };
      }
    });
  }

  // src/operations/sort-by-title.js
  async function sortByTitle(pid) {
    const snapshot = await loadPlaylist(pid);
    const config = await showTitleSortDialog(detectTextCategoryIds(snapshot.items.map((item) => item.title)));
    if (!config.isConfirmed) return;
    await saveSettings(saveTitleSortConfig, config.value);
    return applyOrder(pid, snapshot, stableSort(snapshot.items, createTitleComparator(config.value)).map((item) => item.id));
  }

  // src/data/publish-time.js
  var cache = new ExpiringCache(6 * 60 * 60 * 1e3);
  var clearPublishTimeCache = () => cache.clear();
  var valid = (value) => Number.isFinite(Number(value)) && Number(value) !== 0;
  async function ensurePublishTimes(items, options = {}) {
    const need = items.filter((item) => item.albumId && (!valid(item.publishTime) || item.publishTimeSource === "album" && (options.refresh || item.publishTimeExpiresAt <= Date.now())));
    const albums = [...new Set(need.map((item) => String(item.albumId)))];
    const values = /* @__PURE__ */ new Map();
    await mapConcurrent(albums, async (albumId) => {
      let entry = options.refresh ? void 0 : cache.get(albumId);
      if (entry === void 0) {
        try {
          const result = await fetchAlbumDetail(albumId, options);
          const time = result?.album?.publishTime;
          entry = { time: valid(time) ? Number(time) : null, failed: result?.code !== 200 };
        } catch (error) {
          checkCancelled(options.signal);
          entry = { time: null, failed: true };
        }
        cache.set(albumId, entry, entry.failed ? 3e4 : void 0);
      }
      values.set(albumId, entry);
    }, options);
    for (const item of need) {
      const entry = values.get(String(item.albumId));
      item.publishTime = entry.time;
      item.publishTimeSource = entry.time == null ? "missing" : "album";
      item.publishTimeExpiresAt = cache.expiresAt(item.albumId);
    }
    return {
      requested: albums.length,
      failed: need.filter((item) => values.get(String(item.albumId)).failed).length,
      missing: items.filter((item) => !valid(item.publishTime)).length
    };
  }

  // src/operations/sort-by-date.js
  async function sortByPublishDate(pid) {
    const config = await showDateSortDialog();
    if (!config.isConfirmed) return;
    await saveSettings(saveDateSortSettings, config.value);
    return performDateSort(pid, config.value.descending, config.value);
  }
  async function performDateSort(pid, descending, config) {
    const snapshot = await loadPlaylist(pid);
    const quality = await runProgressTask("\u8865\u5168\u53D1\u884C\u65E5\u671F", (options) => ensurePublishTimes(snapshot.items, options));
    const ordered = stableSort(snapshot.items, cmpByDate(descending, config, await loadTitleSortConfig()));
    return applyOrder(pid, snapshot, ordered.map((item) => item.id), { warning: metricWarning(quality, "\u53D1\u884C\u65E5\u671F", config.missingDatePosition) });
  }

  // src/operations/sort-by-artist.js
  async function sortByArtist(pid) {
    const snapshot = await loadPlaylist(pid);
    const result = await showArtistSortDialog(detectTextCategoryIds(snapshot.items.map((item) => item.artist)), await loadArtistSortSettings());
    if (!result.isConfirmed) return;
    const config = result.value;
    await saveSettings(saveTitleSortConfig, config.textSortConfig);
    await saveSettings(saveArtistSortSettings, config);
    await saveSettings(saveDateSortSettings, config.dateSortConfig);
    const quality = config.sortSameArtistByDate ? await runProgressTask("\u8865\u5168\u53D1\u884C\u65E5\u671F", (options) => ensurePublishTimes(snapshot.items, options)) : null;
    const sorted = sortSongsByArtist(snapshot.items, config, config.textSortConfig, config.dateSortConfig);
    return applyOrder(pid, snapshot, sorted.map((item) => item.id), { warning: metricWarning(quality, "\u53D1\u884C\u65E5\u671F", config.dateSortConfig.missingDatePosition) });
  }

  // src/data/heat.js
  var redCache = new ExpiringCache();
  var commentCache = new ExpiringCache();
  var clearHeatCaches = () => {
    redCache.clear();
    commentCache.clear();
  };
  var count = (value) => value !== null && value !== void 0 && value !== "" && Number.isFinite(Number(value)) && Number(value) >= 0 ? Number(value) : null;
  async function ensureRedCounts(items, options = {}) {
    const need = items.filter((item) => options.refresh || count(item.redCount) === null || item.redCountExpiresAt <= Date.now());
    let failed = 0;
    await mapConcurrent(need, async (item) => {
      let value = options.refresh ? void 0 : redCache.get(item.id);
      if (value === void 0) {
        try {
          const result = await fetchSongRedCount(item.id, options);
          value = result?.code === 200 ? count(result?.data?.count) : null;
        } catch {
          checkCancelled(options.signal);
          value = null;
        }
        redCache.set(item.id, value, value === null ? 3e4 : void 0);
      }
      item.redCount = value;
      item.redCountExpiresAt = redCache.expiresAt(item.id);
      if (value === null) failed++;
    }, { ...options, concurrency: 3 });
    return { failed, requested: need.length, missing: items.filter((item) => count(item.redCount) === null).length };
  }
  async function ensureCommentCounts(items, options = {}) {
    const need = items.filter((item) => options.refresh || count(item.commentCount) === null || item.commentCountExpiresAt <= Date.now());
    const batches = [];
    for (let index = 0; index < need.length; index += 500) batches.push(need.slice(index, index + 500));
    let failed = 0;
    await mapConcurrent(batches, async (batch) => {
      const uncached = batch.filter((item) => options.refresh || commentCache.get(item.id) === void 0);
      const values = /* @__PURE__ */ new Map();
      if (uncached.length) {
        try {
          const response = await fetchSongCommentCounts(uncached.map((item) => item.id), options);
          if (response?.code === 200 && Array.isArray(response.data)) {
            for (const entry of response.data) values.set(String(entry.resourceId), count(entry.commentCount));
          }
        } catch {
          checkCancelled(options.signal);
        }
        for (const item of uncached) {
          const value = values.get(String(item.id)) ?? null;
          commentCache.set(item.id, value, value === null ? 3e4 : void 0);
        }
      }
      for (const item of batch) {
        item.commentCount = commentCache.get(item.id) ?? null;
        item.commentCountExpiresAt = commentCache.expiresAt(item.id);
        if (item.commentCount === null) failed++;
      }
    }, { ...options, concurrency: 3 });
    return { failed, requested: need.length, missing: items.filter((item) => count(item.commentCount) === null).length };
  }
  async function ensureHeatMetric(items, metric, options = {}) {
    if (metric === "redCount") return ensureRedCounts(items, options);
    if (metric === "commentCount") return ensureCommentCounts(items, options);
    return { failed: 0, requested: 0, missing: items.filter((item) => count(item.popularity) === null).length };
  }

  // src/settings/heat-sort.js
  var HEAT_SORT_SETTINGS_KEY = "ncm-playlist-sort:heat-sort-config";
  async function loadHeatSortConfig() {
    try {
      const stored = await Promise.resolve(readStoredValue(HEAT_SORT_SETTINGS_KEY));
      return normalizeHeatSortConfig(stored);
    } catch (error) {
      console.warn("[NCM-SORT] \u8BFB\u53D6\u70ED\u5EA6\u6392\u5E8F\u8BBE\u7F6E\u5931\u8D25\uFF0C\u4F7F\u7528\u9ED8\u8BA4\u8BBE\u7F6E", error);
      return normalizeHeatSortConfig(DEFAULT_HEAT_SORT_CONFIG);
    }
  }
  async function saveHeatSortConfig(config) {
    const normalized = normalizeHeatSortConfig(config);
    try {
      return await Promise.resolve(writeStoredValue(HEAT_SORT_SETTINGS_KEY, normalized));
    } catch (error) {
      console.warn("[NCM-SORT] \u4FDD\u5B58\u70ED\u5EA6\u6392\u5E8F\u8BBE\u7F6E\u5931\u8D25", error);
      return false;
    }
  }

  // src/operations/sort-by-heat.js
  async function sortByHeat(pid) {
    const result = await showHeatSortDialog(await loadHeatSortConfig());
    if (!result.isConfirmed) return;
    await saveSettings(saveHeatSortConfig, result.value);
    const snapshot = await loadPlaylist(pid);
    const summary = await runProgressTask("\u83B7\u53D6\u70ED\u5EA6\u6307\u6807", (options) => ensureHeatMetric(snapshot.items, result.value.metric, options));
    const label = HEAT_SORT_METRICS.find((item) => item.id === result.value.metric).label;
    return applyOrder(pid, snapshot, sortSongsByHeat(snapshot.items, result.value).map((item) => item.id), { warning: metricWarning(summary, label) });
  }

  // src/operations/sort-by-random.js
  async function sortByRandom(pid) {
    const snapshot = await loadPlaylist(pid);
    return applyOrder(pid, snapshot, shuffleItems(snapshot.items).map((item) => item.id), { title: "\u968F\u673A\u6392\u5E8F\u5B8C\u6210" });
  }

  // src/operations/manual-sort.js
  async function manualSortSongs(pid) {
    const snapshot = await loadPlaylist(pid);
    const result = await showManualSortDialog(snapshot.items);
    if (!result.isConfirmed) return;
    const targetIds = normalizeSongIds(result.value.orderedSongIds);
    if (!sameSet(targetIds, snapshot.originalSongIds.map(String))) throw new Error("\u624B\u52A8\u6392\u5E8F\u6539\u53D8\u4E86\u6B4C\u66F2\u96C6\u5408\uFF0C\u5DF2\u505C\u6B62\u5199\u56DE");
    return applyOrder(pid, snapshot, targetIds);
  }

  // src/operations/batch-move.js
  async function batchMoveSongs(pid) {
    const config = await showBatchMoveDialog();
    if (!config.isConfirmed) return;
    const snapshot = await loadPlaylist(pid);
    const { start, end, target } = config.value;
    const ids = moveSongRange(snapshot.originalSongIds, start, end, target);
    return applyOrder(pid, snapshot, ids, { operation: "move", title: "\u79FB\u52A8\u5B8C\u6210" });
  }

  // src/operations/batch-delete.js
  async function batchDeleteSongs(pid) {
    const config = await showBatchDeleteDialog();
    if (!config.isConfirmed) return;
    const snapshot = await loadPlaylist(pid);
    const { start, end } = config.value;
    return applyOrder(pid, snapshot, removeSongRange(snapshot.originalSongIds, start, end), { operation: "delete", title: "\u5220\u9664\u5B8C\u6210" });
  }

  // src/settings/order-backup.js
  var ORDER_BACKUP_KEY = "ncm-playlist-sort:last-order-backup";
  var ORDER_BACKUP_OPERATIONS = /* @__PURE__ */ new Set(["sort", "move", "delete", "script"]);
  function normalizeBackup(backup) {
    if (!backup || typeof backup !== "object") return null;
    if (backup.pid === null || backup.pid === void 0) return null;
    if (!Array.isArray(backup.songIds)) return null;
    const operation = ORDER_BACKUP_OPERATIONS.has(backup.operation) ? backup.operation : "sort";
    const songIds = backup.songIds.map((id2) => String(id2));
    const songIdSet = new Set(songIds);
    const removedSongIds = [...new Set((backup.removedSongIds || []).map((id2) => String(id2)))].filter((id2) => songIdSet.has(id2));
    const addedSongIds = operation === "script" ? [...new Set((backup.addedSongIds || []).map((id2) => String(id2)))].filter((id2) => !songIdSet.has(id2)) : [];
    return {
      pid: String(backup.pid),
      playlistName: typeof backup.playlistName === "string" ? backup.playlistName : "",
      operation,
      songIds,
      removedSongIds: operation === "delete" || operation === "script" ? removedSongIds : [],
      addedSongIds,
      createdAt: Number.isFinite(backup.createdAt) ? backup.createdAt : 0
    };
  }
  async function loadOrderBackup(pid = null) {
    try {
      const historyPid = pid ?? await getLatestHistoryPlaylist();
      if (historyPid != null) {
        const records = await listOperationHistory(historyPid);
        const record = records.filter((item) => item.status !== "restored").at(-1);
        if (record) {
          return {
            ...record,
            recordId: record.id,
            songIds: record.beforeIds,
            removedSongIds: record.beforeIds.filter((id2) => !record.targetIds.includes(id2)),
            addedSongIds: record.targetIds.filter((id2) => !record.beforeIds.includes(id2))
          };
        }
      }
      const stored = await Promise.resolve(readStoredValue(ORDER_BACKUP_KEY));
      const legacy = normalizeBackup(stored);
      return legacy && (pid == null || legacy.pid === String(pid)) ? legacy : null;
    } catch (error) {
      console.warn("[NCM-SORT] \u8BFB\u53D6\u6392\u5E8F\u5907\u4EFD\u5931\u8D25", error);
      return null;
    }
  }
  async function clearOrderBackup() {
    try {
      return await Promise.resolve(writeStoredValue(ORDER_BACKUP_KEY, null));
    } catch (error) {
      console.warn("[NCM-SORT] \u6E05\u9664\u6392\u5E8F\u5907\u4EFD\u5931\u8D25", error);
      return false;
    }
  }

  // src/services/playlist-transfer.js
  function planTransfer({ sourceIds, destinationIds, selectedIds, mode = "copy", existingPolicy = "skip" }) {
    if (!["copy", "move"].includes(mode) || !["skip", "include", "reject"].includes(existingPolicy)) throw new Error("\u65E0\u6548\u7684\u4F20\u9001\u65B9\u5F0F");
    const source = normalizeSongIds(sourceIds), destination = normalizeSongIds(destinationIds);
    const selected = normalizeSongIds(selectedIds);
    const sourceSet = new Set(source), destinationSet = new Set(destination);
    if (!selected.length || selected.some((id2) => !sourceSet.has(id2))) throw new Error("\u8BF7\u9009\u62E9\u6E90\u6B4C\u5355\u4E2D\u5B58\u5728\u7684\u6B4C\u66F2");
    const duplicates = selected.filter((id2) => destinationSet.has(id2));
    if (duplicates.length && existingPolicy === "reject") throw new Error(`\u76EE\u6807\u5DF2\u6709 ${duplicates.length} \u9996\u6240\u9009\u6B4C\u66F2`);
    const additions = selected.filter((id2) => !destinationSet.has(id2));
    const moved = new Set(mode === "move" ? existingPolicy === "include" ? selected : additions : []);
    return {
      sourceTarget: source.filter((id2) => !moved.has(id2)),
      destinationTarget: [...destination, ...additions],
      additions,
      duplicates,
      removed: [...moved]
    };
  }
  function createTransferManager({ repository, history, withLock, newId = () => crypto.randomUUID() }) {
    const snapshot = async (pid) => {
      const value = await repository.read(pid);
      return { ...value, ids: normalizeSongIds(value.ids) };
    };
    const recordFor = (transfer, role) => {
      const source = role === "source";
      return {
        version: 1,
        id: `${transfer.id}:${role}`,
        pid: source ? transfer.sourcePid : transfer.destinationPid,
        playlistName: source ? transfer.sourceName : transfer.destinationName,
        operation: `transfer-${transfer.mode}`,
        beforeIds: source ? transfer.sourceBefore : transfer.destinationBefore,
        targetIds: source ? transfer.sourceTarget : transfer.destinationTarget,
        lastVerifiedIds: source ? transfer.sourceBefore : transfer.destinationBefore,
        status: "pending",
        createdAt: transfer.createdAt,
        updatedAt: Date.now(),
        transferPending: true,
        transfer,
        step: null
      };
    };
    const process = async (transfer, mode, options = {}) => {
      if (options.reviewedSnapshots) {
        for (const pid of [transfer.sourcePid, transfer.destinationPid]) {
          const current = await snapshot(pid);
          if (!sameOrder(current.ids, normalizeSongIds(options.reviewedSnapshots[pid]))) {
            throw new Error("\u6B4C\u5355\u5728\u8DE8\u6B4C\u5355\u6062\u590D\u9884\u89C8\u671F\u95F4\u53D1\u751F\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u68C0\u67E5");
          }
        }
      }
      const guardedRepository = { ...repository, delete: async (pid, ids, requestOptions) => {
        const protectingPid = mode === "resume" ? transfer.destinationPid : transfer.sourcePid;
        const expected = mode === "resume" ? transfer.destinationTarget : transfer.sourceBefore;
        if (String(pid) !== protectingPid) {
          const protectedSnapshot = await snapshot(protectingPid);
          if (!sameOrder(protectedSnapshot.ids, expected)) throw new Error("\u53E6\u4E00\u4EFD\u6B4C\u5355\u5DF2\u53D8\u5316\uFF0C\u5DF2\u505C\u6B62\u5220\u9664\u6B4C\u66F2");
        }
        return repository.delete(pid, ids, requestOptions);
      } };
      const executor = createPlaylistExecutor({ repository: guardedRepository, history, withLock: async (pid, run2) => run2() });
      const getRecord = async (role) => {
        const base = recordFor(transfer, role);
        let record = (await history.list(base.pid)).find((item) => item.id === base.id);
        if (!record) {
          await history.save(base);
          record = base;
        }
        return record;
      };
      await getRecord("destination");
      await getRecord("source");
      for (const role of ["source", "destination"]) {
        const record = await getRecord(role);
        await history.save({ ...record, transferPending: true, updatedAt: Date.now() });
      }
      const run = async (role) => {
        const record = await getRecord(role);
        return executor.recover({
          pid: record.pid,
          recordId: record.id,
          mode,
          ...options,
          reviewedIds: options.reviewedSnapshots?.[record.pid]
        });
      };
      if (mode === "resume") {
        await run("destination");
        const destination = await snapshot(transfer.destinationPid);
        if (!sameOrder(destination.ids, transfer.destinationTarget)) throw new Error("\u76EE\u6807\u6B4C\u5355\u6838\u9A8C\u5931\u8D25\uFF0C\u6E90\u6B4C\u66F2\u672A\u5220\u9664");
        await run("source");
      } else {
        await run("source");
        await run("destination");
      }
      const sourceFinal = await snapshot(transfer.sourcePid), destinationFinal = await snapshot(transfer.destinationPid);
      if (!sameOrder(sourceFinal.ids, mode === "resume" ? transfer.sourceTarget : transfer.sourceBefore) || !sameOrder(destinationFinal.ids, mode === "resume" ? transfer.destinationTarget : transfer.destinationBefore)) {
        throw new Error("\u8DE8\u6B4C\u5355\u6700\u7EC8\u6838\u9A8C\u5931\u8D25\uFF0C\u4EFB\u52A1\u8BB0\u5F55\u5DF2\u4FDD\u7559");
      }
      for (const role of ["source", "destination"]) {
        const record = await getRecord(role);
        await history.save({ ...record, transferPending: false, updatedAt: Date.now() });
      }
      return { transfer, mode };
    };
    return {
      async execute({ sourcePid, destinationPid, sourceIds, destinationIds, selectedIds, mode = "copy", existingPolicy = "skip", ...options }) {
        sourcePid = String(sourcePid);
        destinationPid = String(destinationPid);
        if (sourcePid === destinationPid) throw new Error("\u6E90\u6B4C\u5355\u548C\u76EE\u6807\u6B4C\u5355\u4E0D\u80FD\u76F8\u540C");
        const plan = planTransfer({ sourceIds, destinationIds, selectedIds, mode, existingPolicy });
        return withPlaylistLocks([sourcePid, destinationPid], async () => {
          for (const pid of [sourcePid, destinationPid]) {
            const records = await history.list(pid);
            if (records.some((record) => record.transferPending || !["completed", "restored", "abandoned"].includes(record.status))) {
              throw new Error("\u6E90\u6216\u76EE\u6807\u6B4C\u5355\u6709\u672A\u5B8C\u6210\u4EFB\u52A1\uFF0C\u8BF7\u5148\u5904\u7406\u64CD\u4F5C\u5386\u53F2");
            }
          }
          const source = await snapshot(sourcePid), destination = await snapshot(destinationPid);
          if (!sameOrder(source.ids, sourceIds.map(String)) || !sameOrder(destination.ids, destinationIds.map(String))) {
            throw new Error("\u6E90\u6216\u76EE\u6807\u6B4C\u5355\u5DF2\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u9884\u89C8");
          }
          if (sameOrder(source.ids, plan.sourceTarget) && sameOrder(destination.ids, plan.destinationTarget)) return { changed: false };
          const transfer = {
            id: newId(),
            createdAt: Date.now(),
            sourcePid,
            destinationPid,
            sourceName: source.name,
            destinationName: destination.name,
            mode,
            existingPolicy,
            sourceBefore: source.ids,
            destinationBefore: destination.ids,
            ...plan
          };
          await process(transfer, "resume", options);
          return { changed: true, transfer };
        }, withLock);
      },
      async recover({ transfer, mode = "resume", ...options }) {
        if (!["resume", "restore"].includes(mode)) throw new Error("\u65E0\u6548\u7684\u6062\u590D\u65B9\u5F0F");
        return withPlaylistLocks([transfer.sourcePid, transfer.destinationPid], () => process(transfer, mode, options), withLock);
      },
      async keepCurrent({ transfer, reviewedSnapshots }) {
        return withPlaylistLocks([transfer.sourcePid, transfer.destinationPid], async () => {
          for (const pid of [transfer.sourcePid, transfer.destinationPid]) {
            const current = await snapshot(pid);
            if (!sameOrder(current.ids, normalizeSongIds(reviewedSnapshots[pid]))) throw new Error("\u6B4C\u5355\u5728\u9884\u89C8\u540E\u53D1\u751F\u53D8\u5316\uFF0C\u8BF7\u91CD\u65B0\u68C0\u67E5");
          }
          for (const role of ["source", "destination"]) {
            const base = recordFor(transfer, role);
            const record = (await history.list(base.pid)).find((item) => item.id === base.id) || base;
            await history.save({
              ...record,
              status: "abandoned",
              transferPending: false,
              lastVerifiedIds: reviewedSnapshots[base.pid],
              resolvedIds: reviewedSnapshots[base.pid],
              step: null,
              error: null,
              updatedAt: Date.now()
            });
          }
        }, withLock);
      }
    };
  }

  // src/services/transfer-writer.js
  var transferWriter = createTransferManager({
    repository: playlistRepository,
    history: { list: listOperationHistory, save: persistOperationRecord },
    withLock: withPlaylistLock
  });

  // src/operations/restore-order.js
  async function restoreLastOrder(pid) {
    let records;
    try {
      records = await listOperationHistory(pid);
    } catch (error) {
      const decision = await Swal.fire({
        icon: "error",
        title: "\u64CD\u4F5C\u5386\u53F2\u9700\u8981\u68C0\u67E5",
        text: error.message,
        showCancelButton: true,
        confirmButtonText: "\u5BFC\u51FA\u539F\u59CB\u8BB0\u5F55",
        cancelButtonText: "\u53D6\u6D88",
        customClass: swalClasses
      });
      if (decision.isConfirmed) downloadText(`\u6B4C\u5355-${pid}-\u539F\u59CB\u64CD\u4F5C\u5386\u53F2.json`, await exportRawOperationHistory(pid), "application/json");
      return;
    }
    if (records.length) {
      const labels = {
        pending: "\u5F85\u6267\u884C",
        running: "\u6267\u884C\u4E2D\u65AD",
        failed: "\u672A\u5B8C\u6210",
        conflict: "\u6709\u51B2\u7A81",
        completed: "\u5DF2\u5B8C\u6210",
        restoring: "\u6062\u590D\u4E2D\u65AD",
        restored: "\u5DF2\u6062\u590D",
        abandoned: "\u5DF2\u4FDD\u7559\u73B0\u72B6\u7ED3\u675F"
      };
      const operationNames = {
        sort: "\u6392\u5E8F",
        move: "\u533A\u95F4\u79FB\u52A8",
        delete: "\u5220\u9664\u6B4C\u66F2",
        script: "\u6B4C\u5355\u7F16\u8F91",
        restore: "\u6062\u590D\u5386\u53F2\u7248\u672C",
        "transfer-copy": "\u8DE8\u6B4C\u5355\u590D\u5236",
        "transfer-move": "\u8DE8\u6B4C\u5355\u79FB\u52A8"
      };
      const result2 = await Swal.fire({
        title: "\u64CD\u4F5C\u5386\u53F2\u4E0E\u6062\u590D",
        html: `<div class="ncm-form-grid"><label class="ncm-full-width">\u9009\u62E9\u64CD\u4F5C<select id="ncm-history-record">${[...records].reverse().map((record2) => `<option value="${escapeHtml(record2.id)}">${escapeHtml(new Date(record2.createdAt).toLocaleString("zh-CN", { hour12: false }))} \xB7 ${escapeHtml(operationNames[record2.operation] || record2.operation)} \xB7 ${labels[record2.status]} \xB7 ${record2.beforeIds.length} \u2192 ${record2.targetIds.length} \u9996</option>`).join("")}</select></label>
        <label class="ncm-full-width">\u5904\u7406\u65B9\u5F0F<select id="ncm-history-mode"><option value="restore">\u6062\u590D\u5230\u64CD\u4F5C\u4E4B\u524D</option><option value="resume">\u7EE7\u7EED\u6267\u884C\u5230\u76EE\u6807\u72B6\u6001</option><option value="keep">\u4FDD\u7559\u5F53\u524D\u6B4C\u5355\uFF0C\u7ED3\u675F\u6B64\u4EFB\u52A1</option></select></label></div>
        <p id="ncm-history-summary" class="ncm-form-note" role="status"></p>
        <p class="ncm-form-note">\u6BCF\u4E00\u6B65\u90FD\u4F1A\u68C0\u67E5\u5F53\u524D\u72B6\u6001\u3002\u5176\u4ED6\u8BBE\u5907\u4EA7\u751F\u7684\u53D8\u5316\u4E0D\u4F1A\u88AB\u81EA\u52A8\u8986\u76D6\u3002</p>`,
        showCancelButton: true,
        showDenyButton: true,
        confirmButtonText: "\u67E5\u770B\u5904\u7406\u5DEE\u5F02",
        denyButtonText: "\u5BFC\u51FA\u5168\u90E8\u5907\u4EFD",
        cancelButtonText: "\u53D6\u6D88",
        customClass: swalClasses,
        didOpen: () => {
          const select = document.getElementById("ncm-history-record");
          const update = () => {
            const record2 = records.find((item) => item.id === select.value);
            document.getElementById("ncm-history-summary").textContent = record2 ? `${operationNames[record2.operation] || record2.operation} \xB7 ${labels[record2.status]} \xB7 ${record2.beforeIds.length} \u2192 ${record2.targetIds.length} \u9996` : "";
          };
          select.addEventListener("change", update);
          update();
        },
        preConfirm: () => ({
          recordId: document.getElementById("ncm-history-record").value,
          mode: document.getElementById("ncm-history-mode").value
        })
      });
      if (result2.isDenied) {
        downloadText(`\u6B4C\u5355-${pid}-\u64CD\u4F5C\u5386\u53F2.json`, await exportOperationHistory(pid), "application/json");
        return;
      }
      if (!result2.isConfirmed) return;
      const record = records.find((item) => item.id === result2.value.recordId);
      if (!record) throw new Error("\u672A\u627E\u5230\u6240\u9009\u8BB0\u5F55");
      const mode = result2.value.mode;
      if (record.transfer) {
        const transfer = record.transfer;
        const reviewedSnapshots = {};
        for (const [targetPid, targetIds2] of [
          [transfer.destinationPid, mode === "restore" ? transfer.destinationBefore : transfer.destinationTarget],
          [transfer.sourcePid, mode === "restore" ? transfer.sourceBefore : transfer.sourceTarget]
        ]) {
          const current3 = await readPlaylistSnapshot(targetPid);
          reviewedSnapshots[targetPid] = current3.ids;
          const preview2 = await showChangePreview({
            title: "\u68C0\u67E5\u8DE8\u6B4C\u5355\u6062\u590D\u53D8\u5316",
            playlistName: current3.name,
            beforeIds: current3.ids,
            targetIds: mode === "keep" ? current3.ids : targetIds2,
            confirmButtonText: targetPid === transfer.destinationPid ? "\u7EE7\u7EED\u68C0\u67E5\u6E90\u6B4C\u5355" : mode === "keep" ? "\u4FDD\u7559\u73B0\u72B6\u5E76\u7ED3\u675F\u4EFB\u52A1" : "\u786E\u8BA4\u5904\u7406\u4E24\u4EFD\u6B4C\u5355",
            warning: mode === "keep" ? "\u4E0D\u4F1A\u4FEE\u6539\u6B4C\u66F2\u6216\u987A\u5E8F\u3002\u5C06\u7ED3\u675F\u8FD9\u9879\u672A\u5B8C\u6210\u4EFB\u52A1\uFF0C\u5E76\u4FDD\u7559\u5386\u53F2\u8BB0\u5F55\u3002" : "\u786E\u8BA4\u5C06\u6309\u8FD9\u91CC\u5217\u51FA\u7684\u5DEE\u5F02\u5904\u7406\u5F53\u524D\u6B4C\u5355\uFF0C\u5305\u542B\u5916\u90E8\u53D8\u66F4\u3002\u4E24\u4EFD\u6B4C\u5355\u4F5C\u4E3A\u540C\u4E00\u4E2A\u4EFB\u52A1\u5904\u7406\u3002"
          });
          if (!preview2.isConfirmed) return;
        }
        await runProgressTask("\u5904\u7406\u8DE8\u6B4C\u5355\u4EFB\u52A1", (options) => mode === "keep" ? transferWriter.keepCurrent({ transfer, reviewedSnapshots }) : transferWriter.recover({ transfer, mode, reviewedSnapshots, ...options }));
        await Swal.fire({ icon: "success", title: "\u4E24\u4EFD\u6B4C\u5355\u5747\u5DF2\u6838\u9A8C", customClass: swalClasses });
        return;
      }
      const current2 = await readPlaylistSnapshot(pid);
      const targetIds = mode === "restore" ? record.beforeIds : record.targetIds;
      const preview = await showChangePreview({
        title: "\u68C0\u67E5\u6062\u590D\u53D8\u5316",
        playlistName: current2.name,
        beforeIds: current2.ids,
        targetIds: mode === "keep" ? current2.ids : targetIds,
        confirmButtonText: mode === "keep" ? "\u4FDD\u7559\u73B0\u72B6\u5E76\u7ED3\u675F\u4EFB\u52A1" : mode === "restore" ? "\u786E\u8BA4\u6062\u590D" : "\u786E\u8BA4\u7EE7\u7EED\u6267\u884C",
        warning: mode === "keep" ? "\u4E0D\u4F1A\u4FEE\u6539\u6B4C\u66F2\u6216\u987A\u5E8F\u3002\u5C06\u7ED3\u675F\u8FD9\u9879\u672A\u5B8C\u6210\u4EFB\u52A1\uFF0C\u5E76\u4FDD\u7559\u5386\u53F2\u8BB0\u5F55\u3002" : "\u786E\u8BA4\u5C06\u6309\u8FD9\u91CC\u5217\u51FA\u7684\u5DEE\u5F02\u5904\u7406\u5F53\u524D\u6B4C\u5355\uFF0C\u5305\u542B\u5916\u90E8\u53D8\u66F4\u3002\u5F53\u524D\u72B6\u6001\u4E5F\u4F1A\u8BB0\u5F55\u5230\u5907\u4EFD\u3002"
      });
      if (!preview.isConfirmed) return;
      const historical = ["completed", "restored", "abandoned"].includes(record.status) && !sameOrder(current2.ids, record.lastVerifiedIds);
      const outcome = await runProgressTask("\u6062\u590D\u5E76\u6838\u9A8C\u6B4C\u5355", (options) => mode === "keep" ? playlistWriter.keepCurrent({ pid, recordId: record.id, reviewedIds: current2.ids }) : historical ? commitPlaylistChange({
        pid,
        originalSongIds: current2.ids,
        targetIds,
        playlistName: current2.name,
        operation: "restore",
        ...options
      }) : playlistWriter.recover({ pid, ...result2.value, reviewedIds: current2.ids, ...options }));
      await Swal.fire({ icon: "success", title: "\u5904\u7406\u5B8C\u6210", text: `\u5DF2\u6838\u9A8C\u6B4C\u5355\u7684 ${outcome.ids.length} \u9996\u6B4C\u66F2\u53CA\u987A\u5E8F`, customClass: swalClasses });
      return;
    }
    const backup = await loadOrderBackup(pid);
    if (!backup) {
      await Swal.fire({ icon: "info", title: "\u6CA1\u6709\u53EF\u6062\u590D\u7684\u8BB0\u5F55", customClass: swalClasses });
      return;
    }
    const removed = new Set(backup.removedSongIds);
    const expected = [...backup.songIds.filter((id2) => !removed.has(id2)), ...backup.addedSongIds];
    const current = await readPlaylistSnapshot(pid);
    if (!sameSet(current.ids, expected)) throw new Error("\u5F53\u524D\u6B4C\u5355\u4E0E\u65E7\u7248\u5907\u4EFD\u4E0D\u5339\u914D\uFF0C\u8BF7\u5148\u68C0\u67E5\u6B4C\u66F2\u53D8\u5316");
    const result = await showChangePreview({ title: "\u6062\u590D\u65E7\u7248\u5907\u4EFD", playlistName: current.name, beforeIds: current.ids, targetIds: backup.songIds });
    if (!result.isConfirmed) return;
    await commitPlaylistChange({
      pid,
      originalSongIds: current.ids,
      targetIds: backup.songIds,
      playlistName: current.name,
      operation: "restore"
    });
    await clearOrderBackup();
    await Swal.fire({ icon: "success", title: "\u6062\u590D\u5B8C\u6210\uFF0C\u5DF2\u6838\u9A8C\u7ED3\u679C", customClass: swalClasses });
  }

  // src/settings/playlist-script.js
  var PLAYLIST_SCRIPT_SETTINGS_PREFIX = "ncm-playlist-sort:playlist-script:";
  function getKey(pid) {
    return `${PLAYLIST_SCRIPT_SETTINGS_PREFIX}${String(pid)}`;
  }
  function normalizeIds(ids) {
    return Array.isArray(ids) ? ids.map((id2) => String(id2)) : [];
  }
  function normalizeSavedScript(pid, value) {
    if (!value || typeof value !== "object" || typeof value.scriptText !== "string") return null;
    const scriptText = value.scriptText.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
    const appliedScriptText = typeof value.appliedScriptText === "string" ? value.appliedScriptText.replaceAll("\r\n", "\n").replaceAll("\r", "\n") : scriptText;
    return {
      pid: String(pid),
      scriptText,
      appliedScriptText,
      appliedSongIds: normalizeIds(value.appliedSongIds),
      updatedAt: Number.isFinite(value.updatedAt) ? value.updatedAt : 0
    };
  }
  async function loadPlaylistScript(pid) {
    const raw = await readStoredValue(getKey(pid));
    if (raw == null) return null;
    const value = normalizeSavedScript(pid, raw);
    if (!value) throw new Error("\u5DF2\u4FDD\u5B58\u8349\u7A3F\u683C\u5F0F\u635F\u574F\uFF0C\u8BF7\u5148\u68C0\u67E5\u6216\u5BFC\u51FA\u539F\u59CB\u5B58\u50A8");
    return value;
  }
  async function exportRawPlaylistScript(pid) {
    let raw;
    if (typeof globalThis.GM_getValue !== "function" && typeof globalThis.GM?.getValue !== "function" && globalThis.localStorage) {
      raw = globalThis.localStorage.getItem(getKey(pid));
    } else {
      raw = await readStoredValue(getKey(pid));
    }
    return JSON.stringify({ format: "ncm-playlist-raw-draft", version: 1, pid: String(pid), raw: raw ?? null }, null, 2);
  }
  var draftQueues = /* @__PURE__ */ new Map();
  async function withDraftLock(pid, task) {
    const key = getKey(pid);
    if (globalThis.navigator?.locks) return navigator.locks.request(key, task);
    const previous = draftQueues.get(key) || Promise.resolve();
    const next = previous.catch(() => {
    }).then(task);
    draftQueues.set(key, next);
    try {
      return await next;
    } finally {
      if (draftQueues.get(key) === next) draftQueues.delete(key);
    }
  }
  async function savePlaylistScript(pid, {
    scriptText,
    appliedSongIds,
    appliedScriptText = scriptText
  }, options = {}) {
    return withDraftLock(pid, async () => {
      try {
        const existing = await loadPlaylistScript(pid);
        const conflict = Object.hasOwn(options, "expectedUpdatedAt") && options.expectedUpdatedAt !== (existing?.updatedAt ?? null);
        if (conflict && !options.preserveNewerDraft) {
          const error = new Error("\u5176\u4ED6\u7F16\u8F91\u7A97\u53E3\u5DF2\u4FEE\u6539\u8349\u7A3F\u3002\u8BF7\u5148\u5BFC\u51FA\u5F53\u524D\u7ED3\u679C\uFF0C\u518D\u91CD\u65B0\u6253\u5F00\u68C0\u67E5\u3002");
          error.name = "DraftConflictError";
          throw error;
        }
        const value = normalizeSavedScript(pid, {
          scriptText: conflict ? existing.scriptText : scriptText,
          appliedSongIds,
          appliedScriptText,
          updatedAt: Math.max(Date.now(), (existing?.updatedAt || 0) + 1)
        });
        if (!value || !await writeStoredValue(getKey(pid), value)) return false;
        const stored = await loadPlaylistScript(pid);
        if (JSON.stringify(stored) !== JSON.stringify(value)) throw new Error("\u8349\u7A3F\u4FDD\u5B58\u6821\u9A8C\u5931\u8D25");
        options.onSaved?.(value);
        return true;
      } catch (error) {
        if (error.name === "DraftConflictError") throw error;
        console.warn("[NCM-SORT] \u4FDD\u5B58\u6B4C\u5355\u8349\u7A3F\u5931\u8D25", error);
        return false;
      }
    });
  }
  async function discardPlaylistScriptChanges(pid, baseline, expectedUpdatedAt) {
    return withDraftLock(pid, async () => {
      const existing = await loadPlaylistScript(pid);
      if ((existing?.updatedAt ?? null) !== expectedUpdatedAt) {
        throw new Error("\u5176\u4ED6\u7F16\u8F91\u7A97\u53E3\u5DF2\u4FEE\u6539\u8349\u7A3F\uFF0C\u65E0\u6CD5\u64A4\u56DE\u672C\u6B21\u81EA\u52A8\u4FDD\u5B58\u3002\u8BF7\u5BFC\u51FA\u5F53\u524D\u7ED3\u679C\u540E\u5173\u95ED\uFF0C\u53E6\u4E00\u7A97\u53E3\u7684\u8349\u7A3F\u4F1A\u4FDD\u7559\u3002");
      }
      const value = baseline == null ? null : {
        ...baseline,
        updatedAt: Math.max(Date.now(), (existing?.updatedAt || 0) + 1)
      };
      if (!await writeStoredValue(getKey(pid), value) || JSON.stringify(await loadPlaylistScript(pid)) !== JSON.stringify(value)) {
        throw new Error("\u64A4\u56DE\u81EA\u52A8\u4FDD\u5B58\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5\u6216\u5BFC\u51FA\u5F53\u524D\u7ED3\u679C");
      }
    });
  }

  // src/operations/playlist-script.js
  async function reviewInvalidDraft(pid, error) {
    const result = await Swal.fire({
      icon: "error",
      title: "\u5DF2\u4FDD\u5B58\u8349\u7A3F\u9700\u8981\u68C0\u67E5",
      text: error.message,
      showCancelButton: true,
      confirmButtonText: "\u5BFC\u51FA\u539F\u59CB\u8349\u7A3F",
      cancelButtonText: "\u53D6\u6D88",
      customClass: swalClasses
    });
    if (result.isConfirmed) downloadText(`\u6B4C\u5355-${pid}-\u539F\u59CB\u8349\u7A3F.json`, await exportRawPlaylistScript(pid), "application/json");
  }
  function normalizeIds2(ids) {
    return ids.map((id2) => String(id2));
  }
  function showOperationError(title, error) {
    return Swal.fire({
      icon: "error",
      title,
      text: error?.message || String(error),
      customClass: swalClasses
    });
  }
  function getDriftWarning(state) {
    if (!state.currentChanged) return "";
    if (state.conflicted) {
      return "\u5F53\u524D\u6B4C\u5355\u548C\u672C\u5730\u811A\u672C\u90FD\u5DF2\u53D1\u751F\u53D8\u5316\u3002\u7EE7\u7EED\u5E94\u7528\u4F1A\u4EE5\u672C\u5730\u811A\u672C\u8986\u76D6\u5F53\u524D\u6B4C\u5355\u53D8\u5316\u3002";
    }
    return "\u5F53\u524D\u6B4C\u5355\u5DF2\u504F\u79BB\u4E0A\u6B21\u5E94\u7528\u540E\u7684\u72B6\u6001\u3002\u7EE7\u7EED\u5E94\u7528\u4F1A\u4EE5\u672C\u5730\u811A\u672C\u8986\u76D6\u5F53\u524D\u6B4C\u5355\u53D8\u5316\u3002";
  }
  async function getEditorScript(saved, currentIds, resolveScript) {
    if (!saved) return buildPlaylistScript(currentIds);
    if (!saved.scriptText.trim()) return "";
    let commands;
    try {
      commands = parsePlaylistScript(saved.scriptText);
    } catch (error) {
      throw new Error(`\u5DF2\u4FDD\u5B58\u7684\u6B4C\u5355\u7F16\u6392\u811A\u672C\u65E0\u6CD5\u89E3\u6790\uFF0C\u5DF2\u505C\u6B62\u64CD\u4F5C\uFF1A${error.message || String(error)}`);
    }
    if (!commands.some((command) => command.type === "album")) {
      return buildPlaylistScript(commands.map((command) => command.id));
    }
    try {
      showToast("\u6B63\u5728\u5C06\u65E7\u7248\u4E13\u8F91\u547D\u4EE4\u5C55\u5F00\u4E3A\u6B4C\u66F2\u547D\u4EE4...");
      const expanded = await resolveScript(commands);
      return buildPlaylistScript(expanded.songIds);
    } catch (error) {
      throw new Error(`\u5DF2\u4FDD\u5B58\u7684\u4E13\u8F91\u547D\u4EE4\u65E0\u6CD5\u5B89\u5168\u5C55\u5F00\uFF0C\u5DF2\u505C\u6B62\u64CD\u4F5C\uFF1A${error.message || String(error)}`);
    }
  }
  async function editPlaylistScript(pid) {
    showToast("\u5F00\u59CB\u83B7\u53D6\u6B4C\u5355\u6B4C\u66F2...");
    let { playlist, items, originalSongIds } = await runProgressTask("\u8BFB\u53D6\u6B4C\u5355\u6B4C\u66F2", (options) => getAllSongs(pid, options));
    let saved;
    try {
      saved = await loadPlaylistScript(pid);
    } catch (error) {
      await reviewInvalidDraft(pid, error);
      return;
    }
    let currentIds = normalizeIds2(originalSongIds);
    const albumResponses = /* @__PURE__ */ new Map();
    const songItemsById = new Map(items.map((item) => [String(item.id), item]));
    const fetchAlbum = async (albumId, options = {}) => {
      if (!albumResponses.has(albumId)) {
        albumResponses.set(albumId, await fetchAlbumDetail(albumId, options));
      }
      return albumResponses.get(albumId);
    };
    const resolveScript = (commands2) => resolvePlaylistCommands(commands2, { fetchAlbum });
    const resolveSongItems = async (ids, options = {}) => {
      const missingIds = [...new Set(ids.map((id2) => String(id2)))].filter((id2) => !songItemsById.has(id2));
      if (missingIds.length) {
        for (const item of await fetchSongItems(missingIds, options)) {
          songItemsById.set(String(item.id), item);
        }
      }
      const missingAfterFetch = ids.map((id2) => String(id2)).filter((id2) => !songItemsById.has(id2));
      if (missingAfterFetch.length) {
        throw new Error(`\u6B4C\u66F2\u8BE6\u60C5\u4E0D\u5B8C\u6574\uFF0C\u7F3A\u5C11\uFF1A${missingAfterFetch.slice(0, 5).join("\u3001")}`);
      }
      return ids.map((id2) => songItemsById.get(String(id2)));
    };
    const sortSettingsPromise = Promise.all([
      loadTitleSortConfig(),
      loadDateSortSettings(),
      loadArtistSortSettings(),
      loadHeatSortConfig()
    ]).then(([title, date, artist, heat]) => ({ title, date, artist, heat }));
    const resolveCommandWithCache = async (command, plan, options = {}) => {
      if (command.type !== "sort") return resolveCommand(command, { fetchAlbum: (id2) => fetchAlbum(id2, options) });
      if (!plan || !Array.isArray(plan.songIds)) {
        throw new Error("\u6392\u5E8F\u547D\u4EE4\u7F3A\u5C11\u5F53\u524D\u6267\u884C\u65B9\u6848");
      }
      if (command.key === "random") {
        return resolveCommand(command, {
          fetchAlbum,
          sortConfig: { random: true, randomFn: Math.random }
        });
      }
      const sortItems = await resolveSongItems(plan.songIds, options);
      let quality = "";
      const settings = await sortSettingsPromise;
      const sortConfig = resolveSortConfig(command, settings);
      if (command.key === "date" || command.key === "artist" && sortConfig.artist.sortSameArtistByDate) {
        const summary = await ensurePublishTimes(sortItems, options);
        if (summary.missing) quality = `${summary.missing} \u9996\u6B4C\u66F2\u7F3A\u5C11\u53D1\u884C\u65E5\u671F\uFF0C\u5C06\u6392\u5728${sortConfig.date.missingDatePosition === "first" ? "\u6700\u524D" : "\u6700\u540E"}\u3002`;
      }
      if (command.key === "heat") {
        const metricResult = await ensureHeatMetric(sortItems, sortConfig.heat.metric, options);
        if (metricResult.missing) quality = `${metricResult.missing} \u9996\u6B4C\u66F2\u7F3A\u5C11\u6392\u5E8F\u6307\u6807\uFF0C\u5C06\u6392\u5728\u672B\u5C3E\u3002`;
      }
      return { ...await resolveCommand(command, { fetchAlbum, sortConfig, sortItems }), quality };
    };
    let initialScript;
    try {
      initialScript = await getEditorScript(saved, currentIds, resolveScript);
    } catch (error) {
      await reviewInvalidDraft(pid, error);
      return;
    }
    const state = getPlaylistScriptState(currentIds, saved);
    let draftRevision = saved?.updatedAt ?? null;
    const savedRevision = (value) => {
      draftRevision = value.updatedAt;
    };
    const saveDraft = async (scriptText2) => {
      const success = await savePlaylistScript(
        pid,
        {
          scriptText: scriptText2,
          appliedSongIds: saved?.appliedSongIds || currentIds,
          appliedScriptText: saved?.appliedScriptText ?? buildPlaylistScript(currentIds)
        },
        { expectedUpdatedAt: draftRevision, onSaved: savedRevision }
      );
      if (!success) throw new Error("\u8349\u7A3F\u4FDD\u5B58\u5931\u8D25\uFF0C\u8BF7\u5BFC\u51FA\u7F16\u8F91\u7ED3\u679C\u540E\u91CD\u8BD5");
    };
    let scriptText, commands, expanded;
    while (true) {
      const editorResult = await showPlaylistEditor(initialScript, {
        playlistName: playlist.name,
        currentCount: currentIds.length,
        currentItems: items,
        resolveScript,
        resolveCommand: resolveCommandWithCache,
        resolveSongItems,
        onSave: saveDraft,
        onDiscard: () => discardPlaylistScriptChanges(pid, saved, draftRevision),
        missingDatePosition: (await sortSettingsPromise).date.missingDatePosition,
        onMissingDateChange: async (position) => {
          const next = { ...await loadDateSortSettings(), missingDatePosition: position };
          if (!await saveDateSortSettings(next)) throw new Error("\u6392\u5E8F\u8BBE\u7F6E\u4FDD\u5B58\u5931\u8D25\uFF0C\u8BF7\u91CD\u8BD5");
          (await sortSettingsPromise).date = next;
        },
        onRefresh: async () => {
          songItemsById.clear();
          albumResponses.clear();
          clearHeatCaches();
          clearPublishTimeCache();
        },
        onReload: async (options) => {
          const latest = await getAllSongs(pid, options);
          for (const item of latest.items) songItemsById.set(String(item.id), item);
          return latest;
        },
        onReloadAccepted: (latest) => {
          playlist = latest.playlist;
          items = latest.items;
          currentIds = normalizeIds2(latest.originalSongIds);
        },
        warning: getDriftWarning(state)
      });
      if (!editorResult.isConfirmed) return;
      scriptText = editorResult.value.scriptText.replaceAll("\r\n", "\n").replaceAll("\r", "\n");
      commands = parseSongOnlyPlaylistScript(scriptText);
      try {
        showToast("\u6B63\u5728\u5C55\u5F00\u6B4C\u5355\u7F16\u6392\u811A\u672C...");
        expanded = await resolveScript(commands);
      } catch (error) {
        await showOperationError("\u811A\u672C\u5C55\u5F00\u5931\u8D25", error);
        return;
      }
      await saveDraft(scriptText);
      const previewResult = await showChangePreview({
        playlistName: playlist.name,
        beforeIds: currentIds,
        targetIds: expanded.songIds,
        items: [...items, ...await resolveSongItems(expanded.songIds)],
        cancelButtonText: "\u8FD4\u56DE\u7F16\u8F91",
        warning: getDriftWarning(state)
      });
      if (!previewResult.isConfirmed) {
        initialScript = scriptText;
        continue;
      }
      break;
    }
    let backupSaved;
    let changed = false;
    try {
      const result = await runProgressTask("\u6B63\u5728\u5199\u56DE\u5E76\u6838\u9A8C\u6B4C\u5355", (options) => commitPlaylistChange({
        pid,
        originalSongIds: currentIds,
        targetIds: expanded.songIds,
        playlistName: playlist.name,
        operation: "script",
        ...options
      }));
      backupSaved = Boolean(result.record);
      changed = result.changed;
    } catch (error) {
      await showOperationError("\u6B4C\u5355\u7F16\u6392\u672A\u5B8C\u6210\uFF08\u53EF\u4ECE\u64CD\u4F5C\u5386\u53F2\u5904\u7406\uFF09", error);
      return;
    }
    const scriptSaved = await savePlaylistScript(pid, {
      scriptText,
      appliedSongIds: expanded.songIds,
      appliedScriptText: scriptText
    }, { expectedUpdatedAt: draftRevision, preserveNewerDraft: true, onSaved: savedRevision });
    await Swal.fire({
      icon: "success",
      title: changed ? "\u6B4C\u5355\u7F16\u6392\u5B8C\u6210" : "\u6B4C\u5355\u6CA1\u6709\u53D8\u5316",
      text: `${playlist.name}
\u5171 ${expanded.songIds.length} \u9996\u6B4C\u66F2
${backupSaved ? "\u53EF\u4ECE\u5DE5\u5177\u83DC\u5355\u6062\u590D\u5199\u56DE\u524D\u987A\u5E8F\n" : ""}${scriptSaved ? "\u811A\u672C\u5DF2\u4FDD\u5B58\u5230\u5F53\u524D\u6B4C\u5355\n" : ""}\u5237\u65B0\u9875\u9762\u67E5\u770B\u65B0\u987A\u5E8F`,
      customClass: swalClasses
    });
  }

  // src/operations/transfer.js
  async function transferSongs(sourcePid) {
    const settings = await Swal.fire({
      title: "\u8DE8\u6B4C\u5355\u590D\u5236\uFF0F\u79FB\u52A8",
      html: `<div class="ncm-form-grid">
      <label class="ncm-full-width">\u76EE\u6807\u6B4C\u5355 ID<input id="transfer-destination" type="text" inputmode="numeric"></label>
      <label>\u8D77\u59CB\u5E8F\u53F7<input id="transfer-start" type="number" min="1" value="1"></label>
      <label>\u7ED3\u675F\u5E8F\u53F7\uFF08\u7559\u7A7A\u8868\u793A\u672B\u5C3E\uFF09<input id="transfer-end" type="number" min="1"></label>
      <label>\u65B9\u5F0F<select id="transfer-mode"><option value="copy">\u590D\u5236</option><option value="move">\u79FB\u52A8</option></select></label>
      <label class="ncm-full-width">\u76EE\u6807\u5DF2\u6709\u76F8\u540C\u6B4C\u66F2\u65F6<select id="transfer-duplicates"><option value="skip">\u8DF3\u8FC7\u5E76\u4FDD\u7559\u6E90\u6B4C\u66F2</option><option value="include" disabled>\u76EE\u6807\u5DF2\u6709\u4E5F\u5B8C\u6210\u79FB\u52A8</option><option value="reject">\u505C\u6B62\uFF0C\u4E0D\u505A\u66F4\u6539</option></select></label></div><p id="transfer-help" class="ncm-form-note" role="status"></p>`,
      showCancelButton: true,
      cancelButtonText: "\u53D6\u6D88",
      confirmButtonText: "\u8BFB\u53D6\u5E76\u9884\u89C8",
      customClass: swalClasses,
      didOpen: () => {
        const mode2 = document.getElementById("transfer-mode");
        const policy = document.getElementById("transfer-duplicates");
        const update = () => {
          const copy = mode2.value === "copy";
          policy.querySelector('[value="include"]').disabled = copy;
          policy.querySelector('[value="skip"]').textContent = copy ? "\u8DF3\u8FC7\u76EE\u6807\u5DF2\u6709\u6B4C\u66F2" : "\u8DF3\u8FC7\u5E76\u4FDD\u7559\u6E90\u6B4C\u66F2";
          if (copy && policy.value === "include") policy.value = "skip";
          document.getElementById("transfer-help").textContent = copy ? "\u590D\u5236\u53EA\u5411\u76EE\u6807\u52A0\u5165\u6B4C\u66F2\uFF0C\u6E90\u6B4C\u5355\u4FDD\u6301\u4E0D\u53D8\u3002" : "\u79FB\u52A8\u4F1A\u5148\u6838\u9A8C\u76EE\u6807\uFF0C\u518D\u4ECE\u6E90\u6B4C\u5355\u5220\u9664\u6B4C\u66F2\uFF1B\u4E0B\u4E00\u6B65\u4F1A\u5206\u522B\u9884\u89C8\u4E24\u4EFD\u6B4C\u5355\u7684\u53D8\u5316\u3002";
        };
        mode2.addEventListener("change", update);
        update();
      },
      preConfirm: () => {
        try {
          const destinationPid2 = document.getElementById("transfer-destination").value.trim();
          if (!/^[1-9]\d*$/.test(destinationPid2) || destinationPid2 === String(sourcePid)) throw new Error("\u8BF7\u8F93\u5165\u4E0D\u540C\u7684\u6709\u6548\u76EE\u6807\u6B4C\u5355 ID");
          const start2 = parseIntegerInput(document.getElementById("transfer-start").value, { minimum: 1 });
          const rawEnd = document.getElementById("transfer-end").value;
          const end2 = rawEnd ? parseIntegerInput(rawEnd, { minimum: start2 }) : null;
          return {
            destinationPid: destinationPid2,
            start: start2,
            end: end2,
            mode: document.getElementById("transfer-mode").value,
            existingPolicy: document.getElementById("transfer-duplicates").value
          };
        } catch (error) {
          Swal.showValidationMessage(error.message);
          return false;
        }
      }
    });
    if (!settings.isConfirmed) return;
    const { destinationPid, start, end, mode, existingPolicy } = settings.value;
    const [source, destination] = await runProgressTask("\u8BFB\u53D6\u6E90\u548C\u76EE\u6807\u6B4C\u5355", async (options) => Promise.all([getAllSongs(sourcePid, options), getAllSongs(destinationPid, options)]));
    if (start > source.items.length || (end ?? source.items.length) > source.items.length) throw new Error("\u6B4C\u66F2\u8303\u56F4\u8D85\u51FA\u6E90\u6B4C\u5355");
    const selectedIds = source.originalSongIds.slice(start - 1, end ?? source.items.length);
    const plan = planTransfer({ sourceIds: source.originalSongIds, destinationIds: destination.originalSongIds, selectedIds, mode, existingPolicy });
    const destinationPreview = await showChangePreview({
      title: "\u76EE\u6807\u6B4C\u5355\u53D8\u66F4",
      playlistName: destination.playlist.name,
      beforeIds: destination.originalSongIds,
      targetIds: plan.destinationTarget,
      items: [...source.items, ...destination.items],
      warning: `\u76EE\u6807\u5DF2\u6709 ${plan.duplicates.length} \u9996\uFF1B${mode === "move" ? `\u6E90\u6B4C\u5355\u5C06\u79FB\u9664 ${plan.removed.length} \u9996` : "\u6E90\u6B4C\u5355\u4FDD\u6301\u4E0D\u53D8"}`,
      confirmButtonText: mode === "move" ? "\u7EE7\u7EED\u67E5\u770B\u6E90\u6B4C\u5355\u53D8\u5316" : "\u786E\u8BA4\u590D\u5236"
    });
    if (!destinationPreview.isConfirmed) return;
    if (mode === "move") {
      const sourcePreview = await showChangePreview({
        title: "\u6E90\u6B4C\u5355\u53D8\u66F4",
        playlistName: source.playlist.name,
        beforeIds: source.originalSongIds,
        targetIds: plan.sourceTarget,
        items: source.items,
        warning: "\u76EE\u6807\u5199\u5165\u5E76\u6838\u9A8C\u6210\u529F\u540E\u624D\u4F1A\u79FB\u9664\u6E90\u6B4C\u66F2\u3002\u4E24\u4EFD\u6B4C\u5355\u5747\u4FDD\u5B58\u64CD\u4F5C\u8BB0\u5F55\u3002"
      });
      if (!sourcePreview.isConfirmed) return;
    }
    const result = await runProgressTask("\u6B63\u5728\u4F20\u9001\u5E76\u6838\u9A8C\u6B4C\u66F2", (options) => transferWriter.execute({
      sourcePid,
      destinationPid,
      sourceIds: source.originalSongIds,
      destinationIds: destination.originalSongIds,
      selectedIds,
      mode,
      existingPolicy,
      ...options
    }));
    await Swal.fire({ icon: "success", title: result.changed ? "\u4F20\u9001\u5B8C\u6210\uFF0C\u5DF2\u6838\u9A8C\u4E24\u4EFD\u6B4C\u5355" : "\u6CA1\u6709\u9700\u8981\u53D8\u66F4\u7684\u6B4C\u66F2", customClass: swalClasses });
  }

  // src/data/exchange.js
  var id = (value) => typeof value === "string" && /^[1-9]\d*$/.test(value);
  function assertExchangeAccount(value, accountId) {
    if (!value || value.version !== 1 || value.accountId !== accountId) throw new Error("\u4EA4\u6362\u6587\u4EF6\u7248\u672C\u6216\u8D26\u53F7\u4E0D\u5339\u914D");
  }
  function validateHistoryExchange(value, accountId) {
    assertExchangeAccount(value, accountId);
    if (value.format !== "ncm-playlist-exchange" || value.kind !== "history" || !value.histories || typeof value.histories !== "object" || Array.isArray(value.histories)) throw new Error("\u5386\u53F2\u4EA4\u6362\u6587\u4EF6\u683C\u5F0F\u65E0\u6548");
    const pids = Object.keys(value.histories).sort();
    if (!pids.length) throw new Error("\u5386\u53F2\u4EA4\u6362\u6587\u4EF6\u4E3A\u7A7A");
    for (const pid of pids) {
      if (!id(pid) || !Array.isArray(value.histories[pid])) throw new Error("\u5386\u53F2\u6B4C\u5355 ID \u6216\u5217\u8868\u683C\u5F0F\u65E0\u6548");
      const names = /* @__PURE__ */ new Set();
      for (const record of value.histories[pid]) {
        validateRecord(record);
        if (record.pid !== pid || names.has(record.id)) throw new Error("\u5386\u53F2\u6B4C\u5355\u4E0D\u5339\u914D\u6216\u7F16\u53F7\u91CD\u590D");
        names.add(record.id);
        if (record.transfer) {
          const t = record.transfer, source = pid === t.sourcePid;
          if (record.id !== t.id + (source ? ":source" : ":destination")) throw new Error("\u8DE8\u6B4C\u5355\u5386\u53F2\u8BB0\u5F55\u7F16\u53F7\u65E0\u6548");
          if (!id(t.sourcePid) || !id(t.destinationPid) || !sameOrder(record.beforeIds, source ? t.sourceBefore : t.destinationBefore) || !sameOrder(record.targetIds, source ? t.sourceTarget : t.destinationTarget)) throw new Error("\u8DE8\u6B4C\u5355\u8BB0\u5F55\u4E0E\u4F20\u9001\u5185\u5BB9\u4E0D\u4E00\u81F4");
          const other = source ? t.destinationPid : t.sourcePid;
          const mate = value.histories[other]?.find((r) => r.transfer?.id === t.id);
          if (!mate || !["sourceBefore", "destinationBefore", "sourceTarget", "destinationTarget"].every((key) => sameOrder(mate.transfer[key], t[key])) || mate.transfer.mode !== t.mode || mate.transfer.sourcePid !== t.sourcePid || mate.transfer.destinationPid !== t.destinationPid) {
            throw new Error("\u8DE8\u6B4C\u5355\u5386\u53F2\u7F3A\u5C11\u5339\u914D\u7684\u914D\u5BF9\u8BB0\u5F55");
          }
        }
      }
    }
    return pids;
  }
  function isPendingHistory(record) {
    return record.transferPending || ["pending", "running", "failed", "conflict", "restoring"].includes(record.status);
  }
  function assertHistoryMerge(existing, incoming) {
    if (existing.some(isPendingHistory)) throw new Error("\u672C\u5730\u6709\u672A\u5B8C\u6210\u5386\u53F2\uFF0C\u62D2\u7EDD\u5BFC\u5165\u8986\u76D6");
    for (const record of incoming) {
      const duplicate = existing.find((r) => r.id === record.id);
      if (duplicate && JSON.stringify(duplicate) !== JSON.stringify(record)) throw new Error("\u5386\u53F2\u7F16\u53F7\u51B2\u7A81");
    }
  }
  async function collectHistoryExchange(pid, accountId, list) {
    const histories = {}, pending = [pid];
    while (pending.length) {
      const next = pending.shift();
      if (histories[next]) continue;
      histories[next] = await list(next);
      for (const record of histories[next]) if (record.transfer) pending.push(record.transfer.sourcePid, record.transfer.destinationPid);
    }
    return { format: "ncm-playlist-exchange", version: 1, accountId, kind: "history", histories };
  }

  // src/operations/file-exchange.js
  async function exchangeFiles(pid) {
    const account = await fetchAccount();
    const accountId = String(account.account?.id || account.profile?.userId || "");
    if (!/^[1-9]\d*$/.test(accountId)) throw new Error("\u8BF7\u5148\u767B\u5F55\u540E\u4EA4\u6362\u6587\u4EF6");
    const choice = await Swal.fire({
      title: "\u4E0E CLI \u4EA4\u6362\u6587\u4EF6",
      input: "select",
      inputOptions: { settings: "\u5BFC\u51FA\u6392\u5E8F\u8BBE\u7F6E", history: "\u5BFC\u51FA\u64CD\u4F5C\u5386\u53F2\uFF08\u542B\u8DE8\u6B4C\u5355\u914D\u5BF9\u8BB0\u5F55\uFF09", import: "\u5BFC\u5165\u8BBE\u7F6E\u6216\u5386\u53F2 JSON" },
      inputValue: "settings",
      showCancelButton: true,
      confirmButtonText: "\u7EE7\u7EED",
      customClass: swalClasses
    });
    if (!choice.isConfirmed) return;
    if (choice.value === "settings") {
      const [title, date, artist, heat] = await Promise.all([loadTitleSortConfig(), loadDateSortSettings(), loadArtistSortSettings(), loadHeatSortConfig()]);
      downloadText("ncm-playlist-settings.json", JSON.stringify({ format: "ncm-playlist-settings", version: 1, accountId, settings: { title, date, artist, heat } }, null, 2), "application/json");
      return;
    }
    if (choice.value === "history") {
      const value2 = await collectHistoryExchange(String(pid), accountId, listOperationHistory);
      validateHistoryExchange(value2, accountId);
      downloadText("ncm-playlist-history.json", JSON.stringify(value2, null, 2), "application/json");
      return;
    }
    const selection = await Swal.fire({
      title: "\u9009\u62E9\u4EA4\u6362\u6587\u4EF6",
      input: "file",
      inputAttributes: { accept: ".json,application/json" },
      showCancelButton: true,
      confirmButtonText: "\u68C0\u67E5\u6587\u4EF6",
      customClass: swalClasses
    });
    if (!selection.isConfirmed || !selection.value) return;
    const file = selection.value;
    if (file.size > 50 * 1024 * 1024) throw new Error("\u4EA4\u6362\u6587\u4EF6\u8D85\u8FC7 50 MB\uFF0C\u8BF7\u62C6\u5206\u540E\u5BFC\u5165");
    const value = JSON.parse(await file.text());
    assertExchangeAccount(value, accountId);
    if (value.format === "ncm-playlist-settings") {
      if (!value.settings || typeof value.settings !== "object") throw new Error("\u6392\u5E8F\u8BBE\u7F6E\u683C\u5F0F\u65E0\u6548");
      const confirmed = await Swal.fire({
        title: "\u5BFC\u5165\u6392\u5E8F\u8BBE\u7F6E",
        text: "\u5C06\u66F4\u65B0\u5F53\u524D\u6D4F\u89C8\u5668\u4E2D\u7684\u6392\u5E8F\u504F\u597D\uFF0C\u4E0D\u4FEE\u6539\u8FDC\u7AEF\u6B4C\u5355\u3002",
        showCancelButton: true,
        confirmButtonText: "\u5BFC\u5165",
        customClass: swalClasses
      });
      if (!confirmed.isConfirmed) return;
      const results = await Promise.all([
        saveTitleSortConfig(value.settings.title),
        saveDateSortSettings(value.settings.date),
        saveArtistSortSettings(value.settings.artist),
        saveHeatSortConfig(value.settings.heat)
      ]);
      if (results.some((result) => !result)) throw new Error("\u90E8\u5206\u6392\u5E8F\u8BBE\u7F6E\u672A\u4FDD\u5B58\uFF0C\u8BF7\u68C0\u67E5\u540E\u91CD\u65B0\u5BFC\u5165");
    } else {
      const pids = validateHistoryExchange(value, accountId);
      if (!pids.includes(String(pid))) throw new Error("\u6587\u4EF6\u4E0D\u5305\u542B\u5F53\u524D\u6B4C\u5355");
      const confirmed = await Swal.fire({
        title: "\u5BFC\u5165\u64CD\u4F5C\u5386\u53F2",
        text: "\u5C06\u5408\u5E76 " + pids.length + " \u4EFD\u6B4C\u5355\u7684\u672C\u5730\u5386\u53F2\uFF0C\u4E0D\u4FEE\u6539\u8FDC\u7AEF\u6B4C\u5355\u3002\u672A\u5B8C\u6210\u8BB0\u5F55\u4F1A\u963B\u6B62\u540E\u7EED\u65B0\u4EFB\u52A1\u3002",
        showCancelButton: true,
        confirmButtonText: "\u5408\u5E76\u5386\u53F2",
        customClass: swalClasses
      });
      if (!confirmed.isConfirmed) return;
      await withPlaylistLocks(pids, async () => {
        for (const next of pids) assertHistoryMerge(await listOperationHistory(next), value.histories[next]);
        for (const next of pids) for (const record of value.histories[next]) await persistOperationRecord(record);
      });
    }
    await Swal.fire({ icon: "success", title: "\u5BFC\u5165\u5B8C\u6210", text: "\u8FDC\u7AEF\u6B4C\u5355\u6CA1\u6709\u6539\u53D8\u3002", customClass: swalClasses });
  }

  // src/ui/menu.js
  var menuActions = [
    ["playlist-script", "\u6B4C\u5355\u7F16\u8F91\u5668", editPlaylistScript],
    ["sort-by-title", "\u6309\u6807\u9898\u6392\u5E8F", sortByTitle],
    ["sort-by-date", "\u6309\u53D1\u884C\u65E5\u671F\u6392\u5E8F", sortByPublishDate],
    ["sort-by-artist", "\u6309\u6B4C\u624B\u6392\u5E8F", sortByArtist],
    ["sort-by-heat", "\u6309\u70ED\u5EA6\u6392\u5E8F", sortByHeat],
    ["sort-by-random", "\u968F\u673A\u6392\u5E8F", sortByRandom],
    ["manual-sort", "\u624B\u52A8\u6392\u5E8F", manualSortSongs],
    ["restore-last-order", "\u64CD\u4F5C\u5386\u53F2\u4E0E\u6062\u590D", restoreLastOrder],
    ["transfer-playlist", "\u8DE8\u6B4C\u5355\u590D\u5236\uFF0F\u79FB\u52A8", transferSongs],
    ["batch-move", "\u6279\u91CF\u79FB\u52A8\u6B4C\u66F2", batchMoveSongs],
    ["batch-delete", "\u6279\u91CF\u5220\u9664\u6B4C\u66F2", batchDeleteSongs],
    ["file-exchange", "\u4E0E CLI \u4EA4\u6362\u6587\u4EF6", exchangeFiles]
  ];
  var activeOperation = false;
  var menuOpen = false;
  async function showFunctionMenu(pid) {
    if (activeOperation || menuOpen) return;
    menuOpen = true;
    try {
      await Swal.fire({
        title: "\u6B4C\u5355\u6392\u5E8F\u5DE5\u5177",
        html: `<div class="ncm-sort-menu">${menuActions.map(([id2, label]) => `<button id="${id2}" class="ncm-sort-menu-button ${id2 === "batch-delete" ? "ncm-sort-menu-button-danger" : ""}">${label}</button>`).join("")}</div>`,
        showConfirmButton: false,
        showCloseButton: true,
        customClass: swalClasses,
        didOpen: () => {
          for (const [id2, , action] of menuActions) document.getElementById(id2).addEventListener("click", async () => {
            if (activeOperation) return;
            activeOperation = true;
            Swal.close();
            try {
              await action(pid);
            } catch (error) {
              console.error(error);
              await Swal.fire({
                icon: "error",
                title: error.recordId ? "\u64CD\u4F5C\u672A\u5B8C\u6210\uFF0C\u5907\u4EFD\u5DF2\u4FDD\u7559" : "\u64CD\u4F5C\u5DF2\u505C\u6B62",
                text: `${error.message || String(error)}${error.recordId ? "\n\u8BF7\u6253\u5F00\u201C\u64CD\u4F5C\u5386\u53F2\u4E0E\u6062\u590D\u201D\u7EE7\u7EED\u6267\u884C\u6216\u6062\u590D\u3002" : ""}`,
                customClass: swalClasses
              });
            } finally {
              activeOperation = false;
            }
          });
        }
      });
    } finally {
      menuOpen = false;
    }
  }

  // src/main.js
  function injectButton() {
    const pid = getPlaylistIdFromLocation();
    if (!pid) {
      document.querySelectorAll(".ncm-sort-title-btn").forEach((button2) => button2.remove());
      return;
    }
    const op = q("#content-operation");
    if (!op || op.querySelector(".ncm-sort-title-btn")) return;
    const button = document.createElement("a");
    button.className = "u-btn2 u-btn2-1 ncm-sort-title-btn";
    button.style.marginLeft = "8px";
    button.innerHTML = "<i>\u6B4C\u5355\u6392\u5E8F\u5DE5\u5177</i>";
    button.href = "#";
    button.addEventListener("click", (event) => {
      event.preventDefault();
      const currentPid = getPlaylistIdFromLocation();
      if (currentPid) showFunctionMenu(currentPid);
    });
    op.appendChild(button);
  }
  installStyles();
  var frame = 0;
  var schedule = () => {
    if (!frame) frame = requestAnimationFrame(() => {
      frame = 0;
      injectButton();
    });
  };
  var observer = new MutationObserver(schedule);
  var connect = () => {
    observer.observe(document.documentElement, { childList: true, subtree: true });
    schedule();
  };
  window.addEventListener("hashchange", schedule);
  window.addEventListener("popstate", schedule);
  window.addEventListener("pageshow", connect);
  window.addEventListener("pagehide", () => {
    observer.disconnect();
    cancelAnimationFrame(frame);
    frame = 0;
  });
  connect();
})();
