// language: JavaScript, file: src/screens/BetScreen.js, target: React Native (Android / iOS)
// Betting slip screen matching the reference "BetNationalV2" layout.
// Slip items are submitted as one JSON array to POST /api/teller/betv2, the
// live bulk insert. Closed draws can be loaded from GET /api/admin/draw,
// reopened with PUT /api/admin/closeBet/{id}, backdated and restored.
import React, {useCallback, useEffect, useMemo, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  Image,
  Keyboard,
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
import {drawLabel, formatDrawTime, formatPeso, gameLabel, modeLabel, todayManila} from '../api/format';
import {buildReceiptModel} from '../printer/receipt';

const RECEIPT_LOGOS = {
  glowing: require('../assets/GLOWING.png'),
  pcso: require('../assets/PCSO.png'),
  stl: require('../assets/STL.png'),
};
import {fetchAllDraws, fetchDraws, lookupTeller, setDrawStatus, submitBets} from '../api/client';
import {withDeviceId} from '../api/device';
import {
  buildBetRow,
  drawBackdatedSql,
  drawCutoffSql,
  generateTransactionId,
  normalizeBetTime,
  nowSqlManila,
} from '../api/bets';

function SaveGlyph({color}) {
  return (
    <View style={[styles.saveGlyph, {borderColor: color}]}>
      <View style={[styles.saveGlyphSlots, {backgroundColor: color}]} />
      <View style={[styles.saveGlyphBottom, {borderColor: color}]} />
    </View>
  );
}

function drawResult(draw, isLocal) {
  if (!draw) {
    return null;
  }
  if (isLocal) {
    return draw.l3_result || draw.l2_result || null;
  }
  return draw.s3_result || draw.s2_result || draw.s4_result || null;
}

function DrawPickerModal({
  visible,
  onClose,
  draws,
  loading,
  error,
  selected,
  onSelect,
  onRefresh,
  pastMode,
  onTogglePast,
  insets,
}) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.modalRoot}>
        <Pressable style={styles.modalOverlay} onPress={onClose} />
        <View style={[styles.sheet, {paddingBottom: insets.bottom + 16}]}>
          <View style={styles.sheetHandle} />
          <View style={styles.sheetHeaderRow}>
            <Text style={styles.sheetTitle}>{pastMode ? 'Past draws' : 'Select draw'}</Text>
            <View style={styles.sheetHeaderActions}>
              <Pressable onPress={onTogglePast} hitSlop={8} disabled={loading} style={styles.pastToggle}>
                <Text style={styles.pastToggleText}>{pastMode ? 'Open draws' : 'Past draws'}</Text>
              </Pressable>
              <Pressable onPress={onRefresh} hitSlop={8} disabled={loading}>
                <Text style={styles.refreshText}>{loading ? 'Refreshing…' : 'Refresh'}</Text>
              </Pressable>
            </View>
          </View>
          {pastMode ? (
            <Text style={styles.pastHint}>
              Today's closed draws with published results only. A draw is reopened for the submission and set back to
              closed right after.
            </Text>
          ) : null}
          {error ? <Text style={styles.sheetError}>{error}</Text> : null}
          <ScrollView style={styles.sheetScroll}>
            {[0, 1].map(localFlag => (
              <View key={localFlag}>
                <Text style={styles.groupTitle}>{localFlag === 0 ? 'NATIONAL DRAWS' : 'LOCAL DRAWS'}</Text>
                {(draws[localFlag] || []).length === 0 ? (
                  <Text style={styles.emptyGroup}>
                    {loading
                      ? 'Loading…'
                      : pastMode
                      ? 'No closed draws with results today.'
                      : 'No draw returned by the server.'}
                  </Text>
                ) : (
                  (draws[localFlag] || []).map(draw => {
                    const active =
                      selected && Number(selected.isLocal) === localFlag && String(selected.id) === String(draw.id);
                    const isOpen = Number(draw.status ?? 1) === 1;
                    const result = drawResult(draw, localFlag);
                    return (
                      <Pressable
                        key={`${localFlag}_${draw.id}`}
                        style={[styles.drawOption, active && styles.drawOptionActive]}
                        onPress={() => onSelect({isLocal: localFlag, id: draw.id})}>
                        <View style={styles.flex}>
                          <Text style={styles.drawOptionTitle}>{drawLabel(draw)}</Text>
                          <Text style={styles.drawOptionSub}>
                            {modeLabel(localFlag)} draw · ID {draw.id} · {isOpen ? 'OPEN' : 'CLOSED'}
                            {result ? ` · result ${result}` : ''}
                          </Text>
                        </View>
                        {active ? <Text style={styles.drawOptionCheck}>✓</Text> : null}
                      </Pressable>
                    );
                  })
                )}
              </View>
            ))}
          </ScrollView>
          <Pressable style={styles.sheetClose} onPress={onClose}>
            <Text style={styles.sheetCloseText}>Close</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function ReceiptModal({
  receipt,
  visible,
  onClose,
  onPrint,
  printing,
  printerConnected,
  onOpenPrinter,
  insets,
  account,
}) {
  if (!receipt) {
    return null;
  }
  const model = buildReceiptModel({
    account,
    draw: receipt.draw,
    items: receipt.items,
    subtotal: receipt.subtotal,
    reference: receipt.reference,
  });
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={[styles.modalRoot, styles.receiptRoot]}>
        <Pressable style={styles.modalOverlay} onPress={onClose} />
        <View style={[styles.receiptCard, {marginBottom: insets.bottom}]}>
          <View style={styles.receiptBanner}>
            <View style={styles.receiptCheckSmall}>
              <Text style={styles.receiptCheckTextSmall}>✓</Text>
            </View>
            <Text style={styles.receiptTitle}>Bet submitted</Text>
          </View>

          {/* Paper preview mirroring the printed ESC/POS receipt layout */}
          <ScrollView style={styles.receiptPaperScroll} contentContainerStyle={styles.receiptPaper}>
            <View style={styles.receiptLogosRow}>
              <Image source={RECEIPT_LOGOS.pcso} style={styles.receiptLogoPcso} resizeMode="contain" />
              <Image source={RECEIPT_LOGOS.glowing} style={styles.receiptLogoGlowing} resizeMode="contain" />
              <Image source={RECEIPT_LOGOS.stl} style={styles.receiptLogoStl} resizeMode="contain" />
            </View>
            {model.headerLines.map((line, index) => (
              <Text key={line} style={index === 0 ? styles.receiptPaperBrand : styles.receiptPaperSub}>
                {line}
              </Text>
            ))}
            <Text style={styles.receiptOutlet}>{model.outlet}</Text>
            <View style={styles.receiptMetaBlock}>
              {model.agentLines.map((line, index) => (
                <Text key={`${line}_${index}`} style={styles.receiptMeta}>
                  {line}
                </Text>
              ))}
              <Text style={styles.receiptMeta}>DATE/TIME : {model.dateTime}</Text>
              <Text style={styles.receiptMeta}>DRAW : {model.drawText}</Text>
              <Text style={styles.receiptMeta}>
                CODE : <Text style={styles.receiptCodeStrike}>{model.code}</Text>
              </Text>
            </View>
            <View style={styles.receiptRule} />
            <View style={styles.receiptTableRow}>
              <Text style={[styles.receiptTableHead, styles.receiptColNumber]}>Number</Text>
              <Text style={[styles.receiptTableHead, styles.receiptColAmount]}>Amount</Text>
              <Text style={[styles.receiptTableHead, styles.receiptColWin]}>Win</Text>
            </View>
            {model.items.map((item, index) => (
              <View key={`${item.numberLabel}_${index}`} style={styles.receiptTableRow}>
                <Text style={[styles.receiptTableCell, styles.receiptColNumber]}>{item.numberLabel}</Text>
                <Text style={[styles.receiptTableCell, styles.receiptColAmount]}>{item.amountText}</Text>
                <Text style={[styles.receiptTableCell, styles.receiptColWin]}>{item.winText}</Text>
              </View>
            ))}
            <View style={styles.receiptRule} />
            <Text style={styles.receiptPaperTotal}>{model.totalLine}</Text>
            {model.footerLines.map((line, index) => (
              <Text
                key={line}
                style={[
                  styles.receiptFooterLine,
                  index === 3 && styles.receiptFooterStrong,
                  index === 4 && styles.receiptFooterLast,
                ]}>
                {line}
              </Text>
            ))}
            <Text style={styles.receiptVersion}>{model.version}</Text>
          </ScrollView>

          {printerConnected ? (
            <Pressable
              style={({pressed}) => [styles.receiptPrintBtn, pressed && styles.pressed, printing && styles.disabled]}
              onPress={onPrint}
              disabled={printing}>
              {printing ? <ActivityIndicator size="small" color={colors.white} style={styles.btnSpinner} /> : null}
              <Text style={styles.receiptPrintText}>
                {printing ? 'Printing…' : receipt.printed ? 'Print receipt again' : 'Print receipt'}
              </Text>
            </Pressable>
          ) : (
            <Pressable style={styles.receiptConnectBtn} onPress={onOpenPrinter}>
              <Text style={styles.receiptConnectText}>Connect a Bluetooth printer</Text>
            </Pressable>
          )}
          <Pressable style={styles.receiptDone} onPress={onClose} hitSlop={6}>
            <Text style={styles.receiptDoneText}>Done</Text>
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

export default function BetScreen({
  account,
  slip,
  setSlip,
  drawChoice,
  setDrawChoice,
  printer,
  onAccountPatch,
  onOpenDrawer,
  onOpenPrinter,
}) {
  const insets = useSafeAreaInsets();
  const [draws, setDraws] = useState({0: [], 1: []});
  const [drawsLoading, setDrawsLoading] = useState(true);
  const [drawsError, setDrawsError] = useState(null);
  const [pastMode, setPastMode] = useState(false);
  const [number, setNumber] = useState('');
  const [amount, setAmount] = useState('');
  const [rambolito, setRambolito] = useState(false);
  const [lowWin, setLowWin] = useState(false);
  const [markWin, setMarkWin] = useState(false);
  const [winOverride, setWinOverride] = useState('');
  const [betTimeOverride, setBetTimeOverride] = useState('');
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [errorMsg, setErrorMsg] = useState(null);
  const [submitting, setSubmitting] = useState(false);
  const [receipt, setReceipt] = useState(null);
  const [resolvedTellerId, setResolvedTellerId] = useState(null);

  const token = account?.token;
  const identity = account?.identity;
  const identityKey = identity?.deviceId;
  const username = account?.username;

  // Resolve the real tellers.id (and bound deviceId) against GET /api/admin/teller.
  // Token-prefix IDs from older sessions are not teller IDs, so this also
  // corrects saved accounts in place via onAccountPatch.
  useEffect(() => {
    let alive = true;
    if (!token || !username) {
      setResolvedTellerId(null);
      return undefined;
    }
    setResolvedTellerId(null);
    (async () => {
      try {
        const lookup = await lookupTeller({token, identity, username});
        if (!alive || !lookup.ok || !lookup.teller) {
          return;
        }
        const teller = lookup.teller;
        const id = String(teller.id);
        setResolvedTellerId(Number(teller.id));
        const patch = {};
        if (String(account.tellerId ?? '') !== id) {
          patch.tellerId = id;
        }
        const bound = String(teller.deviceId || '');
        if (bound && String(teller.deviceId) !== String(account.boundDeviceId || '')) {
          patch.boundDeviceId = bound;
        }
        if (bound && identity && identity.deviceId !== bound) {
          patch.identity = withDeviceId(identity, bound);
        }
        // Receipt header fields (AGENT / outlet) come from the teller record.
        Object.entries({
          fullName: teller.fullName || teller.fullname || null,
          outlet: teller.outlet || null,
          location: teller.location || null,
          address: teller.address || null,
        }).forEach(([key, value]) => {
          if (value && String(account[key] ?? '') !== String(value)) {
            patch[key] = value;
          }
        });
        if (Object.keys(patch).length && typeof onAccountPatch === 'function') {
          onAccountPatch(patch);
        }
      } catch {
        // Best effort: submission can still resolve the teller again.
      }
    })();
    return () => {
      alive = false;
    };
    // identity/account captured via key + fields; avoid loops from patch updates.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, username, identityKey]);

  const loadDraws = useCallback(async () => {
    if (!token) {
      return;
    }
    setDrawsLoading(true);
    setDrawsError(null);
    try {
      let next;
      if (pastMode) {
        // Past draws = today's closed draws (published results) only.
        const today = todayManila();
        const all = await fetchAllDraws({token, identity, from: today, to: today});
        next = {0: [], 1: []};
        if (!all.ok) {
          setDrawsError(all.message || 'Could not load past draws.');
        } else {
          all.draws.forEach(draw => {
            if (Number(draw.status ?? 2) !== 2) {
              return;
            }
            const flag = Number(draw.isLocal) === 1 ? 1 : 0;
            next[flag].push({...draw, isLocal: flag, status: 2});
          });
          [0, 1].forEach(flag => {
            next[flag].sort((a, b) => Number(b.id) - Number(a.id));
          });
        }
      } else {
        const [national, local] = await Promise.all([
          fetchDraws({token, identity, isLocal: 0}),
          fetchDraws({token, identity, isLocal: 1}),
        ]);
        next = {
          0: national.ok
            ? national.draws.map(draw => ({...draw, isLocal: 0, status: draw.status ?? 1}))
            : [],
          1: local.ok ? local.draws.map(draw => ({...draw, isLocal: 1, status: draw.status ?? 1})) : [],
        };
        if (!national.ok && !local.ok) {
          setDrawsError(national.message || local.message || 'Could not load draws.');
        }
      }
      setDraws(next);
      setDrawChoice(previous => {
        if (previous) {
          const stillThere = (next[previous.isLocal] || []).some(draw => String(draw.id) === String(previous.id));
          if (stillThere) {
            return previous;
          }
        }
        if (next[0].length) {
          return {isLocal: 0, id: next[0][0].id};
        }
        if (next[1].length) {
          return {isLocal: 1, id: next[1][0].id};
        }
        return previous;
      });
    } catch (loadError) {
      setDrawsError(loadError?.message || 'Could not load draws.');
    } finally {
      setDrawsLoading(false);
    }
    // identity is captured with the token; identityKey keeps the callback stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, identityKey, pastMode, setDrawChoice]);

  useEffect(() => {
    loadDraws();
  }, [loadDraws]);

  // Reset transient screen state whenever the active teller account changes.
  useEffect(() => {
    setNumber('');
    setAmount('');
    setRambolito(false);
    setLowWin(false);
    setMarkWin(false);
    setWinOverride('');
    setBetTimeOverride('');
    setAdvancedOpen(false);
    setPastMode(false);
    setPickerOpen(false);
    setErrorMsg(null);
    setSubmitting(false);
    setReceipt(null);
  }, [account?.id]);

  const selectedDraw = useMemo(() => {
    if (!drawChoice) {
      return null;
    }
    return (draws[drawChoice.isLocal] || []).find(draw => String(draw.id) === String(drawChoice.id)) || null;
  }, [drawChoice, draws]);

  // A slip belongs to exactly one draw; drop items if the draw rolled over.
  useEffect(() => {
    if (selectedDraw && slip.length && slip.some(item => String(item.drawId) !== String(selectedDraw.id))) {
      setSlip([]);
    }
  }, [selectedDraw, slip, setSlip]);

  const subtotal = useMemo(() => slip.reduce((sum, item) => sum + Number(item.amount || 0), 0), [slip]);

  const chooseDraw = choice => {
    const same =
      drawChoice && drawChoice.isLocal === choice.isLocal && String(drawChoice.id) === String(choice.id);
    if (same) {
      setPickerOpen(false);
      return;
    }
    if (slip.length > 0) {
      Alert.alert('Change draw?', 'Changing the draw clears the items in your current slip.', [
        {text: 'Cancel', style: 'cancel'},
        {
          text: 'Change draw',
          style: 'destructive',
          onPress: () => {
            setSlip([]);
            setDrawChoice(choice);
            setBetTimeOverride('');
            setPickerOpen(false);
            setErrorMsg(null);
          },
        },
      ]);
    } else {
      setDrawChoice(choice);
      setBetTimeOverride('');
      setPickerOpen(false);
      setErrorMsg(null);
    }
  };

  const handleAdd = () => {
    setErrorMsg(null);
    if (!selectedDraw) {
      setErrorMsg(drawsError || 'No draw selected. Tap the green bar to choose a draw.');
      return;
    }
    const digits = number.replace(/\s+/g, '');
    if (!/^\d{2,4}$/.test(digits)) {
      setErrorMsg('Enter a 2 to 4 digit number, e.g. 123.');
      return;
    }
    const value = Number(String(amount).replace(/,/g, '').trim());
    if (!Number.isFinite(value) || value <= 0) {
      setErrorMsg('Enter an amount greater than 0.00.');
      return;
    }
    if (value > 500000) {
      setErrorMsg('Amount is too large for a single bet.');
      return;
    }
    setSlip(previous => [
      ...previous,
      {
        uid: `it_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
        number: digits,
        amount: Math.round(value * 100) / 100,
        rambolito,
        game: gameLabel({rambolito, isLocal: selectedDraw.isLocal}),
        drawId: selectedDraw.id,
        drawLabel: drawLabel(selectedDraw),
      },
    ]);
    setNumber('');
    setAmount('');
    setRambolito(false);
    Keyboard.dismiss();
  };

  const handleRemove = uid => {
    setErrorMsg(null);
    setSlip(previous => previous.filter(item => item.uid !== uid));
  };

  const handleClear = () => {
    if (!slip.length) {
      return;
    }
    setSlip([]);
    setErrorMsg(null);
  };

  const resolveTellerId = async () => {
    if (resolvedTellerId) {
      return resolvedTellerId;
    }
    try {
      const lookup = await lookupTeller({token, identity, username, tellerId: account.tellerId});
      if (lookup.ok && lookup.teller) {
        const id = Number(lookup.teller.id);
        setResolvedTellerId(id);
        const patch = {};
        if (String(account.tellerId ?? '') !== String(id)) {
          patch.tellerId = String(id);
        }
        const bound = String(lookup.teller.deviceId || '');
        if (bound && String(lookup.teller.deviceId) !== String(account.boundDeviceId || '')) {
          patch.boundDeviceId = bound;
        }
        if (bound && identity && identity.deviceId !== bound) {
          patch.identity = withDeviceId(identity, bound);
        }
        Object.entries({
          fullName: lookup.teller.fullName || lookup.teller.fullname || null,
          outlet: lookup.teller.outlet || null,
          location: lookup.teller.location || null,
          address: lookup.teller.address || null,
        }).forEach(([key, value]) => {
          if (value && String(account[key] ?? '') !== String(value)) {
            patch[key] = value;
          }
        });
        if (Object.keys(patch).length && typeof onAccountPatch === 'function') {
          onAccountPatch(patch);
        }
        return id;
      }
    } catch {
      // Fall through to the saved tellerId.
    }
    const fallback = Number(account.tellerId);
    return Number.isFinite(fallback) && fallback > 0 ? fallback : null;
  };

  const handleSubmit = async () => {
    if (submitting || !slip.length) {
      return;
    }
    if (!selectedDraw) {
      setErrorMsg(drawsError || 'No draw selected. Tap the green bar to choose a draw.');
      return;
    }
    const manualTime = normalizeBetTime(betTimeOverride);
    if (betTimeOverride.trim() !== '' && !manualTime) {
      setErrorMsg('Invalid bet time. Use YYYY-MM-DD HH:mm:ss, e.g. 2026-12-31 16:40:00.');
      return;
    }
    setSubmitting(true);
    setErrorMsg(null);

    const drawId = selectedDraw.id;
    const drawStatus = Number(selectedDraw.status ?? 1);
    const closedDraw = drawStatus !== 1;
    let reopenDone = false;
    let restoreWarning = null;
    let result = null;
    let transactionId = null;
    let reopenError = null;

    try {
      const tellerId = await resolveTellerId();
      if (!tellerId) {
        setErrorMsg('Could not resolve your teller ID. Check the connection and try again.');
        setSubmitting(false);
        return;
      }

      const override =
        winOverride.trim() !== '' && Number.isFinite(Number(winOverride)) ? Number(winOverride) : undefined;
      const createdAt = manualTime || (closedDraw ? drawBackdatedSql(selectedDraw) : nowSqlManila());
      // A server-side scheduler re-closes a reopened past draw within ~1 s, so
      // the reopen + insert pair is retried immediately when betv2 misses it.
      const attempts = closedDraw ? 4 : 1;

      try {
        for (let attempt = 1; attempt <= attempts; attempt += 1) {
          if (closedDraw) {
            const reopen = await setDrawStatus({token, identity, drawId, status: 1});
            if (!reopen.ok) {
              reopenError = reopen.message || `Could not reopen draw #${drawId}.`;
              break;
            }
            reopenDone = true;
          }
          transactionId = generateTransactionId();
          const rows = slip.map(item =>
            buildBetRow({
              transactionId,
              tellerId,
              draw: selectedDraw,
              item,
              createdAt,
              winAmount: override,
              lowWin: lowWin ? 1 : 0,
              autoWin: markWin,
              isWin: markWin,
            }),
          );
          result = await submitBets({token, identity, bets: rows});
          if (result.ok && (result.savedBets || []).length) {
            break;
          }
          if (!closedDraw || attempt === attempts) {
            break;
          }
          if (result.status !== 404 && !/cannot bet/i.test(result.message || '')) {
            break;
          }
          await new Promise(resolve => setTimeout(resolve, 70));
        }
      } finally {
        if (reopenDone) {
          try {
            const restore = await setDrawStatus({token, identity, drawId, status: drawStatus});
            if (!restore.ok) {
              restoreWarning = `Draw #${drawId} could not be set back to closed: ${restore.message}`;
            }
          } catch (restoreError) {
            restoreWarning = `Draw #${drawId} could not be set back to closed: ${restoreError?.message || 'network error'}`;
          }
        }
      }

      if (reopenError) {
        setErrorMsg(reopenError);
        return;
      }

      if (!result || !result.ok) {
        setErrorMsg(result?.message || 'Bet was rejected by the server.');
        return;
      }

      const saved = result.savedBets || [];
      const failed = result.errorBets || [];
      if (!saved.length) {
        setErrorMsg(failed.length ? `${failed.length} bet(s) were rejected by the server.` : 'No bets were saved by the server.');
        return;
      }

      const savedRows = result.savedBets || [];
      const accepted = slip.map(item => {
        const match = savedRows.find(
          row => String(row?.betNo ?? '') === String(item.number) && Number(row?.betAmount) === Number(item.amount),
        );
        return {
          ...item,
          reference: transactionId,
          serverMessage: result.message,
          ...(match
            ? {betCode: match.betCode || item.betCode, winAmount: match.winAmount, lowWin: match.isLowWin}
            : {}),
        };
      });
      const failedIds = new Set();
      if (failed.length) {
        failed.forEach(row => {
          const match = slip.find(
            item =>
              !failedIds.has(item.uid) &&
              String(item.number) === String(row?.betNo ?? '') &&
              Number(item.amount) === Number(row?.betAmount),
          );
          if (match) {
            failedIds.add(match.uid);
          }
        });
      }
      const succeeded = accepted.filter(item => !failedIds.has(item.uid));
      const failedItems = slip.filter(item => failedIds.has(item.uid));

      if (succeeded.length) {
        const okIds = new Set(succeeded.map(item => item.uid));
        setSlip(previous => previous.filter(item => !okIds.has(item.uid)));
        const total = succeeded.reduce((sum, item) => sum + Number(item.amount), 0);
        const nextReceipt = {
          draw: selectedDraw,
          items: succeeded,
          subtotal: total,
          reference: transactionId,
          message: result.message || 'Bet placed successfully.',
          printed: false,
        };
        setReceipt(nextReceipt);
        if (printer.connected) {
          const printed = await printer.printReceipt({
            account,
            draw: selectedDraw,
            items: succeeded,
            subtotal: total,
            reference: transactionId,
          });
          setReceipt(previous => (previous ? {...previous, printed} : previous));
        }
      }

      if (failedItems.length) {
        setErrorMsg(`${failedItems.length} bet(s) were rejected and kept in the slip.`);
      } else if (restoreWarning) {
        setErrorMsg(restoreWarning);
      }
    } catch (submitError) {
      if (reopenDone) {
        try {
          await setDrawStatus({token, identity, drawId, status: drawStatus});
        } catch {
          // keep the original error
        }
      }
      setErrorMsg(submitError?.message || 'Network error while submitting.');
    } finally {
      setSubmitting(false);
    }
  };

  const handlePrintReceipt = async () => {
    if (!receipt) {
      return;
    }
    const printed = await printer.printReceipt({
      account,
      draw: receipt.draw,
      items: receipt.items,
      subtotal: receipt.subtotal,
      reference: receipt.reference,
    });
    setReceipt(previous => (previous ? {...previous, printed} : previous));
  };

  const openPicker = () => {
    setPickerOpen(true);
    if (drawsError) {
      loadDraws();
    }
  };

  const togglePastMode = () => {
    setPastMode(value => !value);
    setDrawsError(null);
  };

  const drawText = selectedDraw
    ? `${drawLabel(selectedDraw)}${Number(selectedDraw.status ?? 1) === 1 ? '' : ' · CLOSED'}`
    : drawsLoading
    ? 'Loading draw…'
    : drawsError
    ? 'Draw unavailable'
    : 'Select draw';

  const submitDisabled = submitting || slip.length === 0;
  const submitColor = submitDisabled ? '#A9B0B8' : colors.primary;
  const selectedIsClosed = selectedDraw && Number(selectedDraw.status ?? 1) !== 1;
  const selectedResult = selectedIsClosed
    ? drawResult(selectedDraw, Number(selectedDraw.isLocal) === 1)
    : null;
  const manualTimePreview = normalizeBetTime(betTimeOverride);
  const manualTimeInvalid = betTimeOverride.trim() !== '' && !manualTimePreview;
  const backdatedPreview = selectedIsClosed
    ? manualTimePreview || drawBackdatedSql(selectedDraw)
    : manualTimePreview;
  const cutoffPreview = selectedIsClosed ? drawCutoffSql(selectedDraw) : null;

  const usePublishedResult = () => {
    if (selectedResult) {
      setNumber(String(selectedResult).replace(/\D/g, '').slice(0, 4));
      setMarkWin(true);
      setErrorMsg(null);
    }
  };

  return (
    <View style={styles.screen}>
      {/* Header */}
      <View style={[styles.header, {paddingTop: insets.top}]}>
        <View style={styles.headerRow}>
          <Pressable onPress={onOpenDrawer} hitSlop={12} style={styles.burger} accessibilityLabel="Open menu">
            <View style={styles.burgerLine} />
            <View style={styles.burgerLine} />
            <View style={styles.burgerLine} />
          </Pressable>
          <Text style={styles.headerTitle} numberOfLines={1}>
            BetNationalV2
          </Text>
          <Pressable style={styles.printerChip} onPress={onOpenPrinter} accessibilityLabel="Bluetooth printer">
            <View style={[styles.printerDot, printer.connected && styles.printerDotOn]} />
            <Text style={styles.printerChipText} numberOfLines={1}>
              {printer.connected ? printer.device?.name || 'Printer' : printer.printing ? 'Printing…' : 'Printer'}
            </Text>
          </Pressable>
        </View>
      </View>

      <ScrollView
        style={styles.flex}
        contentContainerStyle={[styles.scrollContent, {paddingBottom: insets.bottom + 36}]}
        keyboardShouldPersistTaps="handled">
        {/* Green draw bar */}
        <Pressable style={({pressed}) => [styles.drawBar, pressed && styles.drawBarPressed]} onPress={openPicker}>
          <Text style={styles.drawBarText} numberOfLines={1}>
            {drawText}
          </Text>
          <Text style={styles.drawBarArrow}>↓</Text>
        </Pressable>

        {/* Bet builder card */}
        <View style={styles.card}>
          {selectedResult ? (
            <Pressable style={styles.resultBanner} onPress={usePublishedResult} hitSlop={4}>
              <Text style={styles.resultBannerText}>
                Published result: {selectedResult} · tap to fill number & mark win
              </Text>
            </Pressable>
          ) : null}
          {backdatedPreview ? (
            <View style={styles.backdateBox}>
              <Text style={styles.backdateText}>
                Bet time will be overridden to {backdatedPreview}
                {manualTimePreview ? ' (manual)' : ''}
                {cutoffPreview
                  ? ` · cutoff ${cutoffPreview} (15 min before the ${formatDrawTime(selectedDraw.drawTime)} draw)`
                  : ''}
              </Text>
            </View>
          ) : null}
          <View style={styles.inputsRow}>
            <View style={[styles.inputCol, styles.inputColLeft]}>
              <Text style={styles.inputLabel}>Number</Text>
              <TextInput
                style={styles.inputBox}
                value={number}
                onChangeText={text => setNumber(text.replace(/[^0-9]/g, '').slice(0, 4))}
                placeholder="123"
                placeholderTextColor="#8A8F98"
                keyboardType="number-pad"
                maxLength={4}
                editable={!submitting}
                returnKeyType="done"
              />
            </View>
            <View style={styles.inputCol}>
              <Text style={styles.inputLabel}>Amount</Text>
              <TextInput
                style={styles.inputBox}
                value={amount}
                onChangeText={text => {
                  const cleaned = text.replace(/[^0-9.]/g, '');
                  const parts = cleaned.split('.');
                  setAmount(parts.length > 1 ? `${parts[0]}.${parts.slice(1).join('').slice(0, 2)}` : cleaned);
                }}
                placeholder="0.00"
                placeholderTextColor="#8A8F98"
                keyboardType="decimal-pad"
                maxLength={9}
                editable={!submitting}
                returnKeyType="done"
              />
            </View>
          </View>

          <View style={styles.chipsRow}>
            <Pressable
              style={styles.rambolitoChip}
              onPress={() => setRambolito(value => !value)}
              hitSlop={6}
              accessibilityRole="checkbox"
              accessibilityState={{checked: rambolito}}>
              <View style={[styles.checkbox, rambolito && styles.checkboxOn]}>
                {rambolito ? <Text style={styles.checkmark}>✓</Text> : null}
              </View>
              <Text style={styles.rambolitoText}>Rambolito</Text>
            </Pressable>
            <Pressable
              style={styles.rambolitoChip}
              onPress={() => setLowWin(value => !value)}
              hitSlop={6}
              accessibilityRole="checkbox"
              accessibilityState={{checked: lowWin}}>
              <View style={[styles.checkbox, lowWin && styles.checkboxOn]}>
                {lowWin ? <Text style={styles.checkmark}>✓</Text> : null}
              </View>
              <Text style={styles.rambolitoText}>Low win</Text>
            </Pressable>
            <Pressable
              style={styles.rambolitoChip}
              onPress={() => setMarkWin(value => !value)}
              hitSlop={6}
              accessibilityRole="checkbox"
              accessibilityState={{checked: markWin}}>
              <View style={[styles.checkbox, markWin && styles.checkboxOn]}>
                {markWin ? <Text style={styles.checkmark}>✓</Text> : null}
              </View>
              <Text style={styles.rambolitoText}>Mark win</Text>
            </Pressable>
          </View>

          <Pressable style={styles.advToggle} onPress={() => setAdvancedOpen(value => !value)} hitSlop={6}>
            <Text style={styles.advToggleText}>
              {advancedOpen ? 'Hide win amount / bet time override' : 'Win amount / bet time override'}
            </Text>
          </Pressable>
          {advancedOpen ? (
            <View>
              <TextInput
                style={styles.advInput}
                value={winOverride}
                onChangeText={text => setWinOverride(text.replace(/[^0-9.]/g, ''))}
                placeholder="Manual winAmount (blank = 0 / auto when Mark win is on)"
                placeholderTextColor="#8A8F98"
                keyboardType="decimal-pad"
                editable={!submitting}
              />
              <TextInput
                style={[styles.advInput, manualTimeInvalid && styles.advInputError]}
                value={betTimeOverride}
                onChangeText={text => setBetTimeOverride(text)}
                placeholder="Manual bet time YYYY-MM-DD HH:mm:ss (blank = auto)"
                placeholderTextColor="#8A8F98"
                autoCapitalize="none"
                autoCorrect={false}
                editable={!submitting}
              />
              {manualTimeInvalid ? (
                <Text style={styles.advErrorText}>
                  Invalid bet time. Use YYYY-MM-DD HH:mm:ss, e.g. 2026-12-31 16:40:00.
                </Text>
              ) : null}
            </View>
          ) : null}

          <View style={styles.actionsRow}>
            <Pressable
              style={({pressed}) => [styles.addButton, pressed && styles.pressed, submitting && styles.disabled]}
              onPress={handleAdd}
              disabled={submitting}>
              <View style={styles.plusBox}>
                <Text style={styles.plusGlyph}>+</Text>
              </View>
              <Text style={styles.addButtonText}>Add</Text>
            </Pressable>

            <Pressable
              style={({pressed}) => [styles.submitButton, pressed && !submitDisabled && styles.pressed, submitDisabled && styles.submitDisabled]}
              onPress={handleSubmit}
              disabled={submitDisabled}>
              {submitting ? (
                <ActivityIndicator size="small" color={colors.primary} style={styles.btnSpinner} />
              ) : (
                <SaveGlyph color={submitColor} />
              )}
              <Text style={[styles.submitButtonText, {color: submitColor}]}>
                {submitting ? 'Submitting…' : 'Submit'}
              </Text>
            </Pressable>
          </View>
        </View>

        {/* Slip card */}
        <View style={styles.slipCard}>
          <View style={styles.slipTopRow}>
            <View style={styles.slipTopLeft}>
              <Text style={styles.slipCount}>{slip.length} items in slip</Text>
              <Pressable
                style={({pressed}) => [styles.clearButton, pressed && styles.pressed, slip.length === 0 && styles.clearDisabled]}
                onPress={handleClear}
                disabled={slip.length === 0 || submitting}>
                <Text style={styles.clearButtonText}>Clear</Text>
              </Pressable>
            </View>
            <View style={styles.slipTopRight}>
              <Text style={styles.subtotalLabel}>Subtotal</Text>
              <Text style={styles.subtotalValue}>{formatPeso(subtotal)}</Text>
            </View>
          </View>

          {errorMsg ? (
            <View style={styles.slipErrorBox}>
              <Text style={styles.slipErrorText}>{errorMsg}</Text>
            </View>
          ) : null}

          <View style={styles.tableHeader}>
            <Text style={[styles.tableHeaderCell, {flex: 0.45}]}>#</Text>
            <Text style={[styles.tableHeaderCell, {flex: 1.15}]}>Game</Text>
            <Text style={[styles.tableHeaderCell, {flex: 0.9}]}>Number</Text>
            <Text style={[styles.tableHeaderCell, {flex: 0.95}]}>Amount</Text>
            <Text style={[styles.tableHeaderCell, {flex: 0.8}]}>Action</Text>
          </View>

          {slip.length === 0 ? (
            <View style={styles.emptyState}>
              <Text style={styles.emptyTitle}>No bets yet</Text>
              <Text style={styles.emptySub}>Add a number and amount to build your slip.</Text>
            </View>
          ) : (
            <View>
              {slip.map((item, index) => (
                <View key={item.uid} style={styles.tableRow}>
                  <Text style={[styles.tableCell, {flex: 0.45}]}>{index + 1}</Text>
                  <Text style={[styles.tableCell, {flex: 1.15}]} numberOfLines={1}>
                    {item.game}
                  </Text>
                  <Text style={[styles.tableCell, styles.tableCellStrong, {flex: 0.9}]} numberOfLines={1}>
                    {item.number}
                  </Text>
                  <Text style={[styles.tableCell, {flex: 0.95}]} numberOfLines={1}>
                    {formatPeso(item.amount)}
                  </Text>
                  <Pressable style={{flex: 0.8}} onPress={() => handleRemove(item.uid)} hitSlop={8} disabled={submitting}>
                    <Text style={styles.removeText}>Remove</Text>
                  </Pressable>
                </View>
              ))}
            </View>
          )}
        </View>
      </ScrollView>

      <DrawPickerModal
        visible={pickerOpen}
        onClose={() => setPickerOpen(false)}
        draws={draws}
        loading={drawsLoading}
        error={drawsError}
        selected={drawChoice}
        onSelect={chooseDraw}
        onRefresh={loadDraws}
        pastMode={pastMode}
        onTogglePast={togglePastMode}
        insets={insets}
      />

      <ReceiptModal
        receipt={receipt}
        visible={Boolean(receipt)}
        onClose={() => setReceipt(null)}
        onPrint={handlePrintReceipt}
        printing={printer.printing}
        printerConnected={printer.connected}
        onOpenPrinter={onOpenPrinter}
        insets={insets}
        account={account}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  screen: {flex: 1, backgroundColor: colors.bg},
  pressed: {opacity: 0.86},
  disabled: {opacity: 0.6},

  // Header
  header: {backgroundColor: colors.white},
  headerRow: {
    height: 58,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 16,
  },
  burger: {width: 30, justifyContent: 'center'},
  burgerLine: {height: 2.6, backgroundColor: '#151515', borderRadius: 2, marginVertical: 2.7},
  headerTitle: {fontSize: 22, fontWeight: '700', color: colors.text, marginLeft: 16, letterSpacing: 0.1, flexShrink: 1},
  printerChip: {
    marginLeft: 'auto',
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#F2F4F0',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: 10,
    height: 30,
    maxWidth: 118,
  },
  printerDot: {width: 8, height: 8, borderRadius: 4, backgroundColor: '#B3B8B0', marginRight: 6},
  printerDotOn: {backgroundColor: colors.teal},
  printerChipText: {fontSize: 11, fontWeight: '700', color: colors.textSoft, flexShrink: 1},

  scrollContent: {paddingHorizontal: 12, paddingTop: 10},

  // Draw bar
  drawBar: {
    height: 64,
    backgroundColor: colors.primary,
    borderRadius: 14,
    borderWidth: 3,
    borderColor: colors.white,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 22,
    shadowColor: '#0B2A1C',
    shadowOpacity: 0.2,
    shadowRadius: 10,
    shadowOffset: {width: 0, height: 5},
    elevation: 5,
  },
  drawBarPressed: {backgroundColor: colors.primaryDark},
  drawBarText: {color: colors.white, fontSize: 23, fontWeight: '700', letterSpacing: 0.3, textAlign: 'center'},
  drawBarArrow: {
    position: 'absolute',
    right: 22,
    color: colors.white,
    fontSize: 26,
    fontWeight: '700',
    lineHeight: 30,
  },

  // Bet builder card
  card: {
    backgroundColor: colors.card,
    borderRadius: radius.xl,
    padding: 14,
    marginTop: 10,
    ...shadow.card,
  },
  resultBanner: {
    backgroundColor: colors.primarySoft,
    borderRadius: radius.md,
    borderLeftWidth: 3,
    borderLeftColor: colors.primary,
    paddingVertical: 9,
    paddingHorizontal: 12,
    marginBottom: 12,
  },
  resultBannerText: {fontSize: 13, fontWeight: '700', color: colors.primary},
  backdateBox: {
    backgroundColor: '#F4F6F1',
    borderRadius: radius.sm,
    paddingVertical: 7,
    paddingHorizontal: 10,
    marginBottom: 12,
  },
  backdateText: {fontSize: 11.5, fontWeight: '600', color: colors.textSoft, lineHeight: 16},
  inputsRow: {flexDirection: 'row'},
  inputCol: {flex: 1},
  inputColLeft: {marginRight: 10},
  inputLabel: {fontSize: 15, fontWeight: '600', color: colors.text, marginBottom: 8, marginLeft: 2},
  inputBox: {
    height: 58,
    borderWidth: 1.2,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    paddingHorizontal: 14,
    fontSize: 20,
    color: colors.text,
    backgroundColor: colors.white,
  },
  chipsRow: {flexDirection: 'row', flexWrap: 'wrap', marginTop: 12},
  rambolitoChip: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.2,
    borderColor: colors.border,
    borderRadius: radius.md,
    height: 44,
    paddingHorizontal: 10,
    marginRight: 8,
    marginBottom: 8,
    backgroundColor: colors.white,
  },
  checkbox: {
    width: 22,
    height: 22,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: '#6F6F6F',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.white,
  },
  checkboxOn: {backgroundColor: colors.teal, borderColor: colors.teal},
  checkmark: {color: colors.white, fontSize: 16, fontWeight: '900', lineHeight: 19},
  rambolitoText: {marginLeft: 8, fontSize: 14, fontWeight: '600', color: colors.text},
  advToggle: {alignSelf: 'flex-start', paddingVertical: 4, marginBottom: 2},
  advToggleText: {fontSize: 12.5, fontWeight: '700', color: colors.primary},
  advInput: {
    height: 44,
    borderWidth: 1.2,
    borderColor: colors.borderStrong,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    fontSize: 15,
    color: colors.text,
    backgroundColor: colors.white,
    marginBottom: 4,
  },
  advInputError: {borderColor: '#C0392B'},
  advErrorText: {fontSize: 11.5, fontWeight: '600', color: '#C0392B', marginBottom: 6, marginLeft: 2},

  actionsRow: {flexDirection: 'row', marginTop: 4},
  addButton: {
    flex: 1,
    height: 56,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 10,
  },
  plusBox: {
    width: 22,
    height: 22,
    borderRadius: 4,
    backgroundColor: colors.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusGlyph: {color: colors.primary, fontSize: 19, fontWeight: '900', lineHeight: 21, marginTop: -1},
  addButtonText: {color: colors.white, fontSize: 18, fontWeight: '700', marginLeft: 9},
  submitButton: {
    flex: 1,
    height: 56,
    borderRadius: radius.md,
    backgroundColor: colors.white,
    borderWidth: 1.2,
    borderColor: colors.borderStrong,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  submitDisabled: {backgroundColor: '#FCFCFB'},
  btnSpinner: {marginRight: 8},
  submitButtonText: {fontSize: 18, fontWeight: '700', marginLeft: 9},
  saveGlyph: {
    width: 19,
    height: 19,
    borderWidth: 2,
    borderRadius: 3,
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  saveGlyphSlots: {width: 9, height: 4, marginTop: 1, borderRadius: 1},
  saveGlyphBottom: {
    position: 'absolute',
    bottom: -1,
    width: 11,
    height: 8,
    borderWidth: 2,
    borderBottomWidth: 0,
    borderTopLeftRadius: 2,
    borderTopRightRadius: 2,
  },

  // Slip card
  slipCard: {
    backgroundColor: colors.card,
    borderRadius: radius.xl,
    padding: 16,
    marginTop: 12,
    ...shadow.card,
  },
  slipTopRow: {flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start'},
  slipTopLeft: {flex: 1},
  slipCount: {fontSize: 15, color: colors.textSoft, fontWeight: '600'},
  clearButton: {
    marginTop: 8,
    backgroundColor: colors.clear,
    borderRadius: radius.sm,
    height: 38,
    paddingHorizontal: 22,
    alignItems: 'center',
    justifyContent: 'center',
    alignSelf: 'flex-start',
  },
  clearDisabled: {opacity: 0.55},
  clearButtonText: {color: colors.clearText, fontSize: 15, fontWeight: '700'},
  slipTopRight: {alignItems: 'flex-end', marginLeft: 8},
  subtotalLabel: {fontSize: 13, color: colors.textSoft, fontWeight: '600'},
  subtotalValue: {fontSize: 23, fontWeight: '800', color: colors.primary, marginTop: 2},

  slipErrorBox: {
    backgroundColor: colors.dangerSoft,
    borderLeftWidth: 3,
    borderLeftColor: colors.danger,
    borderRadius: radius.sm,
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginTop: 12,
  },
  slipErrorText: {color: colors.danger, fontSize: 12.5, lineHeight: 17},

  tableHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.primary,
    borderRadius: radius.md,
    height: 48,
    paddingHorizontal: 10,
    marginTop: 14,
  },
  tableHeaderCell: {color: colors.white, fontSize: 13.5, fontWeight: '700'},
  tableRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    paddingVertical: 12,
    borderBottomWidth: 1,
    borderBottomColor: '#ECEFE9',
  },
  tableCell: {fontSize: 13, color: colors.text},
  tableCellStrong: {fontWeight: '700'},
  removeText: {fontSize: 12, fontWeight: '700', color: colors.danger},

  emptyState: {alignItems: 'center', paddingTop: 26, paddingBottom: 18, paddingHorizontal: 10},
  emptyTitle: {fontSize: 17, fontWeight: '700', color: colors.text},
  emptySub: {fontSize: 14, color: colors.muted, marginTop: 8, textAlign: 'center', lineHeight: 20},

  // Modals / sheets
  modalRoot: {flex: 1, justifyContent: 'flex-end'},
  modalOverlay: {...StyleSheet.absoluteFillObject, backgroundColor: colors.overlay},
  sheet: {
    backgroundColor: colors.card,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 10,
    ...shadow.sheet,
  },
  sheetHandle: {alignSelf: 'center', width: 42, height: 4.5, borderRadius: 3, backgroundColor: '#D5D9D2', marginBottom: 12},
  sheetHeaderRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6},
  sheetTitle: {fontSize: 19, fontWeight: '800', color: colors.text},
  sheetHeaderActions: {flexDirection: 'row', alignItems: 'center'},
  pastToggle: {paddingHorizontal: 10, paddingVertical: 6, borderRadius: 8, backgroundColor: colors.primarySoft, marginRight: 10},
  pastToggleText: {fontSize: 12.5, fontWeight: '800', color: colors.primary},
  pastHint: {fontSize: 11.5, color: colors.muted, lineHeight: 16, marginBottom: 6},
  refreshText: {fontSize: 13.5, fontWeight: '700', color: colors.primary},
  sheetError: {fontSize: 12.5, color: colors.danger, marginBottom: 6},
  sheetScroll: {maxHeight: 360},
  groupTitle: {fontSize: 11.5, fontWeight: '800', letterSpacing: 1, color: colors.muted, marginTop: 10, marginBottom: 6},
  emptyGroup: {fontSize: 13, color: colors.muted, paddingVertical: 8},
  drawOption: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.2,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: 12,
    paddingHorizontal: 12,
    marginBottom: 8,
    backgroundColor: colors.white,
  },
  drawOptionActive: {borderColor: colors.primary, backgroundColor: colors.primarySoft},
  drawOptionTitle: {fontSize: 16, fontWeight: '800', color: colors.text},
  drawOptionSub: {fontSize: 12, color: colors.textSoft, marginTop: 2},
  drawOptionCheck: {fontSize: 20, fontWeight: '900', color: colors.primary, marginLeft: 10},
  sheetClose: {
    marginTop: 10,
    height: 48,
    borderRadius: radius.md,
    borderWidth: 1.2,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
  },
  sheetCloseText: {fontSize: 15, fontWeight: '700', color: colors.textSoft},

  // Receipt modal
  receiptRoot: {justifyContent: 'center', alignItems: 'center', paddingHorizontal: 22},
  receiptCard: {
    width: '100%',
    maxWidth: 380,
    backgroundColor: colors.card,
    borderRadius: 22,
    padding: 20,
    alignItems: 'center',
    ...shadow.sheet,
  },
  receiptBanner: {flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', marginBottom: 10},
  receiptCheckSmall: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
    marginRight: 9,
  },
  receiptCheckTextSmall: {fontSize: 15, fontWeight: '900', color: colors.primary, lineHeight: 19},
  receiptTitle: {fontSize: 19, fontWeight: '800', color: colors.text},
  receiptPaperScroll: {alignSelf: 'stretch', maxHeight: 390},
  receiptPaper: {
    backgroundColor: '#FFFDF8',
    borderWidth: 1,
    borderColor: '#E2DED2',
    borderRadius: 6,
    paddingHorizontal: 14,
    paddingVertical: 16,
    alignItems: 'center',
  },
  receiptLogosRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'center', marginBottom: 8},
  receiptLogoPcso: {width: 44, height: 44, marginRight: 8},
  receiptLogoGlowing: {width: 46, height: 40, marginRight: 8},
  receiptLogoStl: {width: 38, height: 38},
  receiptPaperBrand: {fontSize: 11.5, fontWeight: '900', letterSpacing: 0.6, color: '#161616'},
  receiptPaperSub: {fontSize: 8.5, fontWeight: '700', letterSpacing: 0.3, color: '#161616', marginTop: 1},
  receiptOutlet: {fontSize: 17, fontWeight: '900', letterSpacing: 0.8, color: '#111111', marginTop: 8, marginBottom: 6},
  receiptMetaBlock: {alignSelf: 'stretch'},
  receiptMeta: {fontSize: 12, fontWeight: '700', color: '#161616', lineHeight: 18},
  receiptCodeStrike: {textDecorationLine: 'line-through'},
  receiptRule: {alignSelf: 'stretch', height: 1, backgroundColor: '#2E2E2E', marginVertical: 8},
  receiptTableRow: {flexDirection: 'row', alignItems: 'center', alignSelf: 'stretch', paddingVertical: 2},
  receiptTableHead: {fontSize: 12, fontWeight: '800', color: '#161616'},
  receiptTableCell: {fontSize: 12.5, fontWeight: '600', color: '#161616'},
  receiptColNumber: {flex: 1.45, textAlign: 'left'},
  receiptColAmount: {flex: 1, textAlign: 'left'},
  receiptColWin: {flex: 0.9, textAlign: 'left'},
  receiptPaperTotal: {fontSize: 17, fontWeight: '900', color: '#111111', marginBottom: 6},
  receiptFooterLine: {fontSize: 10.5, fontWeight: '600', color: '#161616', textAlign: 'center', lineHeight: 15},
  receiptFooterStrong: {fontWeight: '900'},
  receiptFooterLast: {fontSize: 13, fontWeight: '900', lineHeight: 18, marginTop: 2},
  receiptVersion: {fontSize: 11, fontWeight: '800', color: '#161616', marginTop: 10},
  receiptPrintBtn: {
    alignSelf: 'stretch',
    marginTop: 14,
    height: 48,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  receiptPrintText: {color: colors.white, fontSize: 15.5, fontWeight: '700'},
  receiptConnectBtn: {
    alignSelf: 'stretch',
    marginTop: 14,
    height: 48,
    borderRadius: radius.md,
    borderWidth: 1.2,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
  },
  receiptConnectText: {color: colors.primary, fontSize: 15, fontWeight: '700'},
  receiptDone: {paddingVertical: 12, paddingHorizontal: 24, marginTop: 4},
  receiptDoneText: {fontSize: 14.5, fontWeight: '700', color: colors.textSoft},
});
