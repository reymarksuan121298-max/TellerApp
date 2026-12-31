#!/usr/bin/env node
// Read-only live check of the STL LDN teller API using the token from a.xml.
// Usage: node scripts/probe-api.mjs [token]
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const xml = fs.existsSync(path.join(root, 'a.xml')) ? fs.readFileSync(path.join(root, 'a.xml'), 'utf8') : '';
const tokenMatch = /Bearer\s+(\d+\|[A-Za-z0-9]+)/.exec(xml);
const token = process.argv[2] || process.env.TELLER_TOKEN || (tokenMatch ? tokenMatch[1] : '');
const base = 'https://stl-ldn-api.com';
if (!token) {
  console.error('No bearer token found. Pass one as an argument or put it in a.xml.');
  process.exit(1);
}
const tellerId = token.split('|')[0];
const headers = {Accept: 'application/json', Authorization: `Bearer ${token}`};

function todayManila() {
  const m = new Date(Date.now() + 8 * 3600 * 1000);
  const p = n => String(n).padStart(2, '0');
  return `${m.getUTCFullYear()}-${p(m.getUTCMonth() + 1)}-${p(m.getUTCDate())}`;
}

const calls = [
  ['National draw', `/api/teller/draw?isLocal=0`],
  ['Local draw', `/api/teller/draw?isLocal=1`],
  ['Bet list', `/api/teller/bet/list`],
  ['Bet history', `/api/teller/bet/history`],
  ['Bets today', `/api/teller/bet?tellerId=${encodeURIComponent(tellerId)}&from=${todayManila()}&to=${todayManila()}`],
];

console.log(`teller #${tellerId} · ${todayManila()} (Asia/Manila)`);
for (const [label, url] of calls) {
  try {
    const response = await fetch(base + url, {headers, signal: AbortSignal.timeout(20000)});
    const text = await response.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = text.slice(0, 200);
    }
    const compact = JSON.stringify(body);
    console.log(`${response.status} ${label.padEnd(14)} ${compact.length > 260 ? `${compact.slice(0, 257)}...` : compact}`);
  } catch (error) {
    console.log(`ERR ${label}: ${error.message}`);
  }
}
