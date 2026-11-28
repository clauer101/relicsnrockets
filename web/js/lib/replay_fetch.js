/**
 * Download a battle replay with progress, shared by the classic replay view
 * (views/replay.js) and the 3D world (world/controllers/replay.js).
 *
 * GET /api/replays/{key} may answer with a gzip body (Content-Type gzip);
 * progress counts the compressed bytes against Content-Length.
 */

import { rest } from '../rest.js';

/**
 * @param {string} key  replay key, e.g. '20260101_120000_42'
 * @param {{onProgress?:(received:number, total:number) => void}} [opts]
 *   onProgress: called once when the headers arrive and after every chunk;
 *   `total` is 0 when the server sends no Content-Length
 * @returns {Promise<{events:{t:number, type:string}[]}>}
 */
export async function fetchReplay(key, { onProgress } = {}) {
  const headers = {};
  const token = localStorage.getItem('e3_jwt_token');
  if (token) headers.Authorization = `Bearer ${token}`;
  const url = `/api/replays/${encodeURIComponent(key)}`;
  const response = await fetch(rest.baseUrl ? `${rest.baseUrl}${url}` : url, { headers });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);

  const total = parseInt(response.headers.get('Content-Length') || '0', 10);
  const isGzip = (response.headers.get('Content-Type') || '').includes('gzip');
  onProgress?.(0, total);

  const reader = response.body.getReader();
  const chunks = [];
  let received = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    received += value.length;
    onProgress?.(received, total);
  }

  let bytes = concat(chunks, received);
  if (isGzip && typeof DecompressionStream !== 'undefined') {
    const out = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip')).getReader();
    const parts = [];
    let length = 0;
    for (;;) {
      const { done, value } = await out.read();
      if (done) break;
      parts.push(value);
      length += value.length;
    }
    bytes = concat(parts, length);
  }
  return JSON.parse(new TextDecoder().decode(bytes));
}

function concat(chunks, length) {
  const out = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) {
    out.set(chunk, offset);
    offset += chunk.length;
  }
  return out;
}
