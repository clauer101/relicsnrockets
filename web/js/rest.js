/**
 * RestClient — HTTP/REST communication with the game server.
 *
 * Handles all economy / non-realtime requests via REST endpoints,
 * while the WebSocket connection (ApiClient) remains for real-time
 * battle push messages.
 *
 * Token management:
 *   - JWT token stored in localStorage
 *   - Automatically attached as Authorization: Bearer header
 *   - On 401 response, emits 'rest:unauthorized' event
 *
 * Usage:
 *   import { rest } from './rest.js';
 *   rest.init('http://localhost:8080');
 *   const resp = await rest.login('user', 'pass');
 *   const summary = await rest.getSummary();
 */

import { state } from './state.js';
import { eventBus } from './events.js';

const TOKEN_KEY = 'e3_jwt_token';

/** Build a `?q0=&r0=&q1=&r1=` query string from viewport bounds, or '' if absent. */
function _boundsQuery(bounds) {
  if (!bounds) return '';
  const { q0, r0, q1, r1 } = bounds;
  if ([q0, r0, q1, r1].some(v => v == null || !Number.isFinite(v))) return '';
  return `?q0=${q0 | 0}&r0=${r0 | 0}&q1=${q1 | 0}&r1=${r1 | 0}`;
}

/** Stable per-install UUID stored in localStorage. Survives tab/session changes,
 *  lost on localStorage clear but not on VPN switch. */
function _getDeviceId() {
  const KEY = 'e3_device_id';
  let id = localStorage.getItem(KEY);
  if (!id) {
    id = ([1e7] + -1e3 + -4e3 + -8e3 + -1e11).replace(/[018]/g, c =>
      (c ^ crypto.getRandomValues(new Uint8Array(1))[0] & 15 >> c / 4).toString(16));
    localStorage.setItem(KEY, id);
  }
  return id;
}

/** Canvas fingerprint: GPU/font rendering differences produce unique pixel patterns. */
function _canvasFingerprint() {
  try {
    const c = document.createElement('canvas');
    c.width = 200; c.height = 40;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#f60'; ctx.fillRect(0, 0, 200, 40);
    ctx.fillStyle = '#069';
    ctx.font = '14px Arial';
    ctx.fillText('relics★rockets♫', 4, 28);
    ctx.strokeStyle = 'rgba(100,200,50,0.8)';
    ctx.arc(100, 20, 15, 0, Math.PI * 2);
    ctx.stroke();
    return c.toDataURL().slice(-32); // last 32 chars encode GPU-specific pixel data
  } catch { return ''; }
}

function _deviceFingerprint() {
  const raw = [
    navigator.userAgent,
    screen.width, screen.height, screen.colorDepth, screen.pixelDepth,
    Intl.DateTimeFormat().resolvedOptions().timeZone,
    navigator.language,
    navigator.hardwareConcurrency || 0,
    navigator.deviceMemory || 0,
    navigator.platform || '',
    _canvasFingerprint(),
  ].join('|');
  // Two independent hash passes → 64-bit hex for lower collision rate
  let h1 = 0x9e3779b9, h2 = 0x6c62272e;
  for (let i = 0; i < raw.length; i++) {
    const c = raw.charCodeAt(i);
    h1 = (Math.imul(31, h1) + c) | 0;
    h2 = (Math.imul(37, h2) ^ c) | 0;
  }
  return (h1 >>> 0).toString(16).padStart(8, '0') + (h2 >>> 0).toString(16).padStart(8, '0');
}

class RestClient {
  constructor() {
    /** @type {string} */
    this.baseUrl = '';
    /** @type {number} ms before a request times out */
    this.timeout = 15000;
  }

