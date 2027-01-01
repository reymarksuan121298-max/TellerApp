/**
 * Unit checks for the pieces that can be verified without a device:
 * draw label/timezone formatting, ESC/POS byte framing, token parsing,
 * error extraction and the virtual device identity.
 */
import {
  drawLabel,
  formatDrawDate,
  formatDrawTime,
  formatPeso,
  formatReceiptDateTime,
  gameLabel,
  todayManila,
} from '../src/api/format';
import {base64ToBytes, buildReceipt, buildTestReceipt, bytesToBase64, EscPos} from '../src/printer/escpos';
import {buildReceiptModel, receiptRowColumns, RECEIPT_FOOTER_LINES, wrapReceiptLine} from '../src/printer/receipt';
import {RECEIPT_HEADER} from '../src/printer/receipt_header';
import {APP_VERSION} from '../src/config';
import {
  describeError,
  extractToken,
  fetchWinningReceipts,
  login,
  lookupTeller,
  submitBets,
  tellerIdFromToken,
  updateBetTime,
} from '../src/api/client';
import {betCodeLabel, drawTimeMinutes, sortReceiptsByDrawTime, winningGroups} from '../src/api/winning';
import {buildLoginPayload, newDeviceIdentity, withDeviceId} from '../src/api/device';
import {
  betCodeFor,
  buildBetRow,
  computeWinAmount,
  drawBackdatedSql,
  drawCutoffSql,
  generateTransactionId,
  normalizeBetTime,
  uniquePermutations,
} from '../src/api/bets';

function luhnValid(value) {
  let sum = 0;
  for (let i = 0; i < value.length; i += 1) {
    let digit = Number(value[value.length - 1 - i]);
    if (i % 2 === 1) {
      digit *= 2;
      if (digit > 9) {
        digit -= 9;
      }
    }
    sum += digit;
  }
  return sum % 10 === 0;
}

test('draw time formatting matches the reference bar', () => {
  expect(formatDrawTime('19')).toBe('7PM');
  expect(formatDrawTime('21')).toBe('9PM');
  expect(formatDrawTime('10')).toBe('10AM');
  expect(formatDrawTime('12')).toBe('12PM');
  expect(formatDrawTime('00')).toBe('12AM');
  expect(formatDrawTime('10:30')).toBe('10:30AM');
  expect(formatDrawTime('1')).toBe('1AM');
  expect(formatDrawTime('14')).toBe('2PM');
});

test('draw dates are rendered in Asia/Manila (UTC+8)', () => {
  expect(formatDrawDate('2026-12-24T16:00:00.000000Z')).toBe('12-25-26');
  expect(formatDrawDate('2026-05-17T16:00:00.000000Z')).toBe('05-18-26');
  expect(drawLabel({drawTime: '21', created_at: '2026-05-17T16:00:00.000000Z'})).toBe('9PM 05-18-26');
  expect(todayManila()).toMatch(/^\d{4}-\d{2}-\d{2}$/);
});

test('peso formatting and game labels', () => {
  expect(formatPeso(0)).toBe('₱0.00');
  expect(formatPeso(1234.5)).toBe('₱1,234.50');
  expect(gameLabel({rambolito: false, isLocal: 0})).toBe('National');
  expect(gameLabel({rambolito: false, isLocal: 1})).toBe('Local');
  expect(gameLabel({rambolito: true, isLocal: 0})).toBe('Rambolito');
});

test('base64 encodes ESC/POS payloads', () => {
  expect(bytesToBase64(Uint8Array.from([0x48, 0x69]))).toBe('SGk=');
  expect(bytesToBase64(Uint8Array.from([0x1b, 0x40]))).toBe('G0A=');
});

test('EscPos frames init, bold, align, feed and cut', () => {
  const bytes = new EscPos(32)
    .init()
    .align(1)
    .bold(true)
    .line('HI')
    .bold(false)
    .feed(3)
    .cut()
    .toBytes();
  expect(Array.from(bytes.slice(0, 3))).toEqual([0x1b, 0x40, 0x1b]);
  // Feed 3 lines (1B 64 03) + cut (1D 56 42 00) at the tail.
  expect(Array.from(bytes.slice(-7))).toEqual([0x1b, 0x64, 0x03, 0x1d, 0x56, 0x42, 0x00]);
});

test('test receipt carries the printer name and cut command', () => {
  const bytes = buildTestReceipt({printerName: 'Goojprt MTP-II'});
  const text = Array.from(bytes)
    .map(code => String.fromCharCode(code))
    .join('');
  expect(text).toContain('STL LDN');
  expect(text).toContain('PRINTER TEST');
  expect(text).toContain('Goojprt MTP-II');
  expect(Array.from(bytes.slice(-4))).toEqual([0x1d, 0x56, 0x42, 0x00]);
  expect(bytes.length).toBeGreaterThan(60);
});

