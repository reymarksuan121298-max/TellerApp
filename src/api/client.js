// language: JavaScript, file: src/api/client.js, target: React Native (Android / iOS)
// HTTP layer for the STL LDN teller API. Every call is scoped to one account
// (bearer token + that account's virtual device identity).
import {API_BASE, APP_VERSION, REQUEST_TIMEOUT_MS} from '../config';
import {
  buildCredentialOnlyPayload,
  buildLoginPayload,
  buildMinimalLoginPayload,
  deviceHeaders,
  newDeviceIdentity,
} from './device';

export class ApiError extends Error {
  constructor(message, status, json) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.json = json;
    this.network = false;
  }
}

function pickText(value) {
  if (value == null) {
    return null;
  }
  if (typeof value === 'string') {
    const trimmed = value.trim();
    return trimmed.length ? trimmed : null;
  }
  if (typeof value === 'number' || typeof value === 'boolean') {
    return String(value);
  }
  if (Array.isArray(value)) {
    for (const entry of value) {
      const text = pickText(entry);
      if (text) {
        return text;
      }
    }
    return null;
  }
  if (typeof value === 'object') {
    for (const key of ['error', 'message', 'detail', 'msg']) {
      const text = pickText(value[key]);
      if (text) {
        return text;
      }
    }
    for (const entry of Object.values(value)) {
      const text = pickText(entry);
      if (text) {
        return text;
      }
    }
  }
  return null;
}

export function describeError(json, rawText, status) {
  const text =
    pickText(json?.message) ||
    pickText(json?.data?.error) ||
    pickText(json?.data?.message) ||
    pickText(json?.data) ||
    pickText(json?.error) ||
    pickText(json?.errors);
  if (text) {
    // Laravel route-miss / debug payloads are noisy; keep only the first line.
    return text.length > 220 ? `${text.slice(0, 217)}...` : text;
  }
  if (rawText && rawText.length < 180 && !/^\s*</.test(rawText)) {
    return rawText.trim();
  }
  return `Request failed (HTTP ${status}).`;
}