  /**
   * Set the base URL for the REST API.
   * @param {string} baseUrl  e.g. 'http://localhost:8080'
   */
  init(baseUrl) {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  // ── Token Management ──────────────────────────────────────

  /** @returns {string|null} */
  getToken() {
    return localStorage.getItem(TOKEN_KEY);
  }

  /** @param {string} token */
  setToken(token) {
    localStorage.setItem(TOKEN_KEY, token);
  }

  clearToken() {
    localStorage.removeItem(TOKEN_KEY);
  }

  /** @returns {boolean} */
  get hasToken() {
    return !!this.getToken();
  }

  // ── Low-level HTTP ────────────────────────────────────────

  /**
   * Generic fetch wrapper with auth header and timeout.
   * @param {string} method  HTTP method
   * @param {string} path    e.g. '/api/empire/summary'
   * @param {object} [body]  JSON body (for POST/PUT)
   * @returns {Promise<object>} parsed JSON response
   */
  async _fetch(method, path, body) {
    const url = `${this.baseUrl}${path}`;
    const headers = { 'Content-Type': 'application/json' };
    const token = this.getToken();
    if (token) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeout);

    try {
      const resp = await fetch(url, {
        method,
        headers,
        body: body !== undefined ? JSON.stringify(body) : undefined,
        signal: controller.signal,
      });

      clearTimeout(timer);

      if (resp.status === 401) {
        this.clearToken();
        eventBus.emit('rest:unauthorized');
        throw new Error('Unauthorized — token expired or invalid');
      }

      if (!resp.ok) {
        const detail = await resp.json().catch(() => ({}));
        throw new Error(detail.detail || `HTTP ${resp.status}`);
      }

      return await resp.json();
    } catch (err) {
      clearTimeout(timer);
      if (err.name === 'AbortError') {
        throw new Error(`Request timeout: ${method} ${path}`);
      }
      throw err;
    }
  }

  /** @returns {Promise<object>} */
  _get(path) {
    return this._fetch('GET', path);
  }

  /** @returns {Promise<object>} */
  _post(path, body) {
    return this._fetch('POST', path, body);
  }

  /** @returns {Promise<object>} */
  _put(path, body) {
    return this._fetch('PUT', path, body);
  }

  /** @returns {Promise<object>} */
  _delete(path) {
    return this._fetch('DELETE', path, null);
  }

  // ── Auth ──────────────────────────────────────────────────

  /**
   * Login via REST. Stores JWT token on success.
   * @param {string} username
   * @param {string} password
   * @returns {Promise<object>} { success, uid, token, summary?, reason? }
   */
  async login(username, password) {
    const fp = _deviceFingerprint();
    const device_id = _getDeviceId();
    const resp = await this._post('/api/auth/login', { username, password, fingerprint: fp, device_id });
    if (resp.success && resp.token) {
      this.setToken(resp.token);
      localStorage.setItem('e3_username', username);
      state.setAuth(resp.uid, username);
      if (resp.summary) {
        state.setSummary(resp.summary);
      }
    }
    return resp;
  }

  /**
   * Signup via REST.
   * @param {string} username
   * @param {string} password
   * @param {string} [email]
   * @param {string} [empire_name]
   * @returns {Promise<object>}
   */
  async signup(username, password, email, empire_name) {
    return this._post('/api/auth/signup', { username, password, email, empire_name });
  }

  /**
   * Logout — clear token and auth state.
   */
  logout() {
    this.clearToken();
    localStorage.removeItem('e3_username');
    state.clearAuth();
  }

  /**
   * Try auto-login from URL params or stored token.
   * If a token exists, validates by fetching summary.
   * Falls back to credential-based login.
   * @returns {Promise<boolean>}
   */
  async tryAutoLogin() {
    // Check URL params first
    const params = new URLSearchParams(window.location.search);
    const username = params.get('user');
    const password = params.get('pwd');

    if (username && password) {
      try {
        const resp = await this.login(username, password);
        window.history.replaceState({}, '', window.location.pathname + window.location.hash);
        return resp.success;
      } catch (err) {
        console.warn('[RestClient] auto-login via URL params failed:', err.message);
        return false;
      }
    }

    // If we have a stored token, validate it
    if (this.hasToken) {
      try {
        const summary = await this.getSummary();
        if (summary) {
          state.setAuth(summary.uid, summary.name);
          localStorage.setItem('e3_username', summary.name);
          state.setSummary(summary);
          return true;
        }
      } catch (err) {
        console.warn('[RestClient] stored token validation failed:', err.message);
        if (err.message.includes('Unauthorized')) {
          // Explicit 401: token invalid/expired — log out
          this.clearToken();
        } else {
          // Transient error (502, network, timeout): keep the token and stay logged in
          // with the cached username so the router doesn't redirect to login.
          const cachedUsername = localStorage.getItem('e3_username') || '';
          if (cachedUsername) {
            state.setAuth(0, cachedUsername);
            return true;
          }
        }
      }
    }

    // Fall back to stored credentials (for migration from old WS-only flow)
    const savedRaw = sessionStorage.getItem('e3_credentials');
    if (savedRaw) {
      try {
        const saved = JSON.parse(savedRaw);
        if (saved.username && saved.password) {
          const resp = await this.login(saved.username, saved.password);
          return resp.success;
        }
      } catch (err) {
        console.warn('[RestClient] credential-based auto-login failed:', err.message);
      }
    }

    return false;
  }

