// language: JavaScript, file: src/screens/LoginScreen.js, target: React Native (Android / iOS)
// Login screen matching the STL LDN reference, extended with a multi-account
// vault (quick switch between saved sessions) and a pasted-token sign-in path.
import React, {useMemo, useState} from 'react';
import {
  ActivityIndicator,
  Alert,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import {useSafeAreaInsets} from 'react-native-safe-area-context';
import Logo from '../components/Logo';
import {colors, radius, shadow} from '../theme';
import {APP_NAME, APP_VERSION} from '../config';
import {login, lookupTeller, verifyToken} from '../api/client';
import {newDeviceIdentity, withDeviceId} from '../api/device';

function makeAccountId() {
  return `acct_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function maskDevice(deviceId) {
  if (!deviceId) {
    return '—';
  }
  return `${deviceId.slice(0, 4)}…${deviceId.slice(-4)}`;
}

export default function LoginScreen({
  accounts,
  activeId,
  addingAccount,
  onLoginSuccess,
  onQuickSwitch,
  onRemoveAccount,
  onCancelAdd,
}) {
  const insets = useSafeAreaInsets();
  const [mode, setMode] = useState('password'); // password | token
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [remember, setRemember] = useState(true);
  const [overrideBind, setOverrideBind] = useState(true);
  const [deviceOverride, setDeviceOverride] = useState('');
  const [showDeviceOverride, setShowDeviceOverride] = useState(false);
  const [tokenInput, setTokenInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [lookupBusy, setLookupBusy] = useState(false);
  const [loginStage, setLoginStage] = useState(null);
  const [attemptsNote, setAttemptsNote] = useState(null);
  const [lookupNote, setLookupNote] = useState(null);
  const [error, setError] = useState(null);

  const activeAccount = useMemo(() => accounts.find(account => account.id === activeId) || null, [accounts, activeId]);

  const switchMode = next => {
    setError(null);
    setAttemptsNote(null);
    setMode(next);
  };

  const submitPasswordLogin = async () => {
    const uname = username.trim();
    if (!uname) {
      setError('Enter your username.');
      return;
    }
    if (!password) {
      setError('Enter your password.');
      return;
    }
    const overrideId = deviceOverride.trim();
    if (overrideId && !/^[A-Za-z0-9:_.-]{6,64}$/.test(overrideId)) {
      setError('Device ID override must be 6–64 letters, digits, dashes, dots, colons or underscores.');
      return;
    }
    const existing = accounts.find(account => account.username.toLowerCase() === uname.toLowerCase());
    let identity = existing?.identity || newDeviceIdentity();
    if (overrideId) {
      identity = withDeviceId(identity, overrideId);
    }
    setBusy(true);
    setError(null);
    setAttemptsNote(null);
    setLookupNote(null);
    setLoginStage('Signing in…');
    try {
      const result = await login({
        username: uname,
        password,
        identity,
        override: overrideBind,
        pinnedDevice: Boolean(overrideId),
        onAttempt: ({index, total, key, label}) => {
          setLoginStage(
            key === 'handshake' ? (overrideId ? 'Signing in with existing device ID…' : 'Signing in…') : `Override ${index}/${total}: ${label}…`,
          );
        },
      });
      if (!result.ok) {
        setError(result.message || 'Login failed.');
        const attempts = result.override?.attempts || [];
        if (attempts.length > 1) {
          setAttemptsNote(
            `Device-ID override tried ${attempts.length} attempts with the same username & password — all rejected.`,
          );
        }
        return;
      }
      const now = new Date().toISOString();
      onLoginSuccess({
        id: existing?.id || makeAccountId(),
        username: uname,
        password: remember ? password : null,
        remember,
        token: result.token,
        // The login response's tellerId is the real tellers.id; the token
        // prefix is only personal_access_tokens.id (e.g. 92280 -> teller 8).
        tellerId:
          result.info?.tellerId ?? result.info?.teller_id ?? result.override?.tellerId ?? existing?.tellerId ?? null,
        accountantId: result.info?.accountantId ?? existing?.accountantId ?? null,
        fullName:
          result.info?.fullName ?? result.info?.fullname ?? result.info?.full_name ?? existing?.fullName ?? null,
        outlet: result.info?.outlet ?? result.info?.outlet_name ?? existing?.outlet ?? null,
        identity: result.identity || identity,
        source: 'login',
        createdAt: existing?.createdAt || now,
        lastLoginAt: now,
      });
    } catch (requestError) {
      setError(requestError?.message || 'Login failed. Check your connection and try again.');
    } finally {
      setBusy(false);
      setLoginStage(null);
    }
  };

  const tokenForLookup = () => {
    if (mode === 'token' && /^\d+\|[A-Za-z0-9]{20,}$/.test(tokenInput.trim())) {
      return tokenInput.trim();
    }
    const saved = accounts.find(account => account.token);
    return saved?.token || '';
  };

  // GET /api/admin/teller is open to any Sanctum token; it exposes each
  // teller's bound deviceId. Fill the override so password login can present
  // the exact deviceId the server expects for this teller.
  const lookupBoundDevice = async () => {
    const uname = username.trim();
    if (!uname) {
      setError('Enter the teller username above first, then look up its bound device ID.');
      return;
    }
    const lookupToken = tokenForLookup();
    if (!lookupToken) {
      setError('A bearer token is needed to look up the bound device ID. Paste a token or sign in once first.');
      return;
    }
    setLookupBusy(true);
    setError(null);
    setAttemptsNote(null);
    setLookupNote(null);
    try {
      const result = await lookupTeller({
        token: lookupToken,
        identity: accounts.find(account => account.token)?.identity || newDeviceIdentity(),
        username: uname,
      });
      if (!result.ok) {
        setError(result.message || 'Could not look up tellers.');
        return;
      }
      if (!result.teller) {
        setError(`No teller found for username “${uname}”.`);
        return;
      }
      const bound = String(result.teller.deviceId || '');
      if (bound) {
        setDeviceOverride(bound);
        setShowDeviceOverride(true);
      }
      setLookupNote(
        `Teller #${result.teller.id} · ${result.teller.username} · bound device ${bound || '(unbound — any ID is accepted)'}`,
      );
    } catch (lookupError) {
      setError(lookupError?.message || 'Could not look up the bound device ID.');
    } finally {
      setLookupBusy(false);
    }
  };

  const submitTokenLogin = async () => {
    const raw = tokenInput.trim();
    if (!/^\d+\|[A-Za-z0-9]{20,}$/.test(raw)) {
      setError('Paste a full bearer token in the form 92280|xxxxxxxxxxxxxxxx…');
      return;
    }
    const tokenPrefix = raw.split('|')[0];
    const entered = username.trim();
    setBusy(true);
    setError(null);
    setLookupNote(null);
    try {
      const seedIdentity = newDeviceIdentity();
      const result = await verifyToken({token: raw, identity: seedIdentity});
      if (!result.verified) {
        setError(result.message || 'The token was rejected by the server.');
        return;
      }
      // Resolve the real tellers.id and bound deviceId. The token prefix is
      // personal_access_tokens.id, not the teller id; match the entered
      // username (or numeric Teller ID) against GET /api/admin/teller.
      const lookup = await lookupTeller({
        token: raw,
        identity: seedIdentity,
        username: /^\d+$/.test(entered) ? undefined : entered,
        tellerId: /^\d+$/.test(entered) ? entered : tokenPrefix,
      });
      const teller = lookup.ok ? lookup.teller : null;
      if (!teller) {
        setError(
          entered
            ? `Token is valid, but no teller matched “${entered}”. Enter your teller username or numeric Teller ID.`
            : 'Token is valid, but its Teller ID could not be resolved. Enter your teller username (or numeric Teller ID) above and retry.',
        );
        return;
      }
      const resolvedId = String(teller.id);
      const label = teller.username || entered || `Teller ${resolvedId}`;
      const existing = accounts.find(account => account.username.toLowerCase() === label.toLowerCase());
      let identity = existing?.identity || seedIdentity;
      if (teller.deviceId) {
        identity = withDeviceId(identity, teller.deviceId);
      }
      const now = new Date().toISOString();
      onLoginSuccess({
        id: existing?.id || makeAccountId(),
        username: label,
        password: null,
        remember: false,
        token: raw,
        tellerId: resolvedId,
        accountantId: existing?.accountantId ?? null,
        boundDeviceId: teller.deviceId || existing?.boundDeviceId || null,
        fullName: teller.fullName || teller.fullname || existing?.fullName || null,
        outlet: teller.outlet || existing?.outlet || null,
        location: teller.location || existing?.location || null,
        address: teller.address || existing?.address || null,
        identity,
        source: 'token',
        createdAt: existing?.createdAt || now,
        lastLoginAt: now,
      });
    } catch (requestError) {
      setError(requestError?.message || 'Could not verify the token.');
    } finally {
      setBusy(false);
    }
  };

  const handleSubmit = () => {
    if (busy) {
      return;
    }
    if (mode === 'token') {
      submitTokenLogin();
    } else {
      submitPasswordLogin();
    }
  };

  const confirmRemove = account => {
    Alert.alert('Remove saved account?', `${account.username} will be signed out on this phone. Its saved token is deleted.`, [
      {text: 'Cancel', style: 'cancel'},
      {text: 'Remove', style: 'destructive', onPress: () => onRemoveAccount(account.id)},
    ]);
  };

  const handleQuickSwitch = account => {
    if (!account.token) {
      setUsername(account.username);
      setError('This account has no saved session. Enter its password to sign in.');
      return;
    }
    onQuickSwitch(account.id, account.username);
  };

  return (
    <KeyboardAvoidingView style={styles.flex} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView
        style={styles.flex}
        contentContainerStyle={[styles.scrollContent, {paddingTop: insets.top + 14, paddingBottom: insets.bottom + 36}]}
        keyboardShouldPersistTaps="handled">
        {addingAccount ? (
          <View style={styles.addHeader}>
            <Pressable onPress={onCancelAdd} hitSlop={10} style={styles.backButton}>
              <Text style={styles.backText}>‹ Back</Text>
            </Pressable>
            <Text style={styles.addHeaderText}>
              Add another account{activeAccount ? ` (${activeAccount.username} stays signed in)` : ''}
            </Text>
          </View>
        ) : null}

        <View style={styles.card}>
          <View style={styles.logoWrap}>
            <Logo size={112} />
          </View>
          <Text style={styles.version}>v{APP_VERSION}</Text>
          <Text style={styles.appName}>{APP_NAME}</Text>

          {error ? (
            <View style={styles.errorBox}>
              <Text style={styles.errorText}>{error}</Text>
              {attemptsNote ? <Text style={styles.errorNote}>{attemptsNote}</Text> : null}
            </View>
          ) : null}

          <View style={styles.field}>
            <TextInput
              style={styles.input}
              value={username}
              onChangeText={text => {
                setUsername(text);
                if (error) {
                  setError(null);
                  setAttemptsNote(null);
                }
              }}
              placeholder={mode === 'token' ? 'Teller username or Teller ID' : 'Username'}
              placeholderTextColor="#8A8F98"
              autoCapitalize="none"
              autoCorrect={false}
              editable={!busy}
              returnKeyType="next"
            />
          </View>

          {mode === 'password' ? (
            <View style={styles.field}>
              <TextInput
                style={styles.input}
                value={password}
                onChangeText={text => {
                  setPassword(text);
                  if (error) {
                    setError(null);
                    setAttemptsNote(null);
                  }
                }}
                placeholder="Password"
                placeholderTextColor="#8A8F98"
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                editable={!busy}
                returnKeyType="done"
                onSubmitEditing={handleSubmit}
              />
            </View>
          ) : (
            <View style={styles.field}>
              <TextInput
                style={styles.input}
                value={tokenInput}
                onChangeText={text => {
                  setTokenInput(text);
                  if (error) {
                    setError(null);
                    setAttemptsNote(null);
                  }
                }}
                placeholder="Bearer token  91303|…"
                placeholderTextColor="#8A8F98"
                autoCapitalize="none"
                autoCorrect={false}
                multiline
                editable={!busy}
              />
            </View>
          )}

          {mode === 'password' ? (
            <>
              <Pressable style={styles.rememberRow} onPress={() => setRemember(value => !value)} hitSlop={8}>
                <View style={[styles.checkbox, remember && styles.checkboxOn]}>
                  {remember ? <Text style={styles.checkmark}>✓</Text> : null}
                </View>
                <Text style={styles.rememberText}>Remember me?</Text>
              </Pressable>
              <Pressable
                style={styles.overrideRow}
                onPress={() => {
                  setOverrideBind(value => !value);
                  setError(null);
                  setAttemptsNote(null);
                }}
                hitSlop={6}
                accessibilityRole="checkbox"
                accessibilityState={{checked: overrideBind}}>
                <View style={[styles.checkbox, overrideBind && styles.checkboxOn]}>
                  {overrideBind ? <Text style={styles.checkmark}>✓</Text> : null}
                </View>
                <Text style={styles.rememberText}>Override device bind on Unauthorised</Text>
              </Pressable>
              <Text style={styles.overrideHint}>
                On “Unauthorised.”, retries with fresh virtual device IDs — and finally with just the user credential — until
                one is accepted.
              </Text>
              <Pressable
                style={styles.deviceToggle}
                onPress={() => {
                  setShowDeviceOverride(value => !value);
                  setError(null);
                  setAttemptsNote(null);
                }}
                hitSlop={6}
                disabled={busy}>
                <Text style={styles.deviceToggleText}>
                  {showDeviceOverride ? 'Hide device ID override' : 'Set a device ID override'}
                </Text>
              </Pressable>
              <Pressable
                style={styles.lookupBtn}
                onPress={lookupBoundDevice}
                disabled={busy || lookupBusy}
                hitSlop={6}>
                <Text style={styles.lookupBtnText}>
                  {lookupBusy ? 'Looking up teller…' : 'Look up this username’s bound device ID'}
                </Text>
              </Pressable>
              {lookupNote ? <Text style={styles.lookupNote}>{lookupNote}</Text> : null}
              {showDeviceOverride ? (
                <View style={styles.deviceField}>
                  <TextInput
                    style={styles.deviceInput}
                    value={deviceOverride}
                    onChangeText={text => {
                      setDeviceOverride(text);
                      if (error) {
                        setError(null);
                        setAttemptsNote(null);
                      }
                    }}
                    placeholder="Existing device ID (optional)"
                    placeholderTextColor="#8A8F98"
                    autoCapitalize="none"
                    autoCorrect={false}
                    editable={!busy}
                    returnKeyType="done"
                  />
                  <Text style={styles.deviceFieldHint}>
                    Uses this ID for the first handshake; leave blank to keep the generated one.
                  </Text>
                </View>
              ) : null}
            </>
          ) : (
            <Text style={styles.tokenHint}>
              A token is verified against the live API, then matched to your teller username (or numeric Teller ID) via
              the admin teller list to resolve the real Teller # and bound device ID.
            </Text>
          )}

          <Pressable
            style={({pressed}) => [styles.loginButton, pressed && !busy && styles.pressed, busy && styles.disabled]}
            onPress={handleSubmit}
            disabled={busy}>
            {busy ? <ActivityIndicator color={colors.white} style={styles.loginSpinner} /> : null}
            <Text style={styles.loginButtonText} numberOfLines={1} adjustsFontSizeToFit>
              {busy ? loginStage || 'Signing in…' : 'Login'}
            </Text>
          </Pressable>

          <Pressable onPress={() => switchMode(mode === 'password' ? 'token' : 'password')} hitSlop={8} disabled={busy}>
            <Text style={styles.modeLink}>
              {mode === 'password' ? 'Sign in with a bearer token instead' : 'Use username & password instead'}
            </Text>
          </Pressable>
        </View>

        {accounts.length > 0 ? (
          <View style={styles.savedWrap}>
            <Text style={styles.savedHeading}>SAVED ON THIS PHONE · {accounts.length}</Text>
            {accounts.map(account => {
              const isActive = account.id === activeId;
              return (
                <View key={account.id} style={[styles.savedRow, isActive && styles.savedRowActive]}>
                  <Pressable style={styles.savedMain} onPress={() => handleQuickSwitch(account)} disabled={busy}>
                    <View style={[styles.avatar, isActive && styles.avatarActive]}>
                      <Text style={[styles.avatarText, isActive && styles.avatarTextActive]}>
                        {account.username.slice(0, 1).toUpperCase()}
                      </Text>
                    </View>
                    <View style={styles.savedInfo}>
                      <Text style={styles.savedName} numberOfLines={1}>
                        {account.username}
                        {isActive ? '  · active' : ''}
                      </Text>
                      <Text style={styles.savedSub} numberOfLines={1}>
                        Teller #{account.tellerId || '—'} · device {maskDevice(account.identity?.deviceId)}
                      </Text>
                    </View>
                    <Text style={styles.switchText}>{isActive ? 'Resume' : 'Switch'}</Text>
                  </Pressable>
                  <Pressable onPress={() => confirmRemove(account)} hitSlop={10} style={styles.removeBtn} disabled={busy}>
                    <Text style={styles.removeText}>×</Text>
                  </Pressable>
                </View>
              );
            })}
            <Text style={styles.savedFoot}>
              Every account owns a separate virtual device ID and bearer token, so several tellers can stay signed in on one handset.
            </Text>
          </View>
        ) : null}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: {flex: 1, backgroundColor: colors.bg},
  scrollContent: {paddingHorizontal: 12, flexGrow: 1},
  addHeader: {flexDirection: 'row', alignItems: 'center', marginBottom: 10, paddingHorizontal: 6},
  backButton: {paddingVertical: 6, paddingRight: 12},
  backText: {fontSize: 16, fontWeight: '700', color: colors.primary},
  addHeaderText: {flex: 1, fontSize: 13, color: colors.textSoft},
  card: {
    backgroundColor: colors.card,
    borderRadius: 16,
    paddingHorizontal: 24,
    paddingTop: 26,
    paddingBottom: 26,
    ...shadow.card,
  },
  logoWrap: {alignItems: 'center'},
  version: {textAlign: 'center', color: colors.primary, fontSize: 16, fontWeight: '600', marginTop: 14},
  appName: {textAlign: 'center', color: colors.text, fontSize: 23, fontWeight: '600', marginTop: 6, marginBottom: 26, letterSpacing: 0.3},
  errorBox: {
    backgroundColor: colors.dangerSoft,
    borderLeftWidth: 3,
    borderLeftColor: colors.danger,
    borderRadius: radius.sm,
    paddingVertical: 9,
    paddingHorizontal: 12,
    marginBottom: 14,
  },
  errorText: {color: colors.danger, fontSize: 13, lineHeight: 18},
  errorNote: {color: colors.textSoft, fontSize: 11.5, lineHeight: 16, marginTop: 5},
  field: {marginBottom: 18},
  input: {
    backgroundColor: colors.inputBg,
    borderBottomWidth: 1.4,
    borderBottomColor: '#20241F',
    paddingHorizontal: 4,
    paddingVertical: 12,
    fontSize: 18,
    color: colors.text,
    minHeight: 50,
  },
  rememberRow: {flexDirection: 'row', alignItems: 'center', marginTop: 2, marginBottom: 6},
  overrideRow: {flexDirection: 'row', alignItems: 'center', marginTop: 2, marginBottom: 2},
  overrideHint: {fontSize: 11, color: colors.muted, lineHeight: 16, marginLeft: 36, marginBottom: 2},
  deviceToggle: {marginLeft: 36, marginTop: 6, alignSelf: 'flex-start'},
  deviceToggleText: {fontSize: 12, fontWeight: '700', color: colors.primary},
  lookupBtn: {marginLeft: 36, marginTop: 8, alignSelf: 'flex-start'},
  lookupBtnText: {fontSize: 12, fontWeight: '700', color: colors.teal},
  lookupNote: {marginLeft: 36, marginTop: 4, fontSize: 11, color: colors.textSoft, lineHeight: 15},
  deviceField: {marginLeft: 36, marginTop: 6},
  deviceInput: {
    backgroundColor: colors.inputBg,
    borderBottomWidth: 1.2,
    borderBottomColor: colors.borderStrong,
    paddingHorizontal: 4,
    paddingVertical: 8,
    fontSize: 15,
    color: colors.text,
    minHeight: 42,
  },
  deviceFieldHint: {fontSize: 10.5, color: colors.muted, lineHeight: 15, marginTop: 4},
  checkbox: {
    width: 24,
    height: 24,
    borderRadius: 4,
    borderWidth: 2,
    borderColor: colors.borderStrong,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.white,
  },
  checkboxOn: {backgroundColor: colors.teal, borderColor: colors.teal},
  checkmark: {color: colors.white, fontSize: 17, fontWeight: '900', lineHeight: 20},
  rememberText: {marginLeft: 12, fontSize: 15, color: colors.text},
  tokenHint: {fontSize: 12, color: colors.muted, lineHeight: 17, marginBottom: 4},
  loginButton: {
    marginTop: 18,
    backgroundColor: colors.primary,
    height: 52,
    borderRadius: 10,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {opacity: 0.88},
  disabled: {opacity: 0.65},
  loginSpinner: {marginRight: 8},
  loginButtonText: {color: colors.white, fontSize: 17, fontWeight: '700', flexShrink: 1},
  modeLink: {textAlign: 'center', color: colors.primary, fontSize: 13, fontWeight: '600', marginTop: 16},
  savedWrap: {marginTop: 16, paddingHorizontal: 4},
  savedHeading: {fontSize: 11, fontWeight: '700', letterSpacing: 1.1, color: colors.muted, marginBottom: 8, marginLeft: 4},
  savedRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: colors.card,
    borderRadius: radius.md,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: colors.border,
    overflow: 'hidden',
  },
  savedRowActive: {borderColor: colors.primary},
  savedMain: {flex: 1, flexDirection: 'row', alignItems: 'center', paddingVertical: 11, paddingLeft: 12},
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.primarySoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarActive: {backgroundColor: colors.primary},
  avatarText: {fontSize: 16, fontWeight: '800', color: colors.primary},
  avatarTextActive: {color: colors.white},
  savedInfo: {flex: 1, marginLeft: 11},
  savedName: {fontSize: 15, fontWeight: '700', color: colors.text},
  savedSub: {fontSize: 11.5, color: colors.muted, marginTop: 2},
  switchText: {fontSize: 13, fontWeight: '700', color: colors.primary, marginLeft: 8},
  removeBtn: {
    width: 38,
    height: 38,
    alignItems: 'center',
    justifyContent: 'center',
    borderLeftWidth: 1,
    borderLeftColor: colors.border,
  },
  removeText: {fontSize: 20, color: colors.muted, lineHeight: 22},
  savedFoot: {fontSize: 11.5, color: colors.muted, lineHeight: 16, marginTop: 4, marginHorizontal: 4},
});