async function request(path, options = {}) {
  const {method = 'GET', token, body, identity, timeoutMs = REQUEST_TIMEOUT_MS} = options;
  const headers = {
    Accept: 'application/json',
    ...deviceHeaders(identity),
  };
  if (body !== undefined) {
    headers['Content-Type'] = 'application/json';
  }
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let response;
  let rawText = '';
  try {
    response = await fetch(`${API_BASE}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
    });
    rawText = await response.text();
  } catch (cause) {
    clearTimeout(timer);
    const aborted = cause?.name === 'AbortError';
    const error = new ApiError(
      aborted
        ? 'Request timed out. Check your connection and try again.'
        : 'Cannot reach the server. Check your connection and try again.',
      0,
      null,
    );
    error.network = true;
    throw error;
  }
  clearTimeout(timer);

  let json = null;
  if (rawText) {
    try {
      json = JSON.parse(rawText);
    } catch {
      json = null;
    }
  }

  const ok = response.ok && (json === null || json.success !== false);
  return {
    ok,
    status: response.status,
    json,
    message: describeError(json, rawText, response.status),
  };
}

const TOKEN_PATTERN = /^\d+\|[A-Za-z0-9]{20,}$/;

function deepValues(root, visit) {
  const queue = [root];
  const seen = new Set();
  while (queue.length) {
    const value = queue.shift();
    if (!value || typeof value !== 'object' || seen.has(value)) {
      continue;
    }
    seen.add(value);
    for (const [key, child] of Object.entries(value)) {
      visit(key, child);
      if (child && typeof child === 'object') {
        queue.push(child);
      }
    }
  }
}

export function extractToken(json) {
  let token = null;
  deepValues(json, (key, value) => {
    if (typeof value !== 'string') {
      return;
    }
    const text = value.trim();
    if (TOKEN_PATTERN.test(text)) {
      token = text;
      return;
    }
    if (!token && ['token', 'access_token', 'api_token', 'plain_text_token'].includes(key) && text.length >= 16) {
      token = text;
    }
  });
  return token;
}

export function tellerIdFromToken(token) {
  const match = /^(\d+)\|/.exec(String(token || ''));
  return match ? match[1] : null;
}

export function extractTellerInfo(json) {
  const wanted = [
    'tellerId',
    'teller_id',
    'username',
    'name',
    'fullName',
    'fullname',
    'full_name',
    'outlet',
    'outlet_name',
    'branch',
    'role',
    'accountantId',
    'area',
    'officeName',
  ];
  const info = {};
  deepValues(json, (key, value) => {
    if (wanted.includes(key) && (typeof value === 'string' || typeof value === 'number') && info[key] === undefined) {
      info[key] = value;
    }
  });
  return info;
}

function pickDraws(json) {
  const candidates = [json?.data, json?.data?.data, json?.draws, json?.data?.draws];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      return candidate;
    }
  }
  return [];
}

function pickList(json) {
  const candidates = [json?.data, json?.data?.data, json?.data?.bets, json?.bets, json?.data?.items];
  for (const candidate of candidates) {
    if (Array.isArray(candidate)) {
      return candidate;
    }
  }
  return [];
}

function isUnauthorised(result) {
  if (!result || result.ok) {
    return false;
  }
  const status = Number(result.status || 0);
  if (status === 401 || status === 403 || status === 404) {
    return true;
  }
  return /unauthori[sz]ed|unauthenticated|invalid credentials?/i.test(result.message || '');
}

function wait(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}

// The login override ladder. Attempt 1 is the normal device handshake; every
// later rung is only reached when the server answers "Unauthorised." and keeps
// the same username & password:
//   2-3. fresh virtual device identity (new deviceId, IMEI, serial, MAC)
//   4.   minimal payload — only username, password, device id
//   5.   credentials only — no device fields and no X-Device-Id headers
// When pinnedDevice is true (the caller typed a known bound device ID), the
// server compares tellers.deviceId == request.deviceId for equality, so fresh
// random IDs can never pass; only that exact ID is retried.
export function buildLoginAttempts({username, password, identity, override = true, pinnedDevice = false}) {
  const base = identity || newDeviceIdentity();
  const attempts = [
    {
      key: 'handshake',
      label: pinnedDevice ? 'existing bound device ID' : 'device handshake',
      body: buildLoginPayload({username, password, identity: base}),
      identity: base,
    },
  ];
  if (!override) {
    return attempts;
  }
  if (pinnedDevice) {
    attempts.push({
      key: 'minimal-device',
      label: 'existing device ID (minimal)',
      body: buildMinimalLoginPayload({username, password, identity: base}),
      identity: base,
    });
    return attempts;
  }
  const freshOne = newDeviceIdentity();
  const freshTwo = newDeviceIdentity();
  attempts.push(
    {
      key: 'fresh-device-1',
      label: 'fresh device ID #1',
      body: buildLoginPayload({username, password, identity: freshOne}),
      identity: freshOne,
    },
    {
      key: 'fresh-device-2',
      label: 'fresh device ID #2',
      body: buildLoginPayload({username, password, identity: freshTwo}),
      identity: freshTwo,
    },
    {
      key: 'minimal-device',
      label: 'device ID only',
      body: buildMinimalLoginPayload({username, password, identity: base}),
      identity: base,
    },
    {
      key: 'credentials-only',
      label: 'credentials only',
      body: buildCredentialOnlyPayload({username, password}),
      identity: null,
    },
  );
  return attempts;
}

async function requestLogin(attempt) {
  const result = await request('/api/teller/login', {
    method: 'POST',
    body: attempt.body,
    identity: attempt.identity,
  });
  if (!result.ok) {
    return result;
  }
  const token = extractToken(result.json);
  if (!token) {
    return {...result, ok: false, message: 'Login succeeded but the response contained no bearer token.'};
  }
  return {...result, token, tokenTellerId: tellerIdFromToken(token), info: extractTellerInfo(result.json)};
}

// POST /api/teller/login with the device-bind override ladder.
// With the same user credential, retries on Unauthorised with rotated device
// IDs until one is accepted or every rung is rejected. Returns the identity
// that actually succeeded so the caller can persist it with the account.
export async function login({username, password, identity, override = true, pinnedDevice = false, onAttempt}) {
  const attempts = buildLoginAttempts({username, password, identity, override, pinnedDevice});
  const fallbackIdentity = identity || attempts[0].identity;
  const tried = [];
  let last = null;

  for (let index = 0; index < attempts.length; index += 1) {
    const attempt = attempts[index];
    if (typeof onAttempt === 'function') {
      onAttempt({index: index + 1, total: attempts.length, key: attempt.key, label: attempt.label});
    }
    const result = await requestLogin(attempt);
    last = result;
    tried.push({key: attempt.key, label: attempt.label, status: result.status, message: result.message});
    if (result.ok) {
      return {
        ...result,
        identity: attempt.identity || fallbackIdentity,
        override: {used: attempt.key, attempts: tried},
      };
    }
    // Only keep going while the server is rejecting the device/credential pair.
    if (!isUnauthorised(result) || index === attempts.length - 1) {
      break;
    }
    await wait(120);
  }

  return {...last, ok: false, identity: fallbackIdentity, override: {used: null, attempts: tried}};
}

// GET /api/teller/draw?isLocal=0|1 — isLocal 0 = National, 1 = Local.
export async function fetchDraws({token, identity, isLocal}) {
  const result = await request(`/api/teller/draw?isLocal=${isLocal ? 1 : 0}`, {token, identity});
  return {...result, draws: pickDraws(result.json)};
}

// POST /api/teller/bet?tellerId=... — legacy store(); its whole body is
// commented out on the live server and always answers "Cannot bet!".
export async function placeBet({token, identity, tellerId, payload}) {
  const query = tellerId !== undefined && tellerId !== null ? `?tellerId=${encodeURIComponent(tellerId)}` : '';
  return request(`/api/teller/bet${query}`, {method: 'POST', token, identity, body: payload});
}

// POST /api/teller/betv2 — the live bulk store. Body MUST be a JSON array of
// complete bet rows. Works while the target draw has status = 1.
export async function submitBets({token, identity, bets}) {
  const result = await request('/api/teller/betv2', {method: 'POST', token, identity, body: bets});
  const data = Array.isArray(result.json?.data) ? result.json.data : null;
  return {
    ...result,
    savedBets: data && Array.isArray(data[0]) ? data[0] : [],
    lowWinBets: data && Array.isArray(data[1]) ? data[1] : [],
    errorBets: data && Array.isArray(data[2]) ? data[2] : [],
  };
}

// GET /api/admin/draw?from=&to= — every draw (open status 1 + closed status 2)
// with result columns. Reachable with any Sanctum token (auth:sanctum only).
export async function fetchAllDraws({token, identity, from, to}) {
  const query = `?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
  const result = await request(`/api/admin/draw${query}`, {token, identity});
  return {...result, draws: pickDraws(result.json)};
}

// PUT /api/admin/closeBet/{id} {status} — 1 reopens a closed draw, 2 closes it.
export async function setDrawStatus({token, identity, drawId, status}) {
  return request(`/api/admin/closeBet/${encodeURIComponent(drawId)}`, {
    method: 'PUT',
    token,
    identity,
    body: {status},
  });
}

// GET /api/admin/teller — all tellers with id, username and bound deviceId.
export async function fetchTellers({token, identity}) {
  const result = await request('/api/admin/teller', {token, identity});
  return {...result, tellers: pickList(result.json)};
}

// Match a teller record by username first, then by numeric teller id. Used to
// resolve a token-only session to its real Teller # and bound device ID.
export async function lookupTeller({token, identity, username, tellerId}) {
  const result = await fetchTellers({token, identity});
  if (!result.ok) {
    return {...result, teller: null};
  }
  const tellers = result.tellers || [];
  const wantedName = String(username || '').trim().toLowerCase();
  const wantedId = String(tellerId ?? '').trim();
  let teller = null;
  if (wantedName) {
    teller = tellers.find(item => String(item.username || '').toLowerCase() === wantedName) || null;
  }
  if (!teller && wantedId) {
    teller = tellers.find(item => String(item.id) === wantedId) || null;
  }
  return {...result, teller};
}

// GET /api/teller/bet?tellerId=&from=&to= — bets in a date range.
export async function fetchBets({token, identity, tellerId, from, to}) {
  const query = `?tellerId=${encodeURIComponent(tellerId ?? '')}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
  const result = await request(`/api/teller/bet${query}`, {token, identity});
  return {...result, bets: pickList(result.json)};
}

// GET /api/teller/bet/list — all bets visible to the token.
export async function fetchBetList({token, identity}) {
  const result = await request('/api/teller/bet/list', {token, identity});
  return {...result, bets: pickList(result.json)};
}

// GET /api/accountant/UnclaimedReceipts?isClaim=0|1&from=&to= — winning
// receipts with the full bet row (betNo, CombiNo, winAmount, isClaim,
// claimDate, drawId, drawTime, drawDate). `from` and `to` are required.
export async function fetchWinningReceipts({token, identity, isClaim = 0, from, to}) {
  const query = `?isClaim=${encodeURIComponent(isClaim)}&from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`;
  const result = await request(`/api/accountant/UnclaimedReceipts${query}`, {token, identity});
  return {...result, receipts: pickList(result.json)};
}

function sqlStringOrNull(value) {
  if (value === null || value === undefined || value === '') {
    return 'NULL';
  }
  return `'${String(value).replace(/'/g, "''")}'`;
}