  // ── Empire Queries ────────────────────────────────────────

  /** @returns {Promise<object>} */
  async getSummary() {
    const resp = await this._get('/api/empire/summary');
    if (!resp.error) state.setSummary(resp);
    return resp;
  }

  /** @returns {Promise<object>} */
  async getItems() {
    const resp = await this._get('/api/empire/items');
    state.setItems(resp);
    return resp;
  }

  /** @returns {Promise<object>} */
  async getEffectSources() {
    return this._get('/api/empire/effect-sources');
  }

  /** @returns {Promise<object>} */
  async getMilitary() {
    const resp = await this._get('/api/empire/military');
    state.setMilitary(resp);
    return resp;
  }

  /**
   * Get all known empires sorted by culture points.
   * @returns {Promise<{empires: Array<{uid:number, name:string, culture:number, is_self:boolean}>}>}
   */
  async getEmpires() {
    return this._get('/api/empires');
  }

  /**
   * Fetch empires with their world-positioned tiles for the global map.
   * @param {{q0:number,r0:number,q1:number,r1:number}} [bounds] World-space
   *   viewport bounds; when given the response is clipped to that rectangle.
   * @returns {Promise<{empires: Array}>}
   */
  async getGlobalMap(bounds) {
    return this._get('/api/global-map' + _boundsQuery(bounds));
  }

  /**
   * Fetch non-owned fog/enemy tiles near the empire border.
   * @param {{q0:number,r0:number,q1:number,r1:number}} [bounds] Defender-local
   *   viewport bounds; when given only tiles inside that rectangle are returned.
   */
  async getMapNeighbors(bounds, spectating = false, defenderUid = null) {
    const q = _boundsQuery(bounds);
    const sep = q ? '&' : '?';
    let extra = spectating ? sep + 'spectating=1' : '';
    if (spectating && defenderUid != null) extra += '&defender_uid=' + defenderUid;
    return this._get('/api/map/neighbors' + q + extra);
  }

  /**
   * Resolve an empire name or UID string to a numeric UID.
   * Accepts:
   *   - a numeric string  → parsed directly as UID
   *   - a text string     → matched case-insensitively against empire name
   *                         or username from the empire list
   * @param {string} query
   * @returns {Promise<{uid: number, name: string}>}
   * @throws {Error} if not found
   */
  async resolveEmpire(query) {
    const q = query.trim();
    if (!q) throw new Error('Kein Empfänger angegeben.');

    // Pure number → treat as UID directly
    if (/^\d+$/.test(q)) {
      const uid = parseInt(q, 10);
      // Try to get the display name from the empire list
      try {
        const resp = await this.getEmpires();
        const found = (resp.empires || []).find((e) => e.uid === uid);
        return { uid, name: found ? found.name : `UID ${uid}` };
      } catch (_) {
        return { uid, name: `UID ${uid}` };
      }
    }

    // Text → search by empire name or username
    const resp = await this.getEmpires();
    const empires = resp.empires || [];
    const ql = q.toLowerCase();
    const match =
      empires.find((e) => e.name.toLowerCase() === ql) ||
      empires.find((e) => (e.username || '').toLowerCase() === ql) ||
      empires.find((e) => e.name.toLowerCase().startsWith(ql)) ||
      empires.find((e) => (e.username || '').toLowerCase().startsWith(ql));
    if (!match) throw new Error(`Kein Empire gefunden: "${q}"`);
    return { uid: match.uid, name: match.name };
  }

