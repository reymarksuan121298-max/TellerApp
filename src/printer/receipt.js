// language: JavaScript, file: src/printer/receipt.js, target: React Native (Android / iOS)
// Layout model for the printed betting receipt (58mm thermal, 32 columns),
// matching the Glowing Fortune / STL LDN ticket sample:
//
//   [ PCSO | GLOWING FORTUNE | STL logos raster ]
//          GLOWING FORTUNE
//     PCSO-STL AUTHORIZED AGENT CORP.
//      PROVINCE OF LANAO DEL NORTE
//                ILIGAN
//   AGENT : ILI - Mary Hope C.
//   Cosenillo
//   DATE/TIME : Dec-29-26 16:53
//   DRAW : 9PM
//   CODE :  122926-AUTIBBQ   (struck through)
//   ________________________________
//   Number     Amount    Win
//   TS3-282      10       5000
//   TS3-252      10       5000
//   --------------------------------
//            Total: 20.00
//    Winning tickets should be claimed within
//   1 year after bet date, otherwise winning
//            prize shall be forfeited.
//            No TICKET, NO PAYOUT
//          Thank you and Play again!
//               [ QR code ]
//                v1.0.22
import { APP_VERSION } from '../config';
import { betCodeFor, computeWinAmount } from '../api/bets';
import { formatDrawTime, formatPlainAmount, formatReceiptDateTime } from '../api/format';

export const RECEIPT_HEADER_LINES = [
  'GLOWING FORTUNE',
  'PCSO-STL AUTHORIZED AGENT CORP.',
  'PROVINCE OF LANAO DEL NORTE',
];

// Large centered branch name from the pre-printed header block. Fixed on every
// ticket in the LDN outlet (the teller `outlet` code such as "ILI 412" is not
// what appears on the receipt).
export const RECEIPT_OUTLET_NAME = 'ILIGAN';

export const RECEIPT_FOOTER_LINES = [
  'Winning tickets should be claimed within',
  '1 year after bet date, otherwise winning',
  'prize shall be forfeited.',
  'No TICKET, NO PAYOUT',
  'Thank you and Play again!',
];

// "10" -> "10", "6" -> "6", "12.5" -> "12.50" (plain numbers, no separators).
export function trimAmount(value) {
  const n = Number(value) || 0;
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

// Left-aligned 3-column row for a 32-column printer:
//   Number     Amount    Win
//   TS3-282      10       5000
export function receiptRowColumns(number, amount, win, width = 32) {
  const indent = '  ';
  const col1 = 10;
  const col2 = 10;
  const col3 = Math.max(4, width - indent.length - col1 - col2);
  return (
    indent +
    String(number).slice(0, col1).padEnd(col1, ' ') +
    String(amount).slice(0, col2).padEnd(col2, ' ') +
    String(win).slice(0, col3).padEnd(col3, ' ')
  );
}

// Word-wrap a line to `width` columns without breaking words. Used for the
// AGENT field so long teller names wrap like the sample ticket
// ("AGENT : ILI - Mary Hope C." / "Cosenillo").
export function wrapReceiptLine(text, width = 32) {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  if (!words.length) {
    return [''];
  }
  const lines = [];
  let current = '';
  for (const word of words) {
    let rest = word;
    while (rest.length > width) {
      if (current) {
        lines.push(current);
        current = '';
      }
      lines.push(rest.slice(0, width));
      rest = rest.slice(width);
    }
    if (!current) {
      current = rest;
    } else if (current.length + 1 + rest.length <= width) {
      current += ` ${rest}`;
    } else {
      lines.push(current);
      current = rest;
    }
  }
  if (current) {
    lines.push(current);
  }
  return lines;
}

// One table line: `TS3-817   10   5000`. Win uses the explicit item.winAmount
// when the slip carries one (marked / manual override), otherwise the standard
// payout for the bet (same math the receipt sample shows).
export function receiptItemView(item, draw) {
  const number = String(item?.number ?? '').replace(/\s+/g, '');
  const rambolito = Boolean(item?.rambolito);
  const isLocal = Number(draw?.isLocal) === 1;
  const betCode = item?.betCode || betCodeFor({ number, rambolito, isLocal });
  const explicitWin = Number(item?.winAmount);
  const hasWin = item?.winAmount !== undefined && item?.winAmount !== null && item?.winAmount !== '' && explicitWin > 0;
  const win = hasWin
    ? explicitWin
    : computeWinAmount({
      betCode,
      betAmount: item?.amount,
      isLocal,
      lowWin: Boolean(item?.lowWin),
      betNo: number,
      rambolito,
    });
  return {
    code: betCode,
    number,
    numberLabel: `${betCode}-${number}`,
    amount: Number(item?.amount) || 0,
    amountText: trimAmount(item?.amount),
    win,
    winText: trimAmount(win),
  };
}

export function buildReceiptModel({ account, draw, items, subtotal, reference, printedAt, width = 32 }) {
  const outlet = RECEIPT_OUTLET_NAME;
  const agent = account?.fullName || account?.fullname || account?.username || 'Teller';
  const drawTime = draw?.drawTime ?? items?.[0]?.drawTime;
  const drawText =
    drawTime !== undefined && drawTime !== null && drawTime !== ''
      ? formatDrawTime(drawTime)
      : items?.[0]?.drawLabel || '-';
  const list = (items || []).map(item => receiptItemView(item, draw));
  const totalValue = subtotal !== undefined && subtotal !== null
    ? Number(subtotal) || 0
    : list.reduce((sum, item) => sum + item.amount, 0);
  const code = reference ? String(reference) : '-';

  return {
    headerLines: RECEIPT_HEADER_LINES,
    outlet,
    agent,
    agentLines: wrapReceiptLine(`AGENT : ${agent}`, width),
    dateTime: formatReceiptDateTime(printedAt),
    drawText,
    code,
    qrContent: code,
    divider: '-'.repeat(width),
    columns: {
      header: receiptRowColumns('Number', 'Amount', 'Win', width),
      rows: list.map(item => receiptRowColumns(item.numberLabel, item.amountText, item.winText, width)),
    },
    items: list,
    totalLine: `Total: ${formatPlainAmount(totalValue)}`,
    footerLines: RECEIPT_FOOTER_LINES,
    version: `v${APP_VERSION}`,
  };
}