test('receipt date/time uses the printed Dec-24-26 14:52 shape (Manila)', () => {
  expect(formatReceiptDateTime('2026-12-24T06:52:00Z')).toBe('Dec-24-26 14:52');
  expect(formatReceiptDateTime('2026-01-05T16:05:00Z')).toBe('Jan-06-26 00:05');
});

test('receipt model matches the sample outlet report layout', () => {
  const account = {fullName: 'ILI - Mary Hope C. Cosenillo', outlet: 'ILI 412', username: 'cosenillo272'};
  const draw = {id: 1958, drawTime: '21', isLocal: 0};
  const items = [
    {number: '282', amount: 10, rambolito: false},
    {number: '252', amount: 10, rambolito: false},
  ];
  const model = buildReceiptModel({
    account,
    draw,
    items,
    subtotal: 20,
    reference: '122926-AUTIBBQ',
    printedAt: '2026-12-29T08:53:00Z',
  });
  // The big header name is fixed to the outlet banner, not the teller outlet code.
  expect(model.outlet).toBe('ILIGAN');
  expect(model.agent).toBe('ILI - Mary Hope C. Cosenillo');
  expect(model.agentLines).toEqual(['AGENT : ILI - Mary Hope C.', 'Cosenillo']);
  expect(model.dateTime).toBe('Dec-29-26 16:53');
  expect(model.drawText).toBe('9PM');
  expect(model.code).toBe('122926-AUTIBBQ');
  expect(model.items.map(item => item.numberLabel)).toEqual(['TS3-282', 'TS3-252']);
  expect(model.items.map(item => item.winText)).toEqual(['5000', '5000']);
  expect(model.totalLine).toBe('Total: 20.00');
  expect(model.headerLines).toEqual([
    'GLOWING FORTUNE',
    'PCSO-STL AUTHORIZED AGENT CORP.',
    'PROVINCE OF LANAO DEL NORTE',
  ]);
  expect(model.footerLines).toEqual(RECEIPT_FOOTER_LINES);
  expect(model.version).toMatch(/^v\d+\.\d+\.\d+$/);
  // 32-column layout: left-aligned with 2-space indent, exact printer width.
  expect(model.columns.header).toBe('  Number    Amount    Win       ');
  expect(model.columns.rows[0]).toBe('  TS3-282   10        5000      ');
  expect(model.columns.header).toHaveLength(32);
  model.columns.rows.forEach(row => expect(row).toHaveLength(32));
  expect(receiptRowColumns('TS3-282', '10', '5000')).toBe(model.columns.rows[0]);
  // Explicit server win (marked / overridden) takes precedence over the standard payout.
  expect(buildReceiptModel({account, draw, items: [{number: '817', amount: 10, winAmount: 7500}]}).items[0].winText).toBe(
    '7500',
  );
  expect(wrapReceiptLine('AGENT : ILI - Mary Hope C. Cosenillo', 32)).toEqual([
    'AGENT : ILI - Mary Hope C.',
    'Cosenillo',
  ]);
  expect(wrapReceiptLine('AGENT : SAL - Cesar Tabaniag', 32)).toEqual(['AGENT : SAL - Cesar Tabaniag']);
});