  // ── Messages ──────────────────────────────────────────────

  /**
   * Fetch inbox + sent messages for the current player.
   * @returns {Promise<{inbox: Array, sent: Array, unread: number}>}
   */
  async getMessages() {
    return this._get('/api/messages');
  }

  async getTrophies() {
    return this._get('/api/empire/trophies');
  }

  /**
   * Send a message to another player.
   * @param {number} toUid
   * @param {string} body
   * @returns {Promise<{success: boolean, message?: object, error?: string}>}
   */
  async sendMessage(toUid, body) {
    // toUid=null/0 → global chat
    return this._post('/api/messages', { to_uid: toUid || 0, body });
  }

  /**
   * Submit AI battle difficulty feedback (too_easy / too_hard).
   * Sends a message from AI UID 0 to admin UID 4.
   * @param {string} armyName
   * @param {'too_easy'|'too_hard'} rating
   */
  async battleFeedback(armyName, rating) {
    return this._post('/api/battle-feedback', { army_name: armyName, rating });
  }

  /**
   * Mark a message as read.
   * @param {number} msgId
   * @returns {Promise<{success: boolean}>}
   */
  async markMessageRead(msgId) {
    return this._post(`/api/messages/${msgId}/read`, {});
  }

  // ── Replays ───────────────────────────────────────────────

  /**
   * Fetch a battle replay by replay key (e.g. '20260101_120000_42').
   * @param {string} replayKey
   * @returns {Promise<{bid: number, replay_key: string, defender_uid: number, attacker_uid: number, events: Array}>}
   */
  async getReplay(replayKey) {
    return this._get(`/api/replays/${replayKey}`);
  }

  /**
   * List available replays (metadata only).
   * @returns {Promise<{replays: Array}>}
   */
  async getReplays() {
    return this._get('/api/replays');
  }

  /**
   * Immediately end siege phase for an incoming attack (defender only).
   * @param {number} attackId
   * @returns {Promise<{success: boolean, attack_id?: number, phase?: string, error?: string}>}
   */
  async skipSiege(attackId) {
    return this._post(`/api/attack/${attackId}/skip-siege`, {});
  }

  // ── Era Map (public, no auth) ────────────────────────────

  /**
   * Fetch era groupings for all item categories.
   * @returns {Promise<{eras: string[], labels_en: object, knowledge: object, buildings: object, structures: object, critters: object}>}
   */
  async getEraMap() {
    return this._get('/api/era-map');
  }

  async getSeasonResults() {
    return this._get('/api/season-results');
  }

  /**
   * All-time culture ranking across every season.
   * @returns {Promise<{current_season: number, seasons: object[], self_rank: number|null, total: number, ranking: object[]}>}
   */
  async getEternalRanking() {
    return this._get('/api/empires/eternal');
  }

  // ── Building / Research ───────────────────────────────────

  /**
   * Queue a building or research item. A building started for the first time
   * needs the anchor tile of its footprint.
   * @param {string} iid Item IID
   * @param {number} [q] anchor tile (new buildings)
   * @param {number} [r]
   * @returns {Promise<object>}
   */
  async buildItem(iid, q, r) {
    return this._post('/api/empire/build', q == null ? { iid } : { iid, q, r });
  }

  /**
   * Valid anchor tiles for placing or moving a building (server-validated).
   * @param {string} iid
   * @returns {Promise<{success:boolean, footprint:number[][], current:number[]|null,
   *                    anchors:number[][], reasons:Object<string,string>}>}
   */
  async buildingSpots(iid) {
    return this._get(`/api/empire/building/spots?iid=${encodeURIComponent(iid)}`);
  }

  /** Move a placed building (free). Resolves with the new tiles and path. */
  async moveBuilding(iid, q, r) {
    return this._post('/api/empire/building/move', { iid, q, r });
  }

  /** Valid tiles a placed tower on (q, r) can move to (same shape as buildingSpots). */
  async towerSpots(q, r) {
    return this._get(`/api/empire/tower/spots?q=${q}&r=${r}`);
  }

  /** Valid tiles for a tower that is not placed yet. */
  async newTowerSpots(iid) {
    return this._get(`/api/empire/tower/spots?iid=${encodeURIComponent(iid)}`);
  }

