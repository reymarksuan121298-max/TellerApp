// language: JavaScript, file: src/components/HistoryModal.js, target: React Native (Android / iOS)
// Today's submitted bets for the active teller, straight from GET /api/teller/bet.
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, TextInput, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {colors, radius, shadow} from '../theme';
import {fetchBets, updateBetTime} from '../api/client';
import {normalizeBetTime} from '../api/bets';
import {formatDateTimeManila, formatDrawTime, formatPeso, todayManila} from '../api/format';

const BET_CODE_LABELS = {
  TS3: '3D Straight (National)',
  TL3: '3D Straight (Local)',
  RS3: 'Rambolito 3D (National)',
  RL3: 'Rambolito 3D (Local)',
  S2: '2D (National)',
  L2: '2D (Local)',
  '4D': '4D',
};

// GET /api/teller/bet returns one aggregated row per transactionId:
// {totalBetAmount, transactionId, type, created_at, drawTime, isVoid, status}.
// Individual bet rows from older payloads are still mapped when present.
function betView(bet) {
  const tx = bet.transactionId ?? bet.transaction_id ?? '';
  const isAggregate = bet.totalBetAmount !== undefined && bet.betNo === undefined;
  const txTail = tx ? String(tx).split('-').pop().slice(-4) : '';
  const number =
    bet.betNo ?? bet.bet_no ?? bet.number ?? bet.bet_number ?? bet.betNumber ?? bet.combination ?? bet.code ?? (txTail || '—');
  const isRambolito = Boolean(bet.rambolito ?? bet.is_rambolito ?? bet.isRambolito);
  const isLocal = Number(bet.isLocal ?? bet.is_local ?? 0) === 1;
  const betCode = bet.betCode ?? bet.bet_code ?? null;
  const game =
    bet.game ??
    bet.game_name ??
    bet.gameName ??
    BET_CODE_LABELS[betCode] ??
    (isRambolito ? 'Rambolito' : isAggregate ? 'Bet slip' : isLocal ? 'Local' : 'National');
  const amount = Number(bet.totalBetAmount ?? bet.amount ?? bet.bet_amount ?? bet.betAmount ?? bet.total ?? 0);
  const when = bet.created_at || bet.createdAt || bet.created;
  const drawTime = bet.drawTime ?? bet.draw_time ?? bet.draw?.drawTime;
  const isVoid = Boolean(bet.isVoid ?? bet.is_void);
  const status = isVoid ? 'VOID' : isAggregate ? null : bet.status ?? bet.bet_status;
  return {
    key: `${bet.id ?? tx ?? number}_${when ?? ''}_${amount}`,
    number: String(number),
    game: String(game),
    amount,
    when,
    drawTime,
    status,
    tx: tx ? String(tx) : null,
  };
}

