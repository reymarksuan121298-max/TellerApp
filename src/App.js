// language: JavaScript, file: src/App.js, target: React Native (Android / iOS)
// Root: account vault + active session routing + printer/drawer/history overlays.
import React, {useCallback, useEffect, useState} from 'react';
import {ActivityIndicator, StatusBar, StyleSheet, Text, View} from 'react-native';
import {SafeAreaProvider} from 'react-native-safe-area-context';
import Logo from './components/Logo';
import Drawer from './components/Drawer';
import PrinterModal from './components/PrinterModal';
import HistoryModal from './components/HistoryModal';
import WinningModal from './components/WinningModal';
import LoginScreen from './screens/LoginScreen';
import BetScreen from './screens/BetScreen';
import usePrinter from './printer/usePrinter';
import {loadVault, saveAccounts, saveSlips} from './storage/session';
import {newDeviceIdentity} from './api/device';
import {colors} from './theme';
import {APP_NAME, APP_VERSION} from './config';

function Root() {
  const [booted, setBooted] = useState(false);
  const [accounts, setAccounts] = useState([]);
  const [activeId, setActiveId] = useState(null);
  const [slips, setSlips] = useState({});
  const [addingAccount, setAddingAccount] = useState(false);
  const [drawChoice, setDrawChoice] = useState(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [printerOpen, setPrinterOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [winningOpen, setWinningOpen] = useState(false);
  const printer = usePrinter();

  // Restore the multi-account vault once on launch.
  useEffect(() => {
    let alive = true;
    loadVault().then(vault => {
      if (!alive) {
        return;
      }
      setAccounts(vault.accounts);
      setSlips(vault.slips || {});
      const validActive = vault.accounts.some(account => account.id === vault.activeId);
      setActiveId(validActive ? vault.activeId : vault.accounts[0]?.id || null);
      setBooted(true);
    });
    return () => {
      alive = false;
    };
  }, []);

  // Persist slips whenever they change after boot.
  useEffect(() => {
    if (booted) {
      saveSlips(slips);
    }
  }, [booted, slips]);

  const active = accounts.find(account => account.id === activeId) || null;

  const handleLoginSuccess = useCallback(
    account => {
      const index = accounts.findIndex(
        item => item.id === account.id || item.username.toLowerCase() === account.username.toLowerCase(),
      );
      let next;
      let resolvedId;
      if (index >= 0) {
        const existing = accounts[index];
        const merged = {
          ...existing,
          ...account,
          id: existing.id,
          identity: account.identity || existing.identity,
          createdAt: existing.createdAt || account.createdAt,
        };
        next = [...accounts];
        next[index] = merged;
        resolvedId = existing.id;
      } else {
        next = [...accounts, account];
        resolvedId = account.id;
      }
      saveAccounts(next, resolvedId);
      setAccounts(next);
      setActiveId(resolvedId);
      setAddingAccount(false);
      setDrawerOpen(false);
      setHistoryOpen(false);
      setWinningOpen(false);
      setDrawChoice(null);
    },
    [accounts],
  );

  const switchAccount = useCallback(accountId => {
    setActiveId(accountId);
    setAddingAccount(false);
    setDrawerOpen(false);
    setHistoryOpen(false);
    setWinningOpen(false);
    setDrawChoice(null);
  }, []);

  const removeAccount = useCallback(
    accountId => {
      const next = accounts.filter(account => account.id !== accountId);
      let nextActive = activeId;
      if (activeId === accountId) {
        nextActive = next[0]?.id || null;
      }
      saveAccounts(next, nextActive);
      setAccounts(next);
      setActiveId(nextActive);
      setSlips(previous => {
        if (!(accountId in previous)) {
          return previous;
        }
        const copy = {...previous};
        delete copy[accountId];
        return copy;
      });
    },
    [accounts, activeId],
  );

  const logoutActive = useCallback(() => {
    if (!activeId) {
      return;
    }
    removeAccount(activeId);
    setAddingAccount(false);
    setDrawerOpen(false);
    setHistoryOpen(false);
    setWinningOpen(false);
    setDrawChoice(null);
  }, [activeId, removeAccount]);

  const rerollDevice = useCallback(() => {
    if (!activeId) {
      return;
    }
    const next = accounts.map(account =>
      account.id === activeId ? {...account, identity: newDeviceIdentity()} : account,
    );
    saveAccounts(next, activeId);
    setAccounts(next);
  }, [accounts, activeId]);

  const updateSlip = useCallback((accountId, updater) => {
    setSlips(previous => {
      const current = previous[accountId] || [];
      const nextItems = typeof updater === 'function' ? updater(current) : updater;
      return {...previous, [accountId]: nextItems};
    });
  }, []);

  const patchAccount = useCallback(
    (accountId, patch) => {
      const next = accounts.map(account => (account.id === accountId ? {...account, ...patch} : account));
      saveAccounts(next, activeId);
      setAccounts(next);
    },
    [accounts, activeId],
  );

  if (!booted) {
    return (
      <View style={styles.splash}>
        <StatusBar barStyle="dark-content" backgroundColor={colors.bg} />
        <Logo size={96} />
        <Text style={styles.splashTitle}>{APP_NAME}</Text>
        <Text style={styles.splashSub}>Teller App v{APP_VERSION}</Text>
        <ActivityIndicator color={colors.primary} style={styles.splashSpinner} />
      </View>
    );
  }

  const showingLogin = !active || addingAccount;

  return (
    <View style={styles.root}>
      <StatusBar barStyle="dark-content" backgroundColor="#FFFFFF" />
      {showingLogin ? (
        <LoginScreen
          accounts={accounts}
          activeId={activeId}
          addingAccount={addingAccount && Boolean(active)}
          onLoginSuccess={handleLoginSuccess}
          onQuickSwitch={switchAccount}
          onRemoveAccount={removeAccount}
          onCancelAdd={() => setAddingAccount(false)}
        />
      ) : (
        <BetScreen
          account={active}
          slip={slips[active.id] || []}
          setSlip={updater => updateSlip(active.id, updater)}
          drawChoice={drawChoice}
          setDrawChoice={setDrawChoice}
          printer={printer}
          onAccountPatch={patch => patchAccount(active.id, patch)}
          onOpenDrawer={() => setDrawerOpen(true)}
          onOpenPrinter={() => setPrinterOpen(true)}
        />
      )}

      {active ? (
        <Drawer
          visible={drawerOpen}
          onClose={() => setDrawerOpen(false)}
          account={active}
          accounts={accounts}
          printerInfo={{
            connected: printer.connected,
            status: printer.status,
            device: printer.device,
          }}
          onSwitchAccount={switchAccount}
          onAddAccount={() => {
            setDrawerOpen(false);
            setAddingAccount(true);
          }}
          onLogoutActive={logoutActive}
          onOpenPrinter={() => {
            setDrawerOpen(false);
            setPrinterOpen(true);
          }}
          onOpenHistory={() => {
            setDrawerOpen(false);
            setHistoryOpen(true);
          }}
          onOpenWinning={() => {
            setDrawerOpen(false);
            setWinningOpen(true);
          }}
          onRerollDevice={rerollDevice}
        />
      ) : null}

      <PrinterModal visible={printerOpen} onClose={() => setPrinterOpen(false)} printer={printer} />

      {active && historyOpen ? (
        <HistoryModal visible={historyOpen} onClose={() => setHistoryOpen(false)} account={active} />
      ) : null}

      {active && winningOpen ? (
        <WinningModal visible={winningOpen} onClose={() => setWinningOpen(false)} account={active} />
      ) : null}
    </View>
  );
}

export default function App() {
  return (
    <SafeAreaProvider>
      <Root />
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  root: {flex: 1, backgroundColor: colors.bg},
  splash: {flex: 1, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.bg},
  splashTitle: {fontSize: 24, fontWeight: '800', color: colors.text, marginTop: 14},
  splashSub: {fontSize: 13, color: colors.muted, marginTop: 4},
  splashSpinner: {marginTop: 22},
});