  /** Move a tower; free of charge, keeps its target mode. */
  async moveTower(fromQ, fromR, q, r) {
    return this._post('/api/empire/tower/move', { from_q: fromQ, from_r: fromR, q, r });
  }

  async cancelBuild() {
    return this._delete('/api/empire/build');
  }

  async cancelResearch() {
    return this._delete('/api/empire/research');
  }

  async renameEmpire(name) {
    return this._post('/api/empire/rename', { name });
  }

  async changePassword(currentPassword, newPassword) {
    return this._post('/api/auth/change-password', {
      current_password: currentPassword, new_password: newPassword,
    });
  }

  async changeEmail(currentPassword, newEmail) {
    return this._post('/api/auth/change-email', {
      current_password: currentPassword, new_email: newEmail,
    });
  }

  async forgotPassword(identifier) {
    return this._post('/api/auth/forgot-password', { identifier });
  }

  async resetPassword(token, newPassword) {
    return this._post('/api/auth/reset-password', { token, new_password: newPassword });
  }

  // ── Citizens ──────────────────────────────────────────────

  /**
   * Upgrade citizen count.
   * @returns {Promise<object>}
   */
  async upgradeCitizen() {
    return this._post('/api/empire/citizen/upgrade', {});
  }

  /**
   * Reassign citizen roles.
   * @param {object} citizens e.g. { merchant: 2, scientist: 1, artist: 0 }
   * @returns {Promise<object>}
   */
  async changeCitizen(citizens) {
    return this._put('/api/empire/citizen', citizens);
  }

  // ── Map ───────────────────────────────────────────────────

  /** @returns {Promise<object>} */
  async loadMap() {
    return this._get('/api/map');
  }

  /**
   * @param {object} tiles
   * @returns {Promise<object>}
   */
  async saveMap(tiles) {
    return this._put('/api/map', { tiles });
  }

  /**
   * Buy a void tile (convert to empty land).
   * @param {number} q - hex coordinate q
   * @param {number} r - hex coordinate r
   * @returns {Promise<object>}
   */
  async buyTile(q, r) {
    return this._post('/api/map/buy-tile', { q, r });
  }

  // ── Army ──────────────────────────────────────────────────

  /**
   * Create a new army.
   * @param {string} name
   * @returns {Promise<object>}
   */
  async createArmy(name) {
    return this._post('/api/army', { name });
  }

  /**
   * Rename an army.
   * @param {number} aid
   * @param {string} name
   * @returns {Promise<object>}
   */
  async changeArmy(aid, name) {
    return this._put(`/api/army/${aid}`, { name });
  }

  /**
   * Toggle whether this army's attacks apply the owner's siege corruption.
   * Disabled means the attack serves the full, unshortened siege.
   * @param {number} aid
   * @param {boolean} enabled
   * @returns {Promise<object>}
   */
  async setArmySiegeCorruption(aid, enabled) {
    return this._put(`/api/army/${aid}/siege-corruption`, { enabled });
  }

  /**
   * Add a wave to an army.
   * @param {number} aid
   * @returns {Promise<object>}
   */
  async addWave(aid) {
    return this._post(`/api/army/${aid}/wave`, {});
  }

  /**
   * Change critter type / slots in a wave.
   * @param {number} aid
   * @param {number} waveNumber
   * @param {string} [critterIid]
   * @param {number} [slots]
   * @returns {Promise<object>}
   */
  async changeWave(aid, waveNumber, critterIid, slots) {
    const body = {};
    if (critterIid) body.critter_iid = critterIid;
    if (slots !== undefined) body.slots = slots;
    return this._put(`/api/army/${aid}/wave/${waveNumber}`, body);
  }

  /**
   * Buy a new wave for an army with gold.
   * @param {number} aid - army ID
   * @returns {Promise<object>}
   */
  async buyWave(aid) {
    return this._post('/api/army/buy-wave', { aid });
  }

  /**
   * Buy an additional critter slot for a wave with gold.
   * @param {number} aid - army ID
   * @param {number} waveNumber - wave index (0-based)
   * @returns {Promise<object>}
   */
  async buyCritterSlot(aid, waveNumber) {
    return this._post('/api/army/buy-critter-slot', { aid, wave_number: waveNumber });
  }