export default function HistoryModal({visible, onClose, account}) {
  const insets = useSafeAreaInsets();
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  const [note, setNote] = useState(null);
  const [bets, setBets] = useState([]);
  const [editingTx, setEditingTx] = useState(null);
  const [editTime, setEditTime] = useState('');
  const [savingTime, setSavingTime] = useState(false);
  const [editError, setEditError] = useState(null);
  const date = useMemo(() => todayManila(), []);

  const load = useCallback(async () => {
    if (!account?.token) {
      return;
    }
    setLoading(true);
    setError(null);
    setNote(null);
    try {
      const result = await fetchBets({
        token: account.token,
        identity: account.identity,
        tellerId: account.tellerId,
        from: date,
        to: date,
      });
      if (!result.ok) {
        setBets([]);
        setError(result.message || 'Could not load bets.');
        return;
      }
      setBets(result.bets || []);
      if (!result.bets?.length) {
        setNote(result.json?.message || 'No bets found for today.');
      }
    } catch (requestError) {
      setBets([]);
      setError(requestError?.message || 'Network error while loading bets.');
    } finally {
      setLoading(false);
    }
  }, [account?.token, account?.identity, account?.tellerId, date]);

  useEffect(() => {
    if (visible) {
      load();
    }
  }, [visible, load]);

  // Newest (overridden) bet time first.
  const rows = useMemo(() => {
    const sortKey = row => String(row.when || '').replace('T', ' ').trim();
    return bets
      .map(betView)
      .sort((a, b) => {
        const keyA = sortKey(a);
        const keyB = sortKey(b);
        if (keyA === keyB) {
          return 0;
        }
        return keyA < keyB ? 1 : -1;
      });
  }, [bets]);
  const total = useMemo(() => rows.reduce((sum, row) => sum + row.amount, 0), [rows]);

  const startEdit = row => {
    setEditingTx(row.tx);
    setEditTime(normalizeBetTime(row.when) || String(row.when || '').slice(0, 19));
    setEditError(null);
  };

  const cancelEdit = () => {
    setEditingTx(null);
    setEditTime('');
    setEditError(null);
  };

  const saveEdit = async () => {
    const normalized = normalizeBetTime(editTime);
    if (!normalized) {
      setEditError('Use YYYY-MM-DD HH:mm:ss, e.g. 2026-12-31 16:40:00.');
      return;
    }
    if (!editingTx) {
      return;
    }
    setSavingTime(true);
    setEditError(null);
    try {
      const result = await updateBetTime({
        token: account.token,
        identity: account.identity,
        tellerId: account.tellerId,
        transactionId: editingTx,
        betTime: normalized,
      });
      if (!result.ok) {
        setEditError(result.message || 'Could not update bet time.');
        return;
      }
      setEditingTx(null);
      setEditTime('');
      await load();
    } catch (requestError) {
      setEditError(requestError?.message || 'Network error while updating bet time.');
    } finally {
      setSavingTime(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>
        <Pressable style={styles.overlay} onPress={onClose} />
        <View style={[styles.sheet, {paddingBottom: insets.bottom + 12}]}>
          <View style={styles.handle} />
          <View style={styles.headerRow}>
            <View style={styles.flex}>
              <Text style={styles.title}>Bet history</Text>
              <Text style={styles.subtitle}>
                {account?.username} · {date} (Asia/Manila)
              </Text>
            </View>
            <Pressable onPress={load} hitSlop={8} style={styles.refreshBtn} disabled={loading}>
              <Text style={styles.refreshText}>{loading ? 'Loading…' : 'Refresh'}</Text>
            </Pressable>
          </View>

          {rows.length > 0 ? (
            <View style={styles.summaryRow}>
              <Text style={styles.summaryText}>
                {rows.length} bet{rows.length === 1 ? '' : 's'}
              </Text>
              <Text style={styles.summaryTotal}>{formatPeso(total)}</Text>
            </View>
          ) : null}

          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
            </View>
          ) : null}

          <ScrollView style={styles.list} contentContainerStyle={styles.listContent}>
            {loading && rows.length === 0 ? (
              <View style={styles.centerBox}>
                <ActivityIndicator color={colors.primary} />
                <Text style={styles.centerText}>Fetching today's bets…</Text>
              </View>
            ) : rows.length === 0 ? (
              <View style={styles.centerBox}>
                <Text style={styles.emptyTitle}>Nothing here yet</Text>
                <Text style={styles.emptySub}>{note || error || 'Submitted bets will appear here.'}</Text>
              </View>
            ) : (
              rows.map(row => (
                <View key={row.key} style={styles.betRowWrap}>
                  <View style={styles.betRow}>
                    <View style={styles.betNumberBox}>
                      <Text style={styles.betNumber}>{row.number}</Text>
                    </View>
                    <View style={styles.flex}>
                      <Text style={styles.betGame} numberOfLines={1}>
                        {row.game}
                        {row.status != null ? ` · ${row.status}` : ''}
                      </Text>
                      <Text style={styles.betMeta} numberOfLines={1}>
                        {row.when ? formatDateTimeManila(row.when) : date}
                        {row.drawTime ? ` · draw ${formatDrawTime(row.drawTime)}` : ''}
                        {row.tx ? ` · ${row.tx}` : ''}
                      </Text>
                    </View>
                    <View style={styles.rowRight}>
                      <Text style={styles.betAmount}>{formatPeso(row.amount)}</Text>
                      {row.tx ? (
                        <Pressable onPress={() => startEdit(row)} hitSlop={6} disabled={savingTime}>
                          <Text style={styles.editTimeLink}>Edit time</Text>
                        </Pressable>
                      ) : null}
                    </View>
                  </View>
                  {editingTx && editingTx === row.tx ? (
                    <View style={styles.editBox}>
                      <TextInput
                        style={styles.editInput}
                        value={editTime}
                        onChangeText={setEditTime}
                        placeholder="YYYY-MM-DD HH:mm:ss"
                        placeholderTextColor="#8A8F98"
                        autoCapitalize="none"
                        autoCorrect={false}
                        editable={!savingTime}
                      />
                      <View style={styles.editActions}>
                        <Pressable
                          style={[styles.editSaveBtn, savingTime && styles.editBtnDisabled]}
                          onPress={saveEdit}
                          disabled={savingTime}>
                          <Text style={styles.editSaveText}>{savingTime ? 'Saving…' : 'Save time'}</Text>
                        </Pressable>
                        <Pressable style={styles.editCancelBtn} onPress={cancelEdit} disabled={savingTime}>
                          <Text style={styles.editCancelText}>Cancel</Text>
                        </Pressable>
                      </View>
                      {editError ? <Text style={styles.editErrorText}>{editError}</Text> : null}
                    </View>
                  ) : null}
                </View>
              ))
            )}
          </ScrollView>

          <Pressable style={styles.closeBtn} onPress={onClose}>
            <Text style={styles.closeBtnText}>Close</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  root: {flex: 1, justifyContent: 'flex-end'},
  overlay: {...StyleSheet.absoluteFillObject, backgroundColor: colors.overlay},
  sheet: {
    backgroundColor: colors.white,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 10,
    height: '80%',
    ...shadow.sheet,
  },
  handle: {alignSelf: 'center', width: 42, height: 4.5, borderRadius: 3, backgroundColor: '#D5D9D2', marginBottom: 10},
  headerRow: {flexDirection: 'row', alignItems: 'center', marginBottom: 10},
  title: {fontSize: 19, fontWeight: '800', color: colors.text},
  subtitle: {fontSize: 12, color: colors.muted, marginTop: 2},
  refreshBtn: {paddingHorizontal: 12, paddingVertical: 8, borderRadius: 8, backgroundColor: colors.primarySoft},
  refreshText: {fontSize: 12.5, fontWeight: '800', color: colors.primary},
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    backgroundColor: colors.primarySoft,
    borderRadius: radius.md,
    paddingVertical: 10,
    paddingHorizontal: 12,
    marginBottom: 8,
  },
  summaryText: {fontSize: 13, fontWeight: '700', color: colors.textSoft},
  summaryTotal: {fontSize: 18, fontWeight: '800', color: colors.primary},
  errorBox: {
    backgroundColor: colors.dangerSoft,
    borderLeftWidth: 3,
    borderLeftColor: colors.danger,
    borderRadius: radius.sm,
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginBottom: 8,
  },
  errorText: {color: colors.danger, fontSize: 12.5, lineHeight: 17},
  list: {flex: 1},
  listContent: {paddingBottom: 12},
  centerBox: {alignItems: 'center', paddingVertical: 46, paddingHorizontal: 20},
  centerText: {fontSize: 13, color: colors.muted, marginTop: 10},
  emptyTitle: {fontSize: 17, fontWeight: '800', color: colors.text},
  emptySub: {fontSize: 13.5, color: colors.muted, marginTop: 6, textAlign: 'center', lineHeight: 19},
  betRowWrap: {borderBottomWidth: 1, borderBottomColor: '#ECEFE9'},
  betRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 11,
  },
  rowRight: {alignItems: 'flex-end', marginLeft: 8},
  editTimeLink: {fontSize: 11, fontWeight: '800', color: colors.primary, marginTop: 3},
  editBox: {
    backgroundColor: '#F4F6F1',
    borderRadius: radius.sm,
    padding: 8,
    marginBottom: 9,
  },
  editInput: {
    height: 40,
    borderWidth: 1.2,
    borderColor: colors.borderStrong,
    borderRadius: radius.sm,
    paddingHorizontal: 10,
    fontSize: 13.5,
    color: colors.text,
    backgroundColor: colors.white,
  },
  editActions: {flexDirection: 'row', marginTop: 7},
  editSaveBtn: {
    flex: 1,
    height: 36,
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 6,
  },
  editBtnDisabled: {opacity: 0.6},
  editSaveText: {fontSize: 12.5, fontWeight: '800', color: colors.white},
  editCancelBtn: {
    height: 36,
    paddingHorizontal: 14,
    borderRadius: radius.sm,
    borderWidth: 1.2,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  editCancelText: {fontSize: 12.5, fontWeight: '700', color: colors.textSoft},
  editErrorText: {fontSize: 11.5, fontWeight: '600', color: colors.danger, marginTop: 6},
  betNumberBox: {
    minWidth: 54,
    height: 38,
    borderRadius: 9,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 8,
    marginRight: 10,
  },
  betNumber: {fontSize: 16, fontWeight: '800', color: colors.primary, letterSpacing: 0.4},
  betGame: {fontSize: 14, fontWeight: '700', color: colors.text},
  betMeta: {fontSize: 11.5, color: colors.muted, marginTop: 2},
  betAmount: {fontSize: 14, fontWeight: '800', color: colors.text, marginLeft: 8},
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