test('buildReceipt prints the three-logo raster header, fields, table, QR and version', () => {
  const bytes = buildReceipt({
    account: {username: 'teller01', tellerId: '91303', fullName: 'SAL - Cesar Tabaniag', outlet: 'BAL 007'},
    draw: {id: 1960, drawTime: '21', isLocal: 0, created_at: '2026-12-31T16:00:00.000000Z'},
    items: [
      {number: '123', game: 'National', amount: 10, rambolito: false},
      {number: '456', game: 'Rambolito', amount: 6, rambolito: true},
    ],
    subtotal: 16,
    reference: '123126-OUOMD25K',
    printedAt: '2026-12-31T09:05:00Z',
  });
  const text = Array.from(bytes)
    .map(code => String.fromCharCode(code))
    .join('');
  // GS v 0 raster command followed by the 384-dot, 93-row logo header.
  const rasterIndex = Array.from(bytes).findIndex(
    (value, index) =>
      value === 0x1d &&
      bytes[index + 1] === 0x76 &&
      bytes[index + 2] === 0x30 &&
      bytes[index + 3] === 0x00 &&
      bytes[index + 4] === 48 &&
      bytes[index + 5] === 0 &&
      bytes[index + 6] === RECEIPT_HEADER.height &&
      bytes[index + 7] === 0,
  );
  expect(rasterIndex).toBeGreaterThan(0);
  expect(RECEIPT_HEADER.bytesPerRow).toBe(48);
  expect(base64ToBytes(RECEIPT_HEADER.base64)).toHaveLength(RECEIPT_HEADER.bytesPerRow * RECEIPT_HEADER.height);
  // GS ( k QR: model 2 select, module size, M correction, store payload, print.
  const qrIndex = Array.from(bytes).findIndex(
    (value, index) =>
      value === 0x1d &&
      bytes[index + 1] === 0x28 &&
      bytes[index + 2] === 0x6b &&
      bytes[index + 3] === 0x04 &&
      bytes[index + 5] === 0x31 &&
      bytes[index + 6] === 0x41 &&
      bytes[index + 7] === 0x32,
  );
  expect(qrIndex).toBeGreaterThan(rasterIndex + 8 + RECEIPT_HEADER.height * 48);
  // Store-data command carries the transaction code as the QR payload.
  const storeIndex = Array.from(bytes.slice(qrIndex)).findIndex(
    (value, index) =>
      value === 0x1d &&
      bytes[qrIndex + index + 1] === 0x28 &&
      bytes[qrIndex + index + 2] === 0x6b &&
      bytes[qrIndex + index + 5] === 0x31 &&
      bytes[qrIndex + index + 6] === 0x50 &&
      bytes[qrIndex + index + 7] === 0x30,
  );
  const store = qrIndex + storeIndex;
  expect(bytes[store + 3]).toBe('123126-OUOMD25K'.length + 3);
  expect(String.fromCharCode(...bytes.slice(store + 8, store + 8 + '123126-OUOMD25K'.length))).toBe('123126-OUOMD25K');
  expect(text).toContain('GLOWING FORTUNE');
  expect(text).toContain('PCSO-STL AUTHORIZED AGENT CORP.');
  expect(text).toContain('PROVINCE OF LANAO DEL NORTE');
  expect(text).toContain('ILIGAN');
  expect(text).not.toContain('BAL 007');
  expect(text).toContain('AGENT : SAL - Cesar Tabaniag');
  expect(text).toContain('DATE/TIME : Dec-31-26 17:05');
  expect(text).toContain('DRAW : 9PM');
  // Crossed-out CODE line rendered as a 384x18 GS v 0 raster.
  const codeRasterHeaders = Array.from(bytes).filter(
    (value, index) =>
      value === 0x1d &&
      bytes[index + 1] === 0x76 &&
      bytes[index + 2] === 0x30 &&
      bytes[index + 3] === 0x00 &&
      bytes[index + 4] === 48 &&
      bytes[index + 5] === 0 &&
      bytes[index + 6] === 18 &&
      bytes[index + 7] === 0,
  );
  expect(codeRasterHeaders).toHaveLength(1);
  expect(text).toContain('Number');
  expect(text).toContain('TS3-123');
  expect(text).toContain('RS3-456');
  expect(text).toContain('Total: 16.00');
  expect(text).toContain('Winning tickets should be claimed within');
  expect(text).toContain('1 year after bet date, otherwise winning');
  expect(text).toContain('prize shall be forfeited.');
  expect(text).toContain('No TICKET, NO PAYOUT');
  expect(text).toContain('Thank you and Play again!');
  expect(text).toContain('ILIGAN');
  // QR symbol uses the 7-dot module size that matches the sample ticket width.
  expect(Array.from(bytes.slice(qrIndex + 9, qrIndex + 17))).toEqual([0x1d, 0x28, 0x6b, 0x03, 0x00, 0x31, 0x43, 7]);
  expect(text).toContain('123126-OUOMD25K');
  expect(text).toMatch(/v\d+\.\d+\.\d+/);
  expect(text).not.toContain('₱'); // ASCII-safe for default ESC/POS code pages
  expect(text).toContain('\x1bM\x01'); // Font B for header & footer
  expect(text).toContain('\x1bM\x00'); // Font A for body
  // Two 2-dot-high GS v 0 solid horizontal rules around the bet table.
  const ruleHeaders = Array.from(bytes).filter(
    (value, index) =>
      value === 0x1d &&
      bytes[index + 1] === 0x76 &&
      bytes[index + 2] === 0x30 &&
      bytes[index + 3] === 0x00 &&
      bytes[index + 4] === 48 &&
      bytes[index + 5] === 0 &&
      bytes[index + 6] === 2 &&
      bytes[index + 7] === 0,
  );
  expect(ruleHeaders).toHaveLength(2);
  expect(Array.from(bytes.slice(-4))).toEqual([0x1d, 0x56, 0x42, 0x00]);
});

test('token extraction accepts Sanctum and plain token shapes', () => {
  const token = '91303|JM2EK1TpzbRXGSTYMPBWKZtySaArlTxx73p6wdYi';
  expect(extractToken({success: true, data: {token}})).toBe(token);
  expect(extractToken({data: {access_token: token}})).toBe(token);
  expect(extractToken({token: 'plain-token-value-123'})).toBe('plain-token-value-123');
  expect(extractToken({success: true, data: {}})).toBeNull();
  expect(tellerIdFromToken(token)).toBe('91303');
  expect(tellerIdFromToken('garbage')).toBeNull();
});

