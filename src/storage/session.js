// language: JavaScript, file: src/storage/session.js, target: React Native (Android / iOS)
// Multi-account vault persisted on the handset. Each account keeps its own
// bearer token, virtual device identity, optional remembered password and slip.
import AsyncStorage from '@react-native-async-storage/async-storage';

const ACCOUNTS_KEY = '@stl_ldn/accounts_v2';
const ACTIVE_KEY = '@stl_ldn/active_v2';
const SLIPS_KEY = '@stl_ldn/slips_v2';

export async function loadVault() {
  try {
    const [rawAccounts, rawActive, rawSlips] = await Promise.all([
      AsyncStorage.getItem(ACCOUNTS_KEY),
      AsyncStorage.getItem(ACTIVE_KEY),
      AsyncStorage.getItem(SLIPS_KEY),
    ]);
    const accounts = rawAccounts ? JSON.parse(rawAccounts) : [];
    const slips = rawSlips ? JSON.parse(rawSlips) : {};
    const activeId = rawActive || null;
    return {
      accounts: Array.isArray(accounts) ? accounts.filter(account => account && account.token) : [],
      activeId,
      slips: slips && typeof slips === 'object' ? slips : {},
    };
  } catch {
    return {accounts: [], activeId: null, slips: {}};
  }
}

export async function saveAccounts(accounts, activeId) {
  try {
    await Promise.all([
      AsyncStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts)),
      AsyncStorage.setItem(ACTIVE_KEY, activeId || ''),
    ]);
  } catch {
    // Storage failure must not break an active session; it only affects restore.
  }
}

export async function saveSlips(slips) {
  try {
    await AsyncStorage.setItem(SLIPS_KEY, JSON.stringify(slips));
  } catch {
    // Slip persistence is best-effort.
  }
}