  async buyWaveEra(aid, waveNumber) {
    return this._post('/api/army/buy-wave-era', { aid, wave_number: waveNumber });
  }

  /**
   * Assign or remove a ruler from a wave.
   * @param {number} aid - army ID
   * @param {number} waveNumber - wave index (0-based)
   * @param {string} rulerIid - ruler type e.g. "SCIENCE", or "" to remove
   * @returns {Promise<object>}
   */
  async setRulerWave(aid, waveNumber, rulerIid) {
    return this._post('/api/army/set-ruler-wave', { aid, wave_number: waveNumber, ruler_iid: rulerIid });
  }

  async reorderWaves(aid, waveIds) {
    return this._put(`/api/army/${aid}/wave-order`, { wave_ids: waveIds });
  }

  /**
   * Workshop rows: unlocked towers / critters with upgrade levels, current and
   * next stat values and the next level's price (all server-computed).
   * @returns {Promise<object>}
   */
  async getWorkshop() {
    const resp = await this._get('/api/empire/workshop');
    state.setWorkshop(resp);
    return resp;
  }

  async buyItemUpgrade(iid, stat) {
    return this._post('/api/item/buy-upgrade', { iid, stat });
  }

  // ── Attack ────────────────────────────────────────────────

  /**
   * Launch an attack.
   * @param {number} targetUid
   * @param {number} armyAid
   * @returns {Promise<object>}
   */
  async attackOpponent(targetUid, armyAid) {
    return this._post('/api/attack', { target_uid: targetUid, army_aid: armyAid });
  }

  async spyAttack(targetUid) {
    return this._post('/api/spy-attack', { target_uid: targetUid });
  }

  /**
   * Fetch all of the current player's stored latest-per-target spy reports.
   * @returns {Promise<{reports: Array<object>}>}
   */
  async getSpyReports() {
    return this._get('/api/spy-reports');
  }

  /**
   * Toggle the current player's alliance declaration toward targetUid.
   * @param {number} targetUid
   * @returns {Promise<object>}
   */
  async toggleAlliance(targetUid) {
    return this._post('/api/diplomacy/alliance', { target_uid: targetUid });
  }

  /**
   * Decline an alliance request received from targetUid, without touching
   * the current player's own declarations (e.g. an existing alliance elsewhere).
   * @param {number} targetUid
   * @returns {Promise<object>}
   */
  async declineAlliance(targetUid) {
    return this._post('/api/diplomacy/alliance/decline', { target_uid: targetUid });
  }

  async rulerSkillUp(skill) {
    return this._post('/api/empire/ruler/skill-up', { skill });
  }

  async chooseRuler(rulerIid) {
    return this._post('/api/empire/ruler/choose', { ruler_iid: rulerIid });
  }

  /**
   * Ruler catalog without auth — for the pre-login landing page. Same data as
   * the `rulers` block of getItems(), so the public page always matches config.
   */
  async getPublicRulers() {
    return this._get('/api/empire/rulers');
  }

  /**
   * Atomically swap the current ruler for a different one. Resets XP, level
   * and skill points. Single call by design — a dismiss-then-choose sequence
   * could strand the empire without a ruler if the second call never landed.
   */
  async changeRuler(rulerIid) {
    return this._post('/api/empire/ruler/change', { ruler_iid: rulerIid });
  }

  async rulerAuraChoice(auraEffect) {
    return this._post('/api/empire/ruler/aura-choice', { aura_effect: auraEffect });
  }

  // ── WebSocket URL helper ──────────────────────────────────

  /**
   * Returns the WebSocket URL with JWT token as query param
   * for authenticated WS connections.
   * @param {string} wsBaseUrl  e.g. 'ws://localhost:8765'
   * @returns {string}
   */
  getAuthenticatedWsUrl(wsBaseUrl) {
    const token = this.getToken();
    if (token) {
      return `${wsBaseUrl}?token=${encodeURIComponent(token)}`;
    }
    return wsBaseUrl;
  }
}

/** Singleton instance */
const rest = new RestClient();
export { rest, RestClient };