test('error envelope extraction surfaces server messages', () => {
  expect(describeError({success: false, message: [], data: 'Cannot bet!'}, '', 404)).toBe('Cannot bet!');
  expect(describeError({success: false, message: 'Unauthorised.', data: {error: 'Unauthorised'}}, '', 404)).toBe(
    'Unauthorised.',
  );
  expect(describeError({message: 'Unauthorized', data: 'nope'}, '', 401)).toBe('Unauthorized');
  expect(describeError(null, '<html>oops</html>', 500)).toBe('Request failed (HTTP 500).');
});

test('virtual device identity is well formed and unique per account', () => {
  const a = newDeviceIdentity();
  const b = newDeviceIdentity();
  expect(a.deviceId).toMatch(/^[0-9a-f]{16}$/);
  expect(a.imei).toMatch(/^\d{15}$/);
  expect(luhnValid(a.imei)).toBe(true);
  expect(a.serial).toMatch(/^R58N[A-Z0-9]{8}$/);
  expect(a.mac).toMatch(/^02(:[0-9a-f]{2}){5}$/);
  expect(a.deviceId).not.toBe(b.deviceId);
  expect(a.imei).not.toBe(b.imei);

  const payload = buildLoginPayload({username: 'teller01', password: 'secret', identity: a});
  expect(payload.username).toBe('teller01');
  expect(payload.device_id).toBe(a.deviceId);
  expect(payload.deviceId).toBe(a.deviceId);
  expect(payload.android_id).toBe(a.deviceId);
  expect(payload.imei).toBe(a.imei);
  expect(payload.app_version).toBe(APP_VERSION);
});

test('manual device id override replaces only the device id', () => {
  const original = newDeviceIdentity();
  const overridden = withDeviceId(original, '  old-phone-device-id-01  ');
  expect(overridden.deviceId).toBe('old-phone-device-id-01');
  expect(overridden.imei).toBe(original.imei);
  expect(overridden.serial).toBe(original.serial);
  expect(overridden.mac).toBe(original.mac);
  expect(original.deviceId).not.toBe('old-phone-device-id-01');
  expect(withDeviceId(original, 'bad id with spaces')).toBe(original);
  expect(withDeviceId(original, '')).toBe(original);
  const payload = buildLoginPayload({username: 'teller01', password: 'pw', identity: overridden});
  expect(payload.device_id).toBe('old-phone-device-id-01');
  expect(payload.android_id).toBe('old-phone-device-id-01');
});

function mockFetchResponse(status, json) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(json),
  };
}

const UNAUTHORISED = {success: false, message: 'Unauthorised.', data: {error: 'Unauthorised'}};
const LOGIN_TOKEN = '91303|JM2EK1TpzbRXGSTYMPBWKZtySaArlTxx73p6wdYi';

