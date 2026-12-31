// language: JavaScript, file: src/printer/receipt.js, target: React Native (Android / iOS)
// Layout model for the printed betting receipt (58mm thermal, 32 columns):
//
//   [ GLOWING | PCSO | STL logos raster ]
//          GLOWING FORTUNE
//     PCSO-STL AUTHORIZED AGENT CORP.
//      PROVINCE OF LANAO DEL NORTE
//                ILIGAN
//   AGENT : ILI - Daphie B. Noval
//   DATE/TIME : Dec-24-26 14:52
//   DRAW : 5PM
//   CODE :  1̶2̶2̶4̶2̶6̶-̶O̶U̶I̶G̶N̶C̶O̶4̶
//   ________________________________
//   Number     Amount        Win
//   TS3-817        10         5000
//   RS3-168         6          500
//   --------------------------------
//            Total: 34.00
//    Winning tickets should be claimed within
//   1 year after bet date, otherwise winning
//            prize shall be forfeited.
//            No TICKET, NO PAYOUT
//           Thank you and Play again!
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

// Left-aligned 3-column row with 2-space indent for a 32-column printer:
//   Number   Amount  Win
//   RS3-257  30      2500
export function receiptRowColumns(number, amount, win, width = 32) {
  const indent = '  ';
  const col1 = 9;
  const col2 = 8;
  const col3 = Math.max(4, width - indent.length - col1 - col2);
  return (
    indent +
    String(number).slice(0, col1).padEnd(col1, ' ') +
    String(amount).slice(0, col2).padEnd(col2, ' ') +
    String(win).slice(0, col3).padEnd(col3, ' ')
  );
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
  const outlet = account?.outlet || account?.location || account?.address || account?.username || 'OUTLET';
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
    dateTime: formatReceiptDateTime(printedAt),
    drawText,
    code,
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
