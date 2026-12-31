// language: JavaScript, file: src/components/PrinterModal.js, target: React Native (Android / iOS)
// Bottom sheet for scanning, connecting, testing and disconnecting a BLE thermal printer.
import React, {useEffect, useRef} from 'react';
import {ActivityIndicator, Modal, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import {colors, radius, shadow} from '../theme';

export default function PrinterModal({visible, onClose, printer}) {
  const insets = useSafeAreaInsets();
  const autoScannedRef = useRef(false);

  useEffect(() => {
    if (!visible) {
      return;
    }
    if (!autoScannedRef.current && !printer.connected && !printer.scanning) {
      autoScannedRef.current = true;
      printer.startScan();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  useEffect(() => {
    if (!visible) {
      autoScannedRef.current = false;
    }
  }, [visible]);

  const connected = printer.connected;
  const bluetoothOff =
    printer.bluetoothState && printer.bluetoothState !== 'PoweredOn' && printer.bluetoothState !== 'Unknown';

  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>
        <Pressable style={styles.overlay} onPress={onClose} />
        <View style={[styles.sheet, {paddingBottom: insets.bottom + 16}]}>
          <View style={styles.handle} />
          <View style={styles.headerRow}>
            <Text style={styles.title}>Bluetooth printer</Text>
            <Pressable onPress={onClose} hitSlop={10} style={styles.closeX}>
              <Text style={styles.closeXText}>×</Text>
            </Pressable>
          </View>

          {/* Connected panel */}
          {connected ? (
            <View style={styles.connectedCard}>
              <View style={styles.connectedTop}>
                <View style={styles.dotOn} />
                <View style={styles.flex}>
                  <Text style={styles.connectedName} numberOfLines={1}>
                    {printer.device?.name || 'BLE printer'}
                  </Text>
                  <Text style={styles.connectedSub} numberOfLines={1}>
                    {printer.device?.id}
                  </Text>
                </View>
              </View>
              <View style={styles.metaRow}>
                <Text style={styles.metaText}>Service {printer.device?.service}</Text>
                <Text style={styles.metaText}>Char {printer.device?.characteristic}</Text>
                <Text style={styles.metaText}>
                  MTU {printer.device?.mtu} · chunk {printer.device?.chunkSize}B
                </Text>
              </View>
              <View style={styles.connectedActions}>
                <Pressable
                  style={({pressed}) => [styles.primaryBtn, styles.flex, pressed && styles.pressed, printer.printing && styles.disabled]}
                  onPress={printer.printTest}
                  disabled={printer.printing}>
                  {printer.printing ? <ActivityIndicator size="small" color={colors.white} style={styles.spinner} /> : null}
                  <Text style={styles.primaryBtnText}>{printer.printing ? 'Printing…' : 'Print test'}</Text>
                </Pressable>
                <Pressable style={[styles.outlineBtn, styles.flex, {marginLeft: 10}]} onPress={printer.disconnect}>
                  <Text style={styles.outlineBtnText}>Disconnect</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={styles.scanRow}>
              <Pressable
                style={({pressed}) => [styles.primaryBtn, styles.flex, pressed && styles.pressed]}
                onPress={() => (printer.scanning ? printer.stopScan() : printer.startScan())}>
                {printer.scanning ? <ActivityIndicator size="small" color={colors.white} style={styles.spinner} /> : null}
                <Text style={styles.primaryBtnText}>{printer.scanning ? 'Stop scan' : 'Scan for printers'}</Text>
              </Pressable>
              <Text style={styles.scanHint}>
                {bluetoothOff
                  ? `Bluetooth is ${printer.bluetoothState}. Turn it on in system settings.`
                  : printer.scanning
                  ? 'Scanning nearby BLE printers…'
                  : 'Turn the printer on, then scan.'}
              </Text>
            </View>
          )}

          {printer.error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{printer.error}</Text>
            </View>
          ) : null}

          {/* Device list */}
          {!connected ? (
            <ScrollView style={styles.list} keyboardShouldPersistTaps="handled">
              {printer.devices.length === 0 ? (
                <Text style={styles.emptyText}>
                  {printer.scanning
                    ? 'Looking for devices…'
                    : 'No printers found yet. Make sure the printer is switched on and not paired to another phone.'}
                </Text>
              ) : (
                printer.devices.map(device => (
                  <View key={device.id} style={styles.deviceRow}>
                    <View style={styles.flex}>
                      <View style={styles.deviceNameRow}>
                        <Text style={styles.deviceName} numberOfLines={1}>
                          {device.name}
                        </Text>
                        {device.likely ? (
                          <View style={styles.badge}>
                            <Text style={styles.badgeText}>PRINTER</Text>
                          </View>
                        ) : null}
                      </View>
                      <Text style={styles.deviceSub} numberOfLines={1}>
                        {device.id}
                        {device.rssi != null ? ` · ${device.rssi} dBm` : ''}
                      </Text>
                    </View>
                    <Pressable
                      style={({pressed}) => [styles.connectBtn, (printer.connecting || pressed) && styles.connectBtnPressed]}
                      onPress={() => printer.connect(device.id)}
                      disabled={printer.connecting}>
                      {printer.connecting ? (
                        <ActivityIndicator size="small" color={colors.white} />
                      ) : (
                        <Text style={styles.connectBtnText}>Connect</Text>
                      )}
                    </Pressable>
                  </View>
                ))
              )}
            </ScrollView>
          ) : null}

          <Text style={styles.footNote}>
            Goojprt / MTP BLE ESC/POS · services 18F0, ISSC, FF00, FEE7, AF06 · 58mm paper (32 columns). Pairing happens over
            GATT; printing test also works after the phone's system Bluetooth is on.
          </Text>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  pressed: {opacity: 0.86},
  disabled: {opacity: 0.6},
  root: {flex: 1, justifyContent: 'flex-end'},
  overlay: {...StyleSheet.absoluteFillObject, backgroundColor: colors.overlay},
  sheet: {
    backgroundColor: colors.white,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 18,
    paddingTop: 10,
    maxHeight: '88%',
    ...shadow.sheet,
  },
  handle: {alignSelf: 'center', width: 42, height: 4.5, borderRadius: 3, backgroundColor: '#D5D9D2', marginBottom: 10},
  headerRow: {flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12},
  title: {fontSize: 19, fontWeight: '800', color: colors.text},
  closeX: {width: 32, height: 32, alignItems: 'center', justifyContent: 'center'},
  closeXText: {fontSize: 26, color: colors.textSoft, lineHeight: 28},

  connectedCard: {backgroundColor: colors.primarySoft, borderRadius: radius.lg, padding: 14},
  connectedTop: {flexDirection: 'row', alignItems: 'center'},
  dotOn: {width: 11, height: 11, borderRadius: 5.5, backgroundColor: colors.teal, marginRight: 10},
  connectedName: {fontSize: 16, fontWeight: '800', color: colors.text},
  connectedSub: {fontSize: 11, color: colors.textSoft, marginTop: 1},
  metaRow: {marginTop: 10},
  metaText: {fontSize: 10.5, color: colors.textSoft, marginTop: 1},
  connectedActions: {flexDirection: 'row', marginTop: 12},

  primaryBtn: {
    height: 48,
    borderRadius: radius.md,
    backgroundColor: colors.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 16,
  },
  primaryBtnText: {color: colors.white, fontSize: 15, fontWeight: '700'},
  spinner: {marginRight: 8},
  outlineBtn: {
    height: 48,
    borderRadius: radius.md,
    borderWidth: 1.2,
    borderColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.white,
  },
  outlineBtnText: {color: colors.primary, fontSize: 15, fontWeight: '700'},

  scanRow: {marginBottom: 4},
  scanHint: {fontSize: 12, color: colors.muted, marginTop: 8, lineHeight: 17},
  errorBox: {
    backgroundColor: colors.dangerSoft,
    borderLeftWidth: 3,
    borderLeftColor: colors.danger,
    borderRadius: radius.sm,
    paddingVertical: 8,
    paddingHorizontal: 10,
    marginTop: 10,
  },
  errorText: {color: colors.danger, fontSize: 12.5, lineHeight: 17},

  list: {marginTop: 12, maxHeight: 290},
  emptyText: {fontSize: 13, color: colors.muted, lineHeight: 19, paddingVertical: 14, textAlign: 'center'},
  deviceRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: 10,
    paddingLeft: 12,
    paddingRight: 8,
    marginBottom: 8,
  },
  deviceNameRow: {flexDirection: 'row', alignItems: 'center'},
  deviceName: {fontSize: 15, fontWeight: '700', color: colors.text, flexShrink: 1},
  badge: {backgroundColor: colors.primarySoft, borderRadius: 4, paddingHorizontal: 5, paddingVertical: 2, marginLeft: 6},
  badgeText: {fontSize: 8.5, fontWeight: '800', color: colors.primary, letterSpacing: 0.5},
  deviceSub: {fontSize: 11, color: colors.muted, marginTop: 2},
  connectBtn: {
    minWidth: 76,
    height: 38,
    borderRadius: radius.sm,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    marginLeft: 8,
    paddingHorizontal: 10,
  },
  connectBtnPressed: {backgroundColor: colors.primaryDark},
  connectBtnText: {color: colors.white, fontSize: 13, fontWeight: '700'},

  footNote: {fontSize: 10.5, color: colors.muted, lineHeight: 15, marginTop: 12},
});
