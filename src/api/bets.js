// language: JavaScript, file: src/api/bets.js, target: React Native (Android / iOS)
// Exact POST /api/teller/betv2 row builder + post-draw injection helpers.
// Verified live: betv2 takes a JSON ARRAY of rows and bulk-inserts every column
// it is given (isParent, status, winAmount, created_at, ...), so the app can
// inject a backdated / pre-marked winning ticket on a closed draw after
// temporarily reopening it through PUT /api/admin/closeBet/{id}.
import {manilaParts, pad2} from './format';

const TX_VOWELS = 'AEIOU';
const TX_MIXED = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

function randomToken(length, alphabet) {
  let out = '';
  for (let i = 0; i < length; i += 1) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

// Production shape: MMddyy-<3 vowels><5 mixed letters+digits>, e.g.
// 123126-OUOMD25K (Asia/Manila date).
export function generateTransactionId(now = Date.now()) {
  const p = manilaParts(now);
  const date = `${pad2(p.M)}${pad2(p.D)}${pad2(p.y % 100)}`;
  const vowels = randomToken(3, TX_VOWELS);
  let mixed = '';
  do {
    mixed = randomToken(5, TX_MIXED);
  } while (!/[A-Z]/.test(mixed) || !/[0-9]/.test(mixed));
  return `${date}-${vowels}${mixed}`;
}

// Normalizes a manually typed bet time into "YYYY-MM-DD HH:mm:ss" (Manila
// wall clock, same format the server stores in created_at). Returns null when
// blank or invalid; accepts "YYYY-MM-DD HH:mm", "YYYY-MM-DD HH:mm:ss" and a T
// separator.
export function normalizeBetTime(value) {
  const raw = String(value ?? '').trim();
  if (!raw) {
    return null;
  }
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(raw);
  if (!match) {
    return null;
  }
  const y = Number(match[1]);
  const M = Number(match[2]);
  const D = Number(match[3]);
  const h = Number(match[4]);
  const m = Number(match[5]);
  const s = Number(match[6] || 0);
  if (M < 1 || M > 12 || D < 1 || D > 31 || h > 23 || m > 59 || s > 59) {
    return null;
  }
  const check = new Date(Date.UTC(y, M - 1, D, h, m, s));
  if (check.getUTCFullYear() !== y || check.getUTCMonth() !== M - 1 || check.getUTCDate() !== D) {
    return null;
  }
  return `${y}-${pad2(M)}-${pad2(D)} ${pad2(h)}:${pad2(m)}:${pad2(s)}`;
}

// betCode drives win detection (AdminDrawController::update):
// TS3/TL3 straight 3D, RS3/RL3 rambolito 3D, S2/L2 2-digit, 4D 4-digit.
export function betCodeFor({number, rambolito, isLocal}) {
  const digits = String(number ?? '').replace(/\D/g, '');
  if (rambolito) {
    return isLocal ? 'RL3' : 'RS3';
  }
  if (digits.length === 2) {
    return isLocal ? 'L2' : 'S2';
  }
  if (digits.length === 4) {
    return '4D';
  }
  return isLocal ? 'TL3' : 'TS3';
}

// Mirrors ProcessBetController::pc_permute: every unique ordering of the
// rambolito digits, wrapped in commas for MySQL FIND_IN_SET against `CombiNo`.
export function uniquePermutations(betNo) {
  const digits = String(betNo ?? '').replace(/\D/g, '').split('');
  if (!digits.length) {
    return [];
  }
  const found = new Set();
  const walk = (remaining, prefix) => {
    if (!remaining.length) {
      found.add(prefix);
      return;
    }
    for (let i = 0; i < remaining.length; i += 1) {
      walk([...remaining.slice(0, i), ...remaining.slice(i + 1)], prefix + remaining[i]);
    }
  };
  walk(digits, '');
  return Array.from(found);
}

function factorial(n) {
  let result = 1;
  for (let i = 2; i <= n; i += 1) {
    result *= i;
  }
  return result;
}

// Unique permutations of a rambolito number ("112" -> 3, "123" -> 6, "111" -> 1).
export function uniquePermutationCount(betNo) {
  const digits = String(betNo ?? '').replace(/\D/g, '').split('');
  if (!digits.length) {
    return 1;
  }
  const counts = {};
  digits.forEach(digit => {
    counts[digit] = (counts[digit] || 0) + 1;
  });
  let denom = 1;
  Object.values(counts).forEach(count => {
    denom *= factorial(count);
  });
  return Math.max(1, Math.round(factorial(digits.length) / denom));
}

// Payouts from the leaked live config/win_amounts.php (accountants 2,5,6,7,8
// are uniform for the 21:00 draw); pass a manual override from the UI when the
// teller sits under another accountant or draw time.
export function computeWinAmount({betCode, betAmount, isLocal, lowWin, betNo, rambolito}) {
  const amount = Number(betAmount) || 0;
  if (betCode === 'TS3' || betCode === 'TL3') {
    const payout = lowWin ? (isLocal ? 2375 : 2125) : isLocal ? 2750 : 2500;
    return Math.round((amount / 5) * payout);
  }
  if (betCode === 'RS3' || betCode === 'RL3') {
    const payout = isLocal ? 550 : 500;
    const combis = rambolito ? uniquePermutationCount(betNo) : 1;
    return Math.round((amount / combis) * payout);
  }
  return 0;
}

// The betting cutoff is 15 minutes before the draw / result time.
export const BET_CUTOFF_MINUTES = 15;
// Injected tickets are timestamped this many minutes before the cutoff
// (i.e. 20 minutes before the draw time).
export const BET_BACKDATE_LEAD_MINUTES = 5;

export function drawDateParts(draw) {
  const parts = manilaParts(draw?.created_at || Date.now());
  return {y: parts.y, M: parts.M, D: parts.D};
}

export function drawHourMinute(drawTime) {
  const match = /^(\d{1,2})(?::(\d{2}))?/.exec(String(drawTime ?? '').trim());
  if (!match) {
    return {h: 0, m: 0};
  }
  return {h: Number(match[1]), m: Number(match[2] || 0)};
}

// "YYYY-MM-DD HH:mm:ss" Manila wall clock, `minutesBefore` minutes before the
// draw time. Uses UTC math on the wall-clock parts so overnight draws roll
// the date correctly (00:10 cutoff -> previous day 23:55).
function shiftedDrawTimestamp(draw, minutesBefore) {
  const {y, M, D} = drawDateParts(draw);
  const {h, m} = drawHourMinute(draw?.drawTime);
  const shifted = new Date(Date.UTC(y, M - 1, D, h, m, 0) - minutesBefore * 60 * 1000);
  return `${shifted.getUTCFullYear()}-${pad2(shifted.getUTCMonth() + 1)}-${pad2(shifted.getUTCDate())} ${pad2(
    shifted.getUTCHours(),
  )}:${pad2(shifted.getUTCMinutes())}:00`;
}

// Actual betting cutoff: 15 minutes before the draw time.
export function drawCutoffSql(draw) {
  return shiftedDrawTimestamp(draw, BET_CUTOFF_MINUTES);
}

// Timestamp written into created_at/updated_at: before the cutoff, so the
// injected ticket looks like it was placed inside the betting window.
export function drawBackdatedSql(draw, leadMinutes = BET_BACKDATE_LEAD_MINUTES) {
  return shiftedDrawTimestamp(draw, BET_CUTOFF_MINUTES + Math.max(0, Number(leadMinutes) || 0));
}

export function nowSqlManila(now = Date.now()) {
  const p = manilaParts(now);
  return `${p.y}-${pad2(p.M)}-${pad2(p.D)} ${pad2(p.h)}:${pad2(p.m)}:${pad2(p.s)}`;
}

// One complete bets-table row for POST /api/teller/betv2. Columns not supplied
// by the client would fall back to DB defaults (and winAmount has no default),
// so all columns are written explicitly.
export function buildBetRow({
  transactionId,
  tellerId,
  draw,
  item,
  createdAt,
  winAmount,
  betStatus = 0,
  lowWin = 0,
  autoWin = false,
  isWin = false,
}) {
  const number = String(item.number ?? '').replace(/\s+/g, '');
  const isLocal = Number(draw?.isLocal) === 1;
  const rambolito = Boolean(item.rambolito);
  const betCode = betCodeFor({number, rambolito, isLocal});
  const timestamp = createdAt || nowSqlManila();
  const isLowWin = lowWin ? 1 : 0;
  const hasOverride = winAmount !== undefined && winAmount !== null && winAmount !== '';
  const resolvedWin = hasOverride
    ? Number(winAmount)
    : autoWin
    ? computeWinAmount({
        betCode,
        betAmount: item.amount,
        isLocal,
        lowWin: Boolean(isLowWin),
        betNo: number,
        rambolito,
      })
    : 0;
  const combiNo = rambolito ? `,${uniquePermutations(number).join(',')},` : null;
  return {
    transactionId: String(transactionId),
    tellerId: Number(tellerId),
    drawId: Number(draw.id),
    betCode,
    rambolito: rambolito ? 1 : 0,
    betNo: number,
    betAmount: Number(item.amount),
    type: 0,
    // bets.status = 1 IS the server's winning flag: ClaimWinController::show
    // filters `status = 1 AND transactionId = ?` and AdminDrawController::update
    // sets the same column for matching results.
    status: isWin ? 1 : Number(betStatus) || 0,
    isParent: 1,
    winAmount: resolvedWin,
    isSoldOut: 0,
    isLowWin,
    isVoid: 0,
    isClaim: 0,
    isOffline: 0,
    CombiNo: combiNo,
    SoldOutCombiNo: rambolito ? '' : null,
    created_at: timestamp,
    updated_at: timestamp,
  };
}
