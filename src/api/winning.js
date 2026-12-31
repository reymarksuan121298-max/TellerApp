// language: JavaScript, file: src/api/winning.js, target: React Native (Android / iOS)
// Turns /api/accountant/UnclaimedReceipts rows into per-draw winning
// combination groups (drawId + betCode) for the Winning receipts sheet.
export const BET_CODE_LABELS = {
  TS3: '3D Straight · National',
  TL3: '3D Straight · Local',
  RS3: 'Rambolito 3D · National',
  RL3: 'Rambolito 3D · Local',
  S2: '2D · National',
  L2: '2D · Local',
  '4D': '4D',
};

export function betCodeLabel(code) {
  return BET_CODE_LABELS[String(code || '').toUpperCase()] || String(code || 'Winning');
}

// Minutes of day from a server drawTime: "14" -> 840, "10:30" -> 630.
// Also tolerates "2PM" / "2:30PM" in case a row was normalized upstream.
export function drawTimeMinutes(drawTime) {
  const text = String(drawTime ?? '').trim();
  const match = /^(\d{1,2})(?::(\d{2}))?\s*(AM|PM)?/i.exec(text);
  if (!match) {
    return 0;
  }
  let hour = parseInt(match[1], 10);
  const minute = parseInt(match[2] || '0', 10);
  const suffix = match[3] ? match[3].toUpperCase() : null;
  if (suffix === 'PM' && hour < 12) {
    hour += 12;
  }
  if (suffix === 'AM' && hour === 12) {
    hour = 0;
  }
  return hour * 60 + minute;
}

// Sortable instant for a receipt: Manila draw date ("YYYY-MM-DD") plus the
// draw's minute of day. Falls back to created_at when drawDate is absent.
export function receiptDrawKey(receipt) {
  const rawDate = String(receipt.drawDate ?? receipt.draw_date ?? receipt.created_at ?? '').trim();
  const dateMatch = /^(\d{4}-\d{2}-\d{2})/.exec(rawDate);
  const date = dateMatch ? dateMatch[1] : '';
  const minutes = drawTimeMinutes(receipt.drawTime ?? receipt.draw_time);
  return `${date}|${String(minutes).padStart(4, '0')}`;
}

// The server returns UnclaimedReceipts in insertion/id order, not by draw
// time. Override that client-side: latest draw first (desc), tie-broken by
// created_at desc so newer tickets sit on top inside the same draw.
export function sortReceiptsByDrawTime(receipts) {
  return [...(receipts || [])].sort((a, b) => {
    const keyA = receiptDrawKey(a);
    const keyB = receiptDrawKey(b);
    if (keyA !== keyB) {
      return keyA < keyB ? 1 : -1;
    }
    const createdA = String(a.created_at ?? '').replace('T', ' ');
    const createdB = String(b.created_at ?? '').replace('T', ' ');
    if (createdA !== createdB) {
      return createdA < createdB ? 1 : -1;
    }
    return Number(b.id ?? 0) - Number(a.id ?? 0);
  });
}

// One group per draw + betCode. `numbers` are the unique winning betNo values
// carried by the matched receipts, and claim counts split unclaimed/claimed.
export function winningGroups(receipts) {
  const map = new Map();
  (receipts || []).forEach(receipt => {
    const drawId = receipt.drawId ?? receipt.draw_id ?? '';
    const betCode = String(receipt.betCode ?? receipt.bet_code ?? '').toUpperCase();
    const key = `${drawId}_${betCode || 'X'}`;
    let group = map.get(key);
    if (!group) {
      group = {
        key,
        drawId,
        betCode,
        label: betCodeLabel(betCode),
        drawTime: receipt.drawTime ?? receipt.draw_time ?? null,
        drawDate: receipt.drawDate ?? receipt.draw_date ?? receipt.created_at ?? null,
        numbers: new Set(),
        receipts: 0,
        claimed: 0,
        unclaimed: 0,
        totalWin: 0,
      };
      map.set(key, group);
    }
    const betNo = String(receipt.betNo ?? receipt.bet_no ?? '').trim();
    if (betNo) {
      group.numbers.add(betNo);
    }
    group.receipts += 1;
    if (Number(receipt.isClaim) === 1) {
      group.claimed += 1;
    } else {
      group.unclaimed += 1;
    }
    group.totalWin += Number(receipt.winAmount ?? 0) || 0;
  });
  return Array.from(map.values())
    .map(group => ({...group, numbers: Array.from(group.numbers).sort()}))
    .sort((a, b) => {
      const dateA = String(a.drawDate || '');
      const dateB = String(b.drawDate || '');
      if (dateA !== dateB) {
        return dateA < dateB ? 1 : -1;
      }
      return Number(b.drawId || 0) - Number(a.drawId || 0);
    });
}
