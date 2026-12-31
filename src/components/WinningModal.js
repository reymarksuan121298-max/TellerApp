// language: JavaScript, file: src/components/WinningModal.js, target: React Native (Android / iOS)
// Winning receipts table from GET /api/accountant/UnclaimedReceipts.
// Toggles isClaim=0 (unclaimed) and isClaim=1 (claimed, adds Claimed Date).
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {colors, radius, shadow} from '../theme';
import {fetchWinningReceipts} from '../api/client';
import {formatDrawTime, formatPeso, todayManila} from '../api/format';
import {sortReceiptsByDrawTime} from '../api/winning';

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

// "2PM 2026-12-31" / "10:30AM 2026-12-31" — matches the reference report.
function formatDrawCell(receipt) {
  const rawDate = receipt.drawDate ?? receipt.draw_date ?? receipt.created_at ?? '';
  const dateMatch = /^(\d{4}-\d{2}-\d{2})/.exec(String(rawDate));
  const date = dateMatch ? dateMatch[1] : '';
  const drawTime = receipt.drawTime ?? receipt.draw_time;
  const time = drawTime != null && drawTime !== '' ? formatDrawTime(drawTime) : '';
  return [time, date].filter(Boolean).join(' ');
}

function plainAmount(value) {
  const n = Number(value) || 0;
  return Number.isInteger(n) ? String(n) : n.toFixed(2);
}

// Claim date in the report is minute precision: "2026-12-31 15:48".
function formatClaimDate(value) {
  if (!value) {
    return '';
  }
  return String(value).replace('T', ' ').slice(0, 16).trim();
}

function tellerCell(receipt) {
  return receipt.fullName || receipt.fullname || receipt.username || `Teller #${receipt.tellerId ?? '—'}`;
}

const COLUMNS_UNCLAIMED = [
  {key: 'teller', label: 'Teller', width: 152, align: 'left'},
  {key: 'tx', label: 'Trans. ID', width: 132, align: 'center'},
  {key: 'draw', label: 'Draw', width: 122, align: 'center'},
  {key: 'betNo', label: 'Bet No.', width: 70, align: 'right'},
  {key: 'betCode', label: 'Bet Code', width: 70, align: 'right'},
  {key: 'betAmount', label: 'Bet Amount', width: 80, align: 'right'},
  {key: 'winAmount', label: 'Win Amount', width: 84, align: 'right'},
];

const COLUMNS_CLAIMED = [
  ...COLUMNS_UNCLAIMED,
  {key: 'claimDate', label: 'Claimed Date', width: 122, align: 'center'},
];

function cellValue(receipt, key) {
  switch (key) {
    case 'teller':
      return tellerCell(receipt);
    case 'tx':
      return receipt.transactionId ?? receipt.transaction_id ?? '';
    case 'draw':
      return formatDrawCell(receipt);
    case 'betNo':
      return receipt.betNo ?? receipt.bet_no ?? '';
    case 'betCode':
      return receipt.betCode ?? receipt.bet_code ?? '';
    case 'betAmount':
      return plainAmount(receipt.betAmount ?? receipt.bet_amount);
    case 'winAmount':
      return plainAmount(receipt.winAmount ?? receipt.win_amount);
    case 'claimDate':
      return formatClaimDate(receipt.claimDate ?? receipt.claim_date);
    default:
      return '';
  }
}

