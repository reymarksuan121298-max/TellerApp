// language: JavaScript, file: src/api/format.js, target: React Native (Android / iOS)
// All draw dates are handled in Asia/Manila (UTC+8), the draw's home timezone.
const MANILA_OFFSET_MS = 8 * 60 * 60 * 1000;

export function pad2(n) {
  return String(n).padStart(2, '0');
}

export function manilaParts(input) {
  if (input) {
    // The admin draw endpoint and bets rows return Manila wall-clock strings
    // ("2026-12-31 00:00:00") without a timezone; read them as Manila time
    // instead of letting the handset timezone shift the date.
    const plain = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2})(?::(\d{2}))?)?$/.exec(String(input).trim());
    if (plain) {
      return {
        y: Number(plain[1]),
        M: Number(plain[2]),
        D: Number(plain[3]),
        h: Number(plain[4] || 0),
        m: Number(plain[5] || 0),
        s: Number(plain[6] || 0),
      };
    }
  }
  const date = input ? new Date(input) : new Date();
  const valid = isNaN(date.getTime()) ? new Date() : date;
  const m = new Date(valid.getTime() + MANILA_OFFSET_MS);
  return {
    y: m.getUTCFullYear(),
    M: m.getUTCMonth() + 1,
    D: m.getUTCDate(),
    h: m.getUTCHours(),
    m: m.getUTCMinutes(),
    s: m.getUTCSeconds(),
  };
}

// "19" -> "7PM", "21" -> "9PM", "10" -> "10AM", "10:30" -> "10:30AM", "1" -> "1AM"
export function formatDrawTime(drawTime) {
  const text = String(drawTime ?? '').trim();
  const match = /^(\d{1,2})(?::(\d{2}))?/.exec(text);
  if (!match) {
    return text;
  }
  const hour24 = parseInt(match[1], 10);
  const minute = match[2];
  const suffix = hour24 >= 12 ? 'PM' : 'AM';
  const hour12 = hour24 % 12 || 12;
  return minute ? `${hour12}:${minute}${suffix}` : `${hour12}${suffix}`;
}

// ISO timestamp -> "12-25-26"
export function formatDrawDate(iso) {
  const p = manilaParts(iso);
  return `${pad2(p.M)}-${pad2(p.D)}-${pad2(p.y % 100)}`;
}

// Matches the green draw bar in the reference build: "9PM 12-25-26"
export function drawLabel(draw) {
  if (!draw) {
    return 'No draw';
  }
  const time = formatDrawTime(draw.drawTime);
  const date = draw.created_at ? formatDrawDate(draw.created_at) : formatDrawDate();
  return `${time} ${date}`;
}

export function formatPeso(amount) {
  const value = Number(amount) || 0;
  return `₱${value.toFixed(2).replace(/\B(?=(\d{3})+(?!\d))/g, ',')}`;
}

export function formatPlainAmount(amount) {
  return (Number(amount) || 0).toFixed(2);
}

export function formatDateTimeManila(iso) {
  const p = manilaParts(iso);
  const hour12 = p.h % 12 || 12;
  const suffix = p.h >= 12 ? 'PM' : 'AM';
  return `${pad2(p.M)}-${pad2(p.D)}-${p.y} ${hour12}:${pad2(p.m)}${suffix}`;
}

const MONTHS_SHORT = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

// Receipt DATE/TIME line, matching the printed receipt: "Dec-24-26 14:52"
// (Manila wall clock, 24-hour time, month abbreviation + 2-digit year).
export function formatReceiptDateTime(input) {
  const p = manilaParts(input);
  const month = MONTHS_SHORT[p.M - 1] || pad2(p.M);
  return `${month}-${pad2(p.D)}-${pad2(p.y % 100)} ${pad2(p.h)}:${pad2(p.m)}`;
}

export function todayManila(offsetDays = 0) {
  const p = manilaParts(Date.now() + offsetDays * 24 * 60 * 60 * 1000);
  return `${p.y}-${pad2(p.M)}-${pad2(p.D)}`;
}

export function gameLabel({rambolito, isLocal}) {
  if (rambolito) {
    return 'Rambolito';
  }
  return isLocal ? 'Local' : 'National';
}

export function modeLabel(isLocal) {
  return isLocal ? 'Local' : 'National';
}