describe('login override ladder', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  test('Unauthorised rotates virtual devices, then falls back to device-id-only and credentials-only', async () => {
    global.fetch = jest.fn(async () => mockFetchResponse(404, UNAUTHORISED));
    const original = newDeviceIdentity();
    const onAttempt = jest.fn();

    const result = await login({username: 'teller01', password: 'pw', identity: original, onAttempt});

    expect(result.ok).toBe(false);
    expect(result.message).toBe('Unauthorised.');
    expect(global.fetch).toHaveBeenCalledTimes(5);
    expect(onAttempt.mock.calls.map(call => call[0].key)).toEqual([
      'handshake',
      'fresh-device-1',
      'fresh-device-2',
      'minimal-device',
      'credentials-only',
    ]);

    const calls = global.fetch.mock.calls.map(([url, init]) => ({
      url,
      headers: init.headers,
      body: JSON.parse(init.body),
    }));
    calls.forEach(call => expect(call.url).toBe('https://stl-ldn-api.com/api/teller/login'));
    expect(calls[0].body.device_id).toBe(original.deviceId);
    expect(calls[0].headers['X-Device-Id']).toBe(original.deviceId);
    expect(calls[1].body.device_id).not.toBe(original.deviceId);
    expect(calls[2].body.device_id).not.toBe(calls[1].body.device_id);
    expect(calls[3].body).toEqual({
      username: 'teller01',
      password: 'pw',
      device_id: original.deviceId,
      deviceId: original.deviceId,
    });
    expect(calls[4].body).toEqual({username: 'teller01', password: 'pw'});
    expect(calls[4].headers['X-Device-Id']).toBeUndefined();
    expect(result.override.attempts).toHaveLength(5);
    expect(result.override.used).toBeNull();
  });

  test('a fresh device identity accepted on retry becomes the account identity', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(mockFetchResponse(404, UNAUTHORISED))
      .mockResolvedValueOnce(mockFetchResponse(200, {success: true, data: {token: LOGIN_TOKEN}}));
    const original = newDeviceIdentity();

    const result = await login({username: 'teller01', password: 'pw', identity: original});

    expect(result.ok).toBe(true);
    expect(result.token).toBe(LOGIN_TOKEN);
    expect(result.tokenTellerId).toBe('91303');
    expect(result.override.used).toBe('fresh-device-1');
    expect(result.identity.deviceId).not.toBe(original.deviceId);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    const retryBody = JSON.parse(global.fetch.mock.calls[1][1].body);
    expect(retryBody.device_id).toBe(result.identity.deviceId);
    expect(retryBody.imei).toBe(result.identity.imei);
  });

  test('credentials-only attempt can succeed without any device payload', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(mockFetchResponse(404, UNAUTHORISED))
      .mockResolvedValueOnce(mockFetchResponse(404, UNAUTHORISED))
      .mockResolvedValueOnce(mockFetchResponse(404, UNAUTHORISED))
      .mockResolvedValueOnce(mockFetchResponse(404, UNAUTHORISED))
      .mockResolvedValueOnce(mockFetchResponse(200, {success: true, data: {token: LOGIN_TOKEN}}));
    const original = newDeviceIdentity();

    const result = await login({username: 'teller01', password: 'pw', identity: original});

    expect(result.ok).toBe(true);
    expect(result.override.used).toBe('credentials-only');
    expect(result.identity.deviceId).toBe(original.deviceId); // kept for later API headers
    expect(global.fetch).toHaveBeenCalledTimes(5);
    const lastInit = global.fetch.mock.calls[4][1];
    expect(JSON.parse(lastInit.body)).toEqual({username: 'teller01', password: 'pw'});
    expect(lastInit.headers['X-Device-Id']).toBeUndefined();
  });

  test('non-authorisation failures stop immediately without rotating', async () => {
    global.fetch = jest.fn(async () =>
      mockFetchResponse(422, {message: 'The password field is required.', errors: {password: ['required']}}),
    );

    const result = await login({username: 'teller01', password: '', identity: newDeviceIdentity()});

    expect(result.ok).toBe(false);
    expect(result.message).toBe('The password field is required.');
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(result.override.attempts).toHaveLength(1);
  });

  test('override can be disabled to send only the single handshake', async () => {
    global.fetch = jest.fn(async () => mockFetchResponse(404, UNAUTHORISED));

    const result = await login({username: 'teller01', password: 'pw', identity: newDeviceIdentity(), override: false});

    expect(result.ok).toBe(false);
    expect(global.fetch).toHaveBeenCalledTimes(1);
  });

  test('a 404 without an auth message still rotates (device bind rejections)', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(mockFetchResponse(404, {success: false, message: 'This phone is already linked.', data: 'This phone is already linked.'}))
      .mockResolvedValueOnce(mockFetchResponse(200, {success: true, data: {token: LOGIN_TOKEN}}));

    const result = await login({username: 'teller01', password: 'pw', identity: newDeviceIdentity()});

    expect(result.ok).toBe(true);
    expect(result.override.used).toBe('fresh-device-1');
  });

  test('pinned existing device ID never rotates to fresh random IDs', async () => {
    global.fetch = jest.fn(async () => mockFetchResponse(404, UNAUTHORISED));
    const identity = withDeviceId(newDeviceIdentity(), 'b5874698bc1307e9');

    const result = await login({username: 'tabaniag631', password: 'pw', identity, pinnedDevice: true});

    expect(result.ok).toBe(false);
    expect(global.fetch).toHaveBeenCalledTimes(2);
    const bodies = global.fetch.mock.calls.map(([, init]) => JSON.parse(init.body));
    expect(bodies[0].deviceId).toBe('b5874698bc1307e9');
    expect(bodies[1].deviceId).toBe('b5874698bc1307e9');
    expect(result.override.attempts.map(attempt => attempt.key)).toEqual(['handshake', 'minimal-device']);
  });

  test('existing bound device ID succeeds on the first password login', async () => {
    global.fetch = jest.fn(async () =>
      mockFetchResponse(200, {
        success: true,
        data: {token: LOGIN_TOKEN, tellerId: 8, username: 'tabaniag631', accountantId: 6},
      }),
    );
    const identity = withDeviceId(newDeviceIdentity(), 'b5874698bc1307e9');

    const result = await login({username: 'tabaniag631', password: 'pw', identity, pinnedDevice: true});

    expect(result.ok).toBe(true);
    expect(result.info.tellerId).toBe(8);
    expect(result.info.accountantId).toBe(6);
    expect(global.fetch).toHaveBeenCalledTimes(1);
    expect(JSON.parse(global.fetch.mock.calls[0][1].body).deviceId).toBe('b5874698bc1307e9');
  });
});