export default function WinningModal({visible, onClose, account}) {
  const insets = useSafeAreaInsets();
  const today = useMemo(() => todayManila(), []);
  const [isClaim, setIsClaim] = useState(0);
  const [from, setFrom] = useState(today);
  const [to, setTo] = useState(today);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [receipts, setReceipts] = useState([]);
  const [showAllRows, setShowAllRows] = useState(false);

  const load = useCallback(
    async (claimFlag = isClaim, fromDate = from, toDate = to) => {
      if (!account?.token) {
        return;
      }
      if (!DATE_RE.test(fromDate) || !DATE_RE.test(toDate)) {
        setError('Dates must be YYYY-MM-DD.');
        return;
      }
      if (fromDate > toDate) {
        setError('From date must be on or before To date.');
        return;
      }
      setLoading(true);
      setError(null);
      setShowAllRows(false);
      try {
        const result = await fetchWinningReceipts({
          token: account.token,
          identity: account.identity,
          isClaim: claimFlag,
          from: fromDate,
          to: toDate,
        });
        if (!result.ok) {
          setReceipts([]);
          setError(result.message || 'Could not load winning receipts.');
          return;
        }
        setReceipts(result.receipts || []);
      } catch (requestError) {
        setReceipts([]);
        setError(requestError?.message || 'Network error while loading winning receipts.');
      } finally {
        setLoading(false);
      }
    },
    [account?.token, account?.identity, isClaim, from, to],
  );

  useEffect(() => {
    if (visible) {
      load(isClaim, from, to);
    }
    // Only refetch when the sheet opens or the claim tab changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, isClaim]);

  const columns = isClaim === 1 ? COLUMNS_CLAIMED : COLUMNS_UNCLAIMED;
  const tableWidth = useMemo(() => columns.reduce((sum, column) => sum + column.width, 0), [columns]);
  // Server order is insertion/id order — override with draw time descending.
  const sortedReceipts = useMemo(() => sortReceiptsByDrawTime(receipts), [receipts]);
  const totalWin = useMemo(
    () => sortedReceipts.reduce((sum, item) => sum + (Number(item.winAmount) || 0), 0),
    [sortedReceipts],
  );
  const visibleRows = showAllRows ? sortedReceipts : sortedReceipts.slice(0, 150);

  const switchClaim = flag => {
    if (flag !== isClaim) {
      setIsClaim(flag);
    }
  };

  const useToday = () => {
    setFrom(today);
    setTo(today);
    load(isClaim, today, today);
  };

  const useSevenDays = () => {
    const start = todayManila(-6);
    setFrom(start);
    setTo(today);
    load(isClaim, start, today);
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>
        <Pressable style={styles.overlay} onPress={onClose} />
        <View style={[styles.sheet, {paddingBottom: insets.bottom + 12}]}>
          <View style={styles.handle} />
          <View style={styles.headerRow}>
            <View style={styles.flex}>
              <Text style={styles.title}>Winning receipts</Text>
              <Text style={styles.subtitle}>
                {isClaim === 1 ? 'Claimed winners' : 'Unclaimed winners'} · {account?.username}
              </Text>
            </View>
            <Pressable onPress={() => load(isClaim, from, to)} hitSlop={8} style={styles.refreshBtn} disabled={loading}>
              <Text style={styles.refreshText}>{loading ? 'Loading…' : 'Refresh'}</Text>
            </Pressable>
          </View>

          {/* Unclaimed / claimed tabs */}
          <View style={styles.tabsRow}>
            <Pressable
              style={[styles.tab, isClaim === 0 && styles.tabActive]}
              onPress={() => switchClaim(0)}
              disabled={loading}>
              <Text style={[styles.tabText, isClaim === 0 && styles.tabTextActive]}>Unclaimed (isClaim=0)</Text>
            </Pressable>
            <Pressable
              style={[styles.tab, isClaim === 1 && styles.tabActiveClaimed]}
              onPress={() => switchClaim(1)}
              disabled={loading}>
              <Text style={[styles.tabText, isClaim === 1 && styles.tabTextActive]}>Claimed (isClaim=1)</Text>
            </Pressable>
          </View>

          {/* Date range */}
          <View style={styles.filterRow}>
            <TextInput
              style={styles.dateInput}
              value={from}
              onChangeText={setFrom}
              placeholder="From YYYY-MM-DD"
              placeholderTextColor="#8A8F98"
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={10}
              editable={!loading}
            />
            <Text style={styles.dateDash}>–</Text>
            <TextInput
              style={styles.dateInput}
              value={to}
              onChangeText={setTo}
              placeholder="To YYYY-MM-DD"
              placeholderTextColor="#8A8F98"
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={10}
              editable={!loading}
            />
            <Pressable style={styles.applyBtn} onPress={() => load(isClaim, from, to)} disabled={loading}>
              <Text style={styles.applyText}>Apply</Text>
            </Pressable>
          </View>
          <View style={styles.quickRow}>
            <Pressable style={styles.quickChip} onPress={useToday} disabled={loading}>
              <Text style={styles.quickText}>Today</Text>
            </Pressable>
            <Pressable style={styles.quickChip} onPress={useSevenDays} disabled={loading}>
              <Text style={styles.quickText}>Last 7 days</Text>
            </Pressable>
          </View>

          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          {receipts.length > 0 ? (
            <View style={styles.summaryRow}>
              <Text style={styles.summaryText}>
                {receipts.length} {isClaim === 1 ? 'claimed' : 'unclaimed'} winning receipt
                {receipts.length === 1 ? '' : 's'}
                {receipts.length > visibleRows.length ? ` · showing ${visibleRows.length}` : ''}
              </Text>
              <Text style={styles.summaryTotal}>Win {formatPeso(totalWin)}</Text>
            </View>
          ) : null}

          <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
            {loading && receipts.length === 0 ? (
              <View style={styles.centerBox}>
                <ActivityIndicator color={colors.primary} />
                <Text style={styles.centerText}>Fetching {isClaim ? 'claimed' : 'unclaimed'} winning receipts…</Text>
              </View>
            ) : receipts.length === 0 ? (
              <View style={styles.centerBox}>
                <Text style={styles.emptyTitle}>No winning receipts</Text>
                <Text style={styles.emptySub}>
                  No {isClaim ? 'claimed' : 'unclaimed'} winners for {from}
                  {to !== from ? ` to ${to}` : ''}.
                </Text>
              </View>
            ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator nestedScrollEnabled>
                <View style={[styles.table, {width: tableWidth}]}>
                  <View style={styles.tableHeaderRow}>
                    {columns.map(column => (
                      <View key={column.key} style={[styles.headerCell, {width: column.width}]}>
                        <Text style={styles.headerText} numberOfLines={1}>
                          {column.label}
                        </Text>
                      </View>
                    ))}
                  </View>
                  {visibleRows.map((receipt, index) => (
                    <View
                      key={`${receipt.id ?? receipt.transactionId ?? index}_${receipt.betNo}_${index}`}
                      style={[styles.tableRow, index % 2 === 1 && styles.tableRowAlt]}>
                      {columns.map(column => (
                        <View
                          key={column.key}
                          style={[styles.bodyCell, {width: column.width, alignItems: cellAlign(column.align)}]}>
                          <Text
                            style={[styles.bodyText, column.key === 'betNo' && styles.bodyTextStrong]}
                            numberOfLines={column.key === 'teller' ? 2 : 1}>
                            {cellValue(receipt, column.key)}
                          </Text>
                        </View>
                      ))}
                    </View>
                  ))}
                </View>
              </ScrollView>
            )}
            {receipts.length > visibleRows.length ? (
              <Pressable style={styles.moreBtn} onPress={() => setShowAllRows(true)} hitSlop={6}>
                <Text style={styles.moreText}>Show all {receipts.length} receipts</Text>
              </Pressable>
            ) : null}
          </ScrollView>

          <Pressable style={styles.closeBtn} onPress={onClose}>
            <Text style={styles.closeBtnText}>Close</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function cellAlign(align) {
  if (align === 'right') {
    return 'flex-end';
  }
  if (align === 'center') {
    return 'center';
  }
  return 'flex-start';
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  root: {flex: 1, justifyContent: 'flex-end'},
  overlay: {...StyleSheet.absoluteFillObject, backgroundColor: colors.overlay},
  sheet: {
    backgroundColor: colors.white,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 16,
    paddingTop: 10,
    height: '90%',
    ...shadow.sheet,
  },
  handle: {alignSelf: 'center', width: 42, height: 4.5, borderRadius: 3, backgroundColor: '#D5D9D2', marginBottom: 10},
  headerRow: {flexDirection: 'row', alignItems: 'center', marginBottom: 10},
  title: {fontSize: 19, fontWeight: '800', color: colors.text},
  subtitle: {fontSize: 12, color: colors.muted, marginTop: 2},
  refreshBtn: {paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: colors.primarySoft},
  refreshText: {fontSize: 12.5, fontWeight: '800', color: colors.primary},
  tabsRow: {flexDirection: 'row', marginBottom: 8},
  tab: {
    flex: 1,
    height: 40,
    borderRadius: radius.md,
    borderWidth: 1.2,
    borderColor: colors.border,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 6,
    backgroundColor: colors.white,
  },
  tabActive: {backgroundColor: colors.primary, borderColor: colors.primary},
  tabActiveClaimed: {backgroundColor: colors.teal, borderColor: colors.teal},
  tabText: {fontSize: 12.5, fontWeight: '800', color: colors.textSoft},
  tabTextActive: {color: colors.white},
  filterRow: {flexDirection: 'row', alignItems: 'center'},
  dateInput: {
    flex: 1,
    height: 40,
    borderWidth: 1.2,
    borderColor: colors.borderStrong,
    borderRadius: radius.sm,
    paddingHorizontal: 9,
    fontSize: 13,
    color: colors.text,
    backgroundColor: colors.white,
  },
  dateDash: {marginHorizontal: 5, color: colors.muted, fontWeight: '800'},
  applyBtn: {
    marginLeft: 6,
    height: 40,
    paddingHorizontal: 12,
    borderRadius: radius.sm,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  applyText: {fontSize: 12.5, fontWeight: '800', color: colors.primary},
  quickRow: {flexDirection: 'row', marginTop: 6, marginBottom: 4},
  quickChip: {
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: 999,
    paddingHorizontal: 11,
    paddingVertical: 5,
    marginRight: 6,
    backgroundColor: colors.white,
  },
  quickText: {fontSize: 11.5, fontWeight: '700', color: colors.textSoft},
  errorBox: {
    backgroundColor: colors.dangerSoft,
    borderLeftWidth: 3,
    borderLeftColor: colors.danger,
    borderRadius: radius.sm,
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginTop: 6,
  },
  errorText: {color: colors.danger, fontSize: 12.5, lineHeight: 17},
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.primarySoft,
    borderRadius: radius.md,
    paddingVertical: 7,
    paddingHorizontal: 10,
    marginTop: 6,
  },
  summaryText: {flex: 1, fontSize: 11.5, fontWeight: '700', color: colors.textSoft, marginRight: 6},
  summaryTotal: {fontSize: 13, fontWeight: '800', color: colors.primary},
  list: {flex: 1, marginTop: 8},
  listContent: {paddingBottom: 14},
  centerBox: {alignItems: 'center', paddingVertical: 46, paddingHorizontal: 20},
  centerText: {fontSize: 13, color: colors.muted, marginTop: 10},
  emptyTitle: {fontSize: 17, fontWeight: '800', color: colors.text},
  emptySub: {fontSize: 13.5, color: colors.muted, marginTop: 6, textAlign: 'center', lineHeight: 19},
  table: {
    borderWidth: 1,
    borderColor: '#9AA39B',
    borderRadius: 4,
    overflow: 'hidden',
    backgroundColor: colors.white,
  },
  tableHeaderRow: {flexDirection: 'row', backgroundColor: '#E8F0EA'},
  headerCell: {
    borderRightWidth: 1,
    borderColor: '#B6C0B7',
    paddingVertical: 8,
    paddingHorizontal: 6,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerText: {fontSize: 11.5, fontWeight: '800', color: '#1F2A22'},
  tableRow: {flexDirection: 'row', borderTopWidth: 1, borderColor: '#C9D1CA', backgroundColor: colors.white},
  tableRowAlt: {backgroundColor: '#F7FAF7'},
  bodyCell: {
    borderRightWidth: 1,
    borderColor: '#D5DCD6',
    paddingVertical: 7,
    paddingHorizontal: 6,
    justifyContent: 'center',
  },
  bodyText: {fontSize: 11.5, color: '#26312A'},
  bodyTextStrong: {fontWeight: '800'},
  moreBtn: {alignItems: 'center', paddingVertical: 12},
  moreText: {fontSize: 13, fontWeight: '800', color: colors.primary},
  closeBtn: {
    marginTop: 8,
    height: 48,
    borderRadius: radius.md,
    borderWidth: 1.2,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  closeBtnText: {fontSize: 15, fontWeight: '700', color: colors.textSoft},
});