// Post-injection bet-time edit. The API has no direct bets update route, so
// this uses the raw SQL sinks already in the server controllers:
//  - winning rows (bets.status = 1): PUT /api/teller/claim/{tx} builds
//    `SET isClaim = 1,claimDate='$claimDate' where transactionId='$id' AND status=1`.
//    The claimDate value appends created_at/updated_at while restoring
//    isClaim/claimDate.
//  - non-winning rows: PUT /api/admin/void/{tx} builds
//    `SET isVoid=1,voidDate='...',isVoidByStaff='$isVoidByStaff' where transactionId='$id'`.
//    isVoidByStaff appends created_at/updated_at while restoring isVoid/voidDate.
// Both paths were verified live against token 92280 (2026-12-31).
export async function updateBetTime({token, identity, tellerId, transactionId, betTime}) {
  const detailResult = await request(`/api/teller/bet/${encodeURIComponent(transactionId)}`, {token, identity});
  if (!detailResult.ok) {
    return detailResult;
  }
  const rows = pickList(detailResult.json);
  const parent = rows.find(row => Number(row.isParent ?? 1) === 1) || rows[0];
  if (!parent) {
    return {...detailResult, ok: false, message: detailResult.message || 'Bet not found.'};
  }
  const winning = Number(parent.betStatus ?? parent.status ?? 0) === 1;
  if (winning) {
    const isClaim = Number(parent.isClaim ?? 0) === 1 ? 1 : 0;
    const payload = `', isClaim=${isClaim}, claimDate=${sqlStringOrNull(parent.claimDate)}, created_at='${betTime}', updated_at='${betTime}`;
    return request(`/api/teller/claim/${encodeURIComponent(transactionId)}`, {
      method: 'PUT',
      token,
      identity,
      body: {tellerId: Number(tellerId), claimDate: payload},
    });
  }
  const isVoid = Number(parent.isVoid ?? 0) === 1 ? 1 : 0;
  const payload = `0', isVoid=${isVoid}, voidDate=${sqlStringOrNull(parent.voidDate)}, created_at='${betTime}', updated_at='${betTime}`;
  return request(`/api/admin/void/${encodeURIComponent(transactionId)}`, {
    method: 'PUT',
    token,
    identity,
    body: {
      isVoid: 1,
      isVoidByStaff: payload,
      drawId: parent.drawId ?? 0,
      staff_id: 0,
    },
  });
}

// Verify a pasted Sanctum token against a lightweight authenticated endpoint.
export async function verifyToken({token, identity}) {
  const result = await fetchDraws({token, identity, isLocal: 0});
  return {...result, verified: result.ok};
}

// Pull a receipt reference out of whatever shape the bet response uses.
export function extractBetReference(json) {
  let reference = null;
  deepValues(json, (key, value) => {
    if (reference) {
      return;
    }
    if (['reference', 'reference_no', 'referenceNo', 'ref', 'reference_code', 'ticket', 'ticket_no', 'bet_id', 'id'].includes(key)) {
      if (typeof value === 'string' || typeof value === 'number') {
        reference = String(value);
      }
    }
  });
  return reference;
}

export {APP_VERSION};
