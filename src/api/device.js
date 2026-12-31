// language: JavaScript, file: src/api/device.js, target: React Native (Android / iOS)
// Virtual device identity used by the 1:1 device-bind handshake.
// Each saved account owns one persisted identity, so one handset can present
// several distinct "devices" to the teller API (multi-login on one phone).
import {Platform} from 'react-native';
import {APP_VERSION} from '../config';

const HEX = '0123456789abcdef';
const ALNUM = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

function randomChars(alphabet, n) {
  let out = '';
  for (let i = 0; i < n; i += 1) {
    out += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return out;
}

function randomDigits(n) {
  let out = '';
  for (let i = 0; i < n; i += 1) {
    out += String(Math.floor(Math.random() * 10));
  }
  return out;
}

// Luhn check digit so the virtual IMEI passes client-side format checks.
function luhnCheckDigit(body14) {
  let sum = 0;
  for (let i = 0; i < body14.length; i += 1) {
    let digit = Number(body14[body14.length - 1 - i]);
    if (i % 2 === 0) {
      digit *= 2;
      if (digit > 9) {
        digit -= 9;
      }
    }
    sum += digit;
  }
  return String((10 - (sum % 10)) % 10);
}

export function newDeviceIdentity() {
  const imeiBody = `35${randomDigits(12)}`;
  const macOctets = Array.from({length: 5}, () => randomDigits(2));
  // 02:.. is a locally administered, unicast MAC.
  return {
    deviceId: randomChars(HEX, 16),
    imei: imeiBody + luhnCheckDigit(imeiBody),
    serial: `R58N${randomChars(ALNUM, 8)}`,
    mac: `02:${macOctets.join(':')}`,
    issuedAt: new Date().toISOString(),
  };
}

// The original app binds one device to one teller. We cannot see its compiled
// request builder, so the handshake is sent with the field aliases a Laravel
// teller controller commonly reads; every alias carries the same value.
export function buildLoginPayload({username, password, identity}) {
  const constants = Platform.constants || {};
  const model = constants.Model || 'Android Device';
  const brand = constants.Brand || 'Android';
  return {
    username,
    password,
    device_id: identity.deviceId,
    deviceId: identity.deviceId,
    device_uuid: identity.deviceId,
    uuid: identity.deviceId,
    android_id: identity.deviceId,
    androidId: identity.deviceId,
    imei: identity.imei,
    device_imei: identity.imei,
    serial: identity.serial,
    device_serial: identity.serial,
    mac_address: identity.mac,
    macAddress: identity.mac,
    device_name: `${brand} ${model}`,
    device_model: model,
    device_brand: brand,
    device_type: 'mobile',
    platform: String(Platform.OS),
    os_version: String(Platform.Version ?? ''),
    app_version: APP_VERSION,
  };
}

// Minimal handshake: only the canonical device-id field names.
export function buildMinimalLoginPayload({username, password, identity}) {
  return {
    username,
    password,
    device_id: identity.deviceId,
    deviceId: identity.deviceId,
  };
}

// Restart from just the user credential — no device fields or device headers.
export function buildCredentialOnlyPayload({username, password}) {
  return {username, password};
}

// Replace only the device id on an identity (manual override typed on the
// login card). Returns the identity unchanged when the value is not usable.
export function withDeviceId(identity, deviceId) {
  const trimmed = String(deviceId || '').trim();
  if (!/^[A-Za-z0-9:_.-]{6,64}$/.test(trimmed)) {
    return identity;
  }
  return {...identity, deviceId: trimmed};
}

export function deviceHeaders(identity) {
  const headers = {
    'X-Requested-With': 'XMLHttpRequest',
    'X-App-Version': APP_VERSION,
    'X-Device-Type': 'mobile',
  };
  if (identity && identity.deviceId) {
    headers['X-Device-Id'] = identity.deviceId;
    headers['X-Device-Uuid'] = identity.deviceId;
  }
  return headers;
}