describe('betv2 payload and admin lookups', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });

  test('bet codes split national/local and straight/rambolito', () => {
    expect(betCodeFor({number: '123', rambolito: false, isLocal: 0})).toBe('TS3');
    expect(betCodeFor({number: '123', rambolito: false, isLocal: 1})).toBe('TL3');
    expect(betCodeFor({number: '123', rambolito: true, isLocal: 0})).toBe('RS3');
    expect(betCodeFor({number: '123', rambolito: true, isLocal: 1})).toBe('RL3');
    expect(betCodeFor({number: '12', rambolito: false, isLocal: 0})).toBe('S2');
    expect(betCodeFor({number: '12', rambolito: false, isLocal: 1})).toBe('L2');
    expect(betCodeFor({number: '1234', rambolito: false, isLocal: 0})).toBe('4D');
  });

  test('rambolito permutations and CombiNo mirror ProcessBetController', () => {
    expect(uniquePermutations('123').sort()).toEqual(['123', '132', '213', '231', '312', '321']);
    expect(uniquePermutations('112')).toHaveLength(3);
    expect(uniquePermutations('111')).toEqual(['111']);

    const row = buildBetRow({
      transactionId: '123126-ABCDEFGH',
      tellerId: 8,
      draw: {id: 1960, isLocal: 0},
      item: {number: '123', amount: 10, rambolito: true},
      createdAt: '2026-12-31 20:55:00',
    });
    expect(row.betCode).toBe('RS3');
    expect(row.rambolito).toBe(1);
    expect(row.CombiNo).toBe(',123,132,213,231,312,321,');
    expect(row.SoldOutCombiNo).toBe('');
    expect(row.winAmount).toBe(0);
    expect(row.isParent).toBe(1);
    expect(row.created_at).toBe('2026-12-31 20:55:00');
  });

  test('straight 3D row + mark as winning + manual override', () => {
    const draw = {id: 1960, isLocal: 1};
    const item = {number: '456', amount: 5, rambolito: false};
    const plain = buildBetRow({transactionId: 'tx', tellerId: 8, draw, item});
    expect(plain.betCode).toBe('TL3');
    expect(plain.CombiNo).toBeNull();
    expect(plain.winAmount).toBe(0);
    expect(plain.status).toBe(0);

    // "Mark win" sets the server's winning flag (bets.status = 1).
    const marked = buildBetRow({transactionId: 'tx', tellerId: 8, draw, item, lowWin: 1, autoWin: true, isWin: true});
    expect(marked.status).toBe(1);
    expect(marked.isLowWin).toBe(1);
    expect(marked.winAmount).toBe(computeWinAmount({betCode: 'TL3', betAmount: 5, isLocal: true, lowWin: true}));

    const manual = buildBetRow({transactionId: 'tx', tellerId: 8, draw, item, winAmount: 1234, autoWin: true, isWin: true});
    expect(manual.winAmount).toBe(1234);
    expect(manual.status).toBe(1);
  });

  test('transaction ID is MMDDYY + 3 vowels + 5 mixed letters/digits', () => {
    const id = generateTransactionId(Date.parse('2026-12-31T10:00:00Z'));
    expect(id).toMatch(/^123126-[AEIOU]{3}[A-Z0-9]{5}$/);
    // The mixed tail always carries at least one letter and one digit
    // (e.g. 123126-OUOMD25K).
    for (let i = 0; i < 50; i += 1) {
      const suffix = generateTransactionId().split('-')[1];
      const tail = suffix.slice(3);
      expect(tail).toMatch(/[A-Z]/);
      expect(tail).toMatch(/[0-9]/);
    }
  });

  test('manual bet time normalization accepts valid timestamps and rejects bad ones', () => {
    expect(normalizeBetTime('2026-12-31 16:40:00')).toBe('2026-12-31 16:40:00');
    expect(normalizeBetTime('2026-12-31 16:40')).toBe('2026-12-31 16:40:00');
    expect(normalizeBetTime('2026-12-31T9:05')).toBe('2026-12-31 09:05:00');
    expect(normalizeBetTime('')).toBeNull();
    expect(normalizeBetTime('2026-12-31')).toBeNull();
    expect(normalizeBetTime('2026-13-01 10:00:00')).toBeNull();
    expect(normalizeBetTime('2026-02-30 10:00:00')).toBeNull();
    expect(normalizeBetTime('2026-12-31 25:00:00')).toBeNull();
    expect(normalizeBetTime('yesterday')).toBeNull();
  });

  test('cutoff / backdate use 15 min before draw time', () => {
    // Cutoff is 15 minutes before the draw time.
    expect(drawCutoffSql({created_at: '2026-12-31 00:00:00', drawTime: '21'})).toBe('2026-12-31 20:45:00');
    expect(drawCutoffSql({created_at: '2026-12-31 00:00:00', drawTime: '10:30'})).toBe('2026-12-31 10:15:00');
    // Written created_at is 5 minutes before that cutoff (20 min before the draw).
    expect(drawBackdatedSql({created_at: '2026-12-31 00:00:00', drawTime: '21'})).toBe('2026-12-31 20:40:00');
    expect(drawBackdatedSql({created_at: '2026-12-31 00:00:00', drawTime: '10:30'})).toBe('2026-12-31 10:10:00');
    expect(drawBackdatedSql({created_at: '2026-12-31 00:00:00', drawTime: '17'})).toBe('2026-12-31 16:40:00');
    // Overnight draw rolls the date back across midnight.
    expect(drawBackdatedSql({created_at: '2026-12-31 00:00:00', drawTime: '00:10'})).toBe('2026-12-30 23:50:00');
  });

  test('submitBets posts a JSON array to /api/teller/betv2 and unpacks the triple', async () => {
    const saved = [{transactionId: '123126-ABCDEFGH', betNo: '123', betAmount: 10, drawTime: '21'}];
    global.fetch = jest.fn(async () =>
      mockFetchResponse(200, {success: true, data: [saved, [], []], message: 'Bet save successfully.'}),
    );
    const rows = [{transactionId: '123126-ABCDEFGH', tellerId: 8, drawId: 1960}];

    const result = await submitBets({token: LOGIN_TOKEN, identity: newDeviceIdentity(), bets: rows});

    expect(result.ok).toBe(true);
    expect(result.savedBets).toEqual(saved);
    expect(result.errorBets).toEqual([]);
    const [url, init] = global.fetch.mock.calls[0];
    expect(url).toBe('https://stl-ldn-api.com/api/teller/betv2');
    expect(init.method).toBe('POST');
    expect(Array.isArray(JSON.parse(init.body))).toBe(true);
    expect(init.headers.Authorization).toBe(`Bearer ${LOGIN_TOKEN}`);
  });

  test('lookupTeller matches the real tellers.id by username from /api/admin/teller', async () => {
    const list = [
      {id: 2, username: 'ismael598', deviceId: 'cbd70e5d0d0344c8'},
      {id: 8, username: 'tabaniag631', deviceId: 'b5874698bc1307e9'},
    ];
    global.fetch = jest.fn(async () =>
      mockFetchResponse(200, {success: true, data: list, message: 'Tellers retrieved successfully.'}),
    );

    const result = await lookupTeller({token: LOGIN_TOKEN, identity: newDeviceIdentity(), username: 'tabaniag631'});

    expect(result.ok).toBe(true);
    expect(result.teller.id).toBe(8);
    expect(result.teller.deviceId).toBe('b5874698bc1307e9');
    expect(global.fetch.mock.calls[0][0]).toBe('https://stl-ldn-api.com/api/admin/teller');

    const byId = await lookupTeller({token: LOGIN_TOKEN, identity: newDeviceIdentity(), tellerId: '2'});
    expect(byId.teller.username).toBe('ismael598');
  });

  test('fetchWinningReceipts hits UnclaimedReceipts with isClaim/from/to and parses rows', async () => {
    const rows = [
      {id: 1, transactionId: 'tx1', drawId: 1950, betCode: 'TS3', betNo: '267', winAmount: 5000, isClaim: 0},
    ];
    global.fetch = jest.fn(async () =>
      mockFetchResponse(200, {success: true, data: rows, message: 'Winning receipts retrieved successfully.'}),
    );

    const result = await fetchWinningReceipts({
      token: LOGIN_TOKEN,
      identity: newDeviceIdentity(),
      isClaim: 0,
      from: '2026-12-30',
      to: '2026-12-31',
    });

    expect(result.ok).toBe(true);
    expect(result.receipts).toEqual(rows);
    expect(global.fetch.mock.calls[0][0]).toBe(
      'https://stl-ldn-api.com/api/accountant/UnclaimedReceipts?isClaim=0&from=2026-12-30&to=2026-12-31',
    );

    await fetchWinningReceipts({
      token: LOGIN_TOKEN,
      identity: newDeviceIdentity(),
      isClaim: 1,
      from: '2026-12-31',
      to: '2026-12-31',
    });
    expect(global.fetch.mock.calls[1][0]).toContain('isClaim=1&from=2026-12-31&to=2026-12-31');
  });

  test('winningGroups combines receipts into draw + betCode winning combinations', () => {
    expect(betCodeLabel('RS3')).toBe('Rambolito 3D · National');
    const groups = winningGroups([
      {id: 1, drawId: 1950, betCode: 'TS3', betNo: '267', winAmount: 5000, isClaim: 0, drawTime: '14'},
      {id: 2, drawId: 1950, betCode: 'RS3', betNo: '762', winAmount: 1250, isClaim: 0, drawTime: '14'},
      {id: 3, drawId: 1950, betCode: 'RS3', betNo: '726', winAmount: 500, isClaim: 1, drawTime: '14'},
      {id: 4, drawId: 1949, betCode: 'TS3', betNo: '267', winAmount: 5000, isClaim: 1, drawTime: '14'},
    ]);
    expect(groups).toHaveLength(3);
    const rs3 = groups.find(group => group.drawId === 1950 && group.betCode === 'RS3');
    expect(rs3.numbers).toEqual(['726', '762']);
    expect(rs3.receipts).toBe(2);
    expect(rs3.unclaimed).toBe(1);
    expect(rs3.claimed).toBe(1);
    expect(rs3.totalWin).toBe(1750);
    const ts3 = groups.find(group => group.drawId === 1950 && group.betCode === 'TS3');
    expect(ts3.numbers).toEqual(['267']);
  });

  test('sortReceiptsByDrawTime overrides server order to draw time descending', () => {
    expect(drawTimeMinutes('14')).toBe(840);
    expect(drawTimeMinutes('10:30')).toBe(630);
    expect(drawTimeMinutes('21')).toBe(1260);

    const rows = [
      {id: 1, drawId: 1956, drawTime: '14', drawDate: '2026-12-31 00:00:00', created_at: '2026-12-31 07:17:00'},
      {id: 2, drawId: 1955, drawTime: '10:30', drawDate: '2026-12-31 00:00:00', created_at: '2026-12-31 08:16:00'},
      {id: 3, drawId: 1958, drawTime: '17', drawDate: '2026-12-31 00:00:00', created_at: '2026-12-31 16:40:00'},
      {id: 4, drawId: 1956, drawTime: '14', drawDate: '2026-12-31 00:00:00', created_at: '2026-12-31 08:07:00'},
      {id: 5, drawId: 1948, drawTime: '21', drawDate: '2026-12-30 00:00:00', created_at: '2026-12-30 20:00:00'},
    ];
    const sorted = sortReceiptsByDrawTime(rows);
    expect(sorted.map(row => row.id)).toEqual([3, 4, 1, 2, 5]);
    expect(rows[0].id).toBe(1); // pure, does not mutate input
  });

  test('updateBetTime edits a winning receipt time via the claim sink and preserves claim state', async () => {
    const detail = [
      {transactionId: '123126-CUTOFF', isParent: 1, betStatus: 1, isClaim: 0, claimDate: null, isVoid: 0, drawId: 1958},
    ];
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(mockFetchResponse(200, {message: 'Bet data!', data: detail}))
      .mockResolvedValueOnce(mockFetchResponse(200, {message: 'Bet claim!', data: '123126-CUTOFF'}));

    const result = await updateBetTime({
      token: LOGIN_TOKEN,
      identity: newDeviceIdentity(),
      tellerId: 8,
      transactionId: '123126-CUTOFF',
      betTime: '2026-12-31 16:25:00',
    });

    expect(result.ok).toBe(true);
    const [detailUrl] = global.fetch.mock.calls[0];
    expect(detailUrl).toBe('https://stl-ldn-api.com/api/teller/bet/123126-CUTOFF');
    const [claimUrl, init] = global.fetch.mock.calls[1];
    expect(claimUrl).toBe('https://stl-ldn-api.com/api/teller/claim/123126-CUTOFF');
    expect(init.method).toBe('PUT');
    const body = JSON.parse(init.body);
    expect(body.tellerId).toBe(8);
    expect(body.claimDate).toBe(
      "', isClaim=0, claimDate=NULL, created_at='2026-12-31 16:25:00', updated_at='2026-12-31 16:25:00",
    );
  });

  test('updateBetTime edits a non-winning receipt time via the admin void sink and preserves void state', async () => {
    const detail = [
      {
        transactionId: '123126-LIVEVRFY',
        isParent: 1,
        betStatus: 0,
        isClaim: 0,
        claimDate: null,
        isVoid: 0,
        voidDate: null,
        drawId: 1960,
      },
    ];
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(mockFetchResponse(200, {message: 'Bet data!', data: detail}))
      .mockResolvedValueOnce(mockFetchResponse(200, {message: 'Bet Voided!', data: '123126-LIVEVRFY'}));

    const result = await updateBetTime({
      token: LOGIN_TOKEN,
      identity: newDeviceIdentity(),
      tellerId: 8,
      transactionId: '123126-LIVEVRFY',
      betTime: '2026-12-31 17:25:00',
    });

    expect(result.ok).toBe(true);
    const [url, init] = global.fetch.mock.calls[1];
    expect(url).toBe('https://stl-ldn-api.com/api/admin/void/123126-LIVEVRFY');
    const body = JSON.parse(init.body);
    expect(body.isVoid).toBe(1);
    expect(body.isVoidByStaff).toBe(
      "0', isVoid=0, voidDate=NULL, created_at='2026-12-31 17:25:00', updated_at='2026-12-31 17:25:00",
    );
    expect(body.drawId).toBe(1960);
  });
});
