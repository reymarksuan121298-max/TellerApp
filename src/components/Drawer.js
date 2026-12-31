// language: JavaScript, file: src/components/Drawer.js, target: React Native (Android / iOS)
// Left navigation drawer: multi-account switcher, virtual device identity,
// printer status, today's history and sign-out.
import React from 'react';
import {Alert, Modal, Pressable, ScrollView, StyleSheet, Text, View} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Logo from './Logo';
import {colors, radius} from '../theme';
import {APP_NAME, APP_VERSION} from '../config';

function SectionTitle({children}) {
  return <Text style={styles.sectionTitle}>{children}</Text>;
}

export default function Drawer({
  visible,
  onClose,
  account,
  accounts,
  printerInfo,
  onSwitchAccount,
  onAddAccount,
  onLogoutActive,
  onOpenPrinter,
  onOpenHistory,
  onOpenWinning,
  onRerollDevice,
}) {
  const insets = useSafeAreaInsets();
  if (!account) {
    return null;
  }

  const confirmLogout = () => {
    Alert.alert(
      'Sign out account?',
      `${account.username} will be removed from this phone. Other saved accounts stay signed in.`,
      [
        {text: 'Cancel', style: 'cancel'},
        {text: 'Sign out', style: 'destructive', onPress: onLogoutActive},
      ],
    );
  };

  const confirmReroll = () => {
    Alert.alert(
      'Generate a new virtual device ID?',
      'This account will present a new device identity the next time it signs in with a password. The current bearer token keeps working until it expires.',
      [
        {text: 'Cancel', style: 'cancel'},
        {text: 'Generate new ID', onPress: onRerollDevice},
      ],
    );
  };

  const connected = printerInfo.connected;

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} statusBarTranslucent>
      <View style={styles.root}>
        <Pressable style={styles.overlay} onPress={onClose} />
        <View style={[styles.panel, {paddingTop: insets.top + 18, paddingBottom: insets.bottom + 12}]}>
          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.panelContent}>
            <View style={styles.brandRow}>
              <Logo size={46} />
              <View style={styles.brandText}>
                <Text style={styles.brandName}>{APP_NAME}</Text>
                <Text style={styles.brandSub}>Teller App · v{APP_VERSION}</Text>
              </View>
            </View>

            {/* Active account + virtual device */}
            <View style={styles.accountCard}>
              <Text style={styles.cardLabel}>SIGNED IN AS</Text>
              <Text style={styles.accountName} numberOfLines={1}>
                {account.username}
              </Text>
              <Text style={styles.accountMeta}>
                Teller #{account.tellerId || '—'} · {account.source === 'token' ? 'token session' : 'password session'}
              </Text>
              <Text style={styles.accountMeta} numberOfLines={1}>
                Bearer {account.token.slice(0, 8)}…{account.token.slice(-6)}
              </Text>

              <View style={styles.cardDivider} />
              <Text style={styles.cardLabel}>VIRTUAL DEVICE ID (1 ACCOUNT = 1 DEVICE)</Text>
              <Text style={styles.deviceId} selectable>
                {account.identity?.deviceId || '—'}
              </Text>
              <Text style={styles.deviceSub} numberOfLines={1}>
                IMEI {account.identity?.imei || '—'} · S/N {account.identity?.serial || '—'}
              </Text>
              <Pressable onPress={confirmReroll} hitSlop={8}>
                <Text style={styles.reroll}>Generate new device ID</Text>
              </Pressable>
            </View>

            {/* Accounts on this phone */}
            <SectionTitle>ACCOUNTS ON THIS PHONE · {accounts.length}</SectionTitle>
            {accounts.map(item => {
              const active = item.id === account.id;
              return (
                <Pressable
                  key={item.id}
                  style={[styles.savedRow, active && styles.savedRowActive]}
                  onPress={() => (active ? onClose() : onSwitchAccount(item.id))}>
                  <View style={[styles.avatar, active && styles.avatarActive]}>
                    <Text style={[styles.avatarText, active && styles.avatarTextActive]}>
                      {item.username.slice(0, 1).toUpperCase()}
                    </Text>
                  </View>
                  <View style={styles.savedInfo}>
                    <Text style={styles.savedName} numberOfLines={1}>
                      {item.username}
                    </Text>
                    <Text style={styles.savedSub} numberOfLines={1}>
                      Teller #{item.tellerId || '—'} · device {(item.identity?.deviceId || '').slice(0, 8) || '—'}
                    </Text>
                  </View>
                  <Text style={[styles.savedAction, active && styles.savedActionActive]}>
                    {active ? 'Active' : 'Switch'}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable style={styles.addAccount} onPress={onAddAccount}>
              <Text style={styles.addAccountText}>＋ Add another account</Text>
            </Pressable>
            <Text style={styles.helperText}>
              Each saved account keeps its own bearer token and virtual device ID, so multiple tellers can stay signed in on
              this one phone.
            </Text>

            {/* Printer */}
            <SectionTitle>THERMAL PRINTER</SectionTitle>
            <Pressable style={styles.menuRow} onPress={onOpenPrinter}>
              <View style={[styles.statusDot, connected && styles.statusDotOn]} />
              <View style={styles.flex}>
                <Text style={styles.menuTitle} numberOfLines={1}>
                  {connected ? printerInfo.device?.name || 'BLE printer' : 'Not connected'}
                </Text>
                <Text style={styles.menuSub}>Goojprt / BLE ESC-POS · tap to scan & connect</Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>

            {/* History */}
            <SectionTitle>TODAY</SectionTitle>
            <Pressable style={styles.menuRow} onPress={onOpenHistory}>
              <View style={styles.historyGlyph}>
                <View style={styles.historyGlyphLine} />
                <View style={styles.historyGlyphLine} />
                <View style={styles.historyGlyphLine} />
              </View>
              <View style={styles.flex}>
                <Text style={styles.menuTitle}>Bet history</Text>
                <Text style={styles.menuSub}>Bets submitted today by {account.username}</Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>
            <Pressable style={[styles.menuRow, styles.menuRowGap]} onPress={onOpenWinning}>
              <View style={styles.historyGlyph}>
                <View style={styles.historyGlyphLine} />
                <View style={styles.historyGlyphLine} />
                <View style={styles.historyGlyphLine} />
              </View>
              <View style={styles.flex}>
                <Text style={styles.menuTitle}>Winning receipts</Text>
                <Text style={styles.menuSub}>Winning combinations · unclaimed & claimed</Text>
              </View>
              <Text style={styles.chevron}>›</Text>
            </Pressable>

            <Pressable style={styles.signOut} onPress={confirmLogout}>
              <Text style={styles.signOutText}>Sign out {account.username}</Text>
            </Pressable>
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1},
  root: {flex: 1, flexDirection: 'row'},
  overlay: {...StyleSheet.absoluteFillObject, backgroundColor: colors.overlay},
  panel: {
    width: '84%',
    maxWidth: 360,
    height: '100%',
    backgroundColor: colors.white,
    shadowColor: '#000',
    shadowOpacity: 0.22,
    shadowRadius: 18,
    shadowOffset: {width: 4, height: 0},
    elevation: 18,
  },
  panelContent: {paddingHorizontal: 18, paddingBottom: 26},

  brandRow: {flexDirection: 'row', alignItems: 'center', marginBottom: 16},
  brandText: {marginLeft: 12},
  brandName: {fontSize: 20, fontWeight: '800', color: colors.text, letterSpacing: 0.3},
  brandSub: {fontSize: 12, color: colors.muted, marginTop: 2},

  accountCard: {backgroundColor: colors.primarySoft, borderRadius: radius.lg, padding: 14},
  cardLabel: {fontSize: 10, fontWeight: '800', letterSpacing: 0.9, color: colors.textSoft, marginBottom: 4},
  accountName: {fontSize: 19, fontWeight: '800', color: colors.text},
  accountMeta: {fontSize: 12, color: colors.textSoft, marginTop: 2},
  cardDivider: {height: 1, backgroundColor: '#CFE0D6', marginVertical: 12},
  deviceId: {fontSize: 14.5, fontWeight: '800', color: colors.primary, letterSpacing: 0.6},
  deviceSub: {fontSize: 11, color: colors.textSoft, marginTop: 3},
  reroll: {fontSize: 12, fontWeight: '800', color: colors.primary, marginTop: 10},

  sectionTitle: {fontSize: 10.5, fontWeight: '800', letterSpacing: 1, color: colors.muted, marginTop: 20, marginBottom: 8},
  savedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1.2,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: 9,
    paddingHorizontal: 10,
    marginBottom: 7,
    backgroundColor: colors.white,
  },
  savedRowActive: {borderColor: colors.primary, backgroundColor: '#F6FBF8'},
  avatar: {
    width: 32,
    height: 32,
    borderRadius: 16,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarActive: {backgroundColor: colors.primary},
  avatarText: {fontSize: 14, fontWeight: '800', color: colors.primary},
  avatarTextActive: {color: colors.white},
  savedInfo: {flex: 1, marginLeft: 10},
  savedName: {fontSize: 14.5, fontWeight: '700', color: colors.text},
  savedSub: {fontSize: 11, color: colors.muted, marginTop: 1},
  savedAction: {fontSize: 12, fontWeight: '800', color: colors.primary, marginLeft: 6},
  savedActionActive: {color: colors.teal},

  addAccount: {
    borderWidth: 1.2,
    borderStyle: 'dashed',
    borderColor: colors.primary,
    borderRadius: radius.md,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: 2,
  },
  addAccountText: {fontSize: 13.5, fontWeight: '800', color: colors.primary},
  helperText: {fontSize: 11, color: colors.muted, lineHeight: 15.5, marginTop: 8},

  menuRow: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.md,
    paddingVertical: 11,
    paddingHorizontal: 12,
    backgroundColor: colors.white,
  },
  statusDot: {width: 10, height: 10, borderRadius: 5, backgroundColor: '#B3B8B0', marginRight: 10},
  statusDotOn: {backgroundColor: colors.teal},
  menuRowGap: {marginTop: 7},
  menuTitle: {fontSize: 14.5, fontWeight: '700', color: colors.text},
  menuSub: {fontSize: 11, color: colors.muted, marginTop: 2},
  chevron: {fontSize: 24, color: colors.muted, marginLeft: 8, lineHeight: 26},
  historyGlyph: {width: 22, marginRight: 10, justifyContent: 'center'},
  historyGlyphLine: {height: 2.2, backgroundColor: colors.primary, borderRadius: 2, marginVertical: 2.4},

  signOut: {
    marginTop: 22,
    height: 46,
    borderRadius: radius.md,
    borderWidth: 1.2,
    borderColor: '#E3B4AF',
    alignItems: 'center',
    justifyContent: 'center',
  },
  signOutText: {fontSize: 14, fontWeight: '800', color: colors.danger},
});
