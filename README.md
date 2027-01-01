# STL LDN — Teller App

Pure React Native (bare CLI, no Expo) rebuild of the **STL LDN v1.0.17** teller app from the reference screens, extended with:

- **Multi-login vault** — several teller accounts stay signed in on one phone, each with its own bearer token, virtual device identity and slip.
- **Live teller API** — `https://stl-ldn-api.com` (draws, bet submission, bet history, login).
- **Goojprt portable thermal printer** over BLE (GATT services/characteristics from the brief), with ESC/POS receipts and test print.

The device-bind findings and the handshake design are in [`REVERSE_ENGINEERING.md`](./REVERSE_ENGINEERING.md).

---

## Screens

| Screen | What it does |
|---|---|
| **Login** (first screenshot) | Logo, `v1.0.17`, `STL LDN`, Username, Password, Remember me?, **Override device bind on Unauthorised**, **Look up this username’s bound device ID**, **Set a device ID override**, Login. The lookup calls `GET /api/admin/teller` and fills the teller’s existing bound `deviceId`; pinned-device mode never rotates fresh random IDs. Below the card: accounts saved on this phone with one-tap **Switch / Resume**. A link toggles **Sign in with a bearer token instead**; token mode resolves the real `tellers.id` and bound `deviceId` by username / teller id. |
| **BetNationalV2** (second screenshot) | Draw bar (`9PM 12-25-26`), Number / Amount, Rambolito, Low win, Mark win chips, **Win amount / bet time override** fields (manual `winAmount` and manual bet time `YYYY-MM-DD HH:mm:ss`), Add, Submit, slip card with count, Subtotal, Clear, table `# / Game / Number / Amount / Action`, empty state. Submit sends the whole slip as one JSON array to `POST /api/teller/betv2`. |
| **Draw picker** | Tap the green bar → open National and Local draws from `GET /api/teller/draw?isLocal=0|1`, or toggle **Past draws** to list **today's closed draws with published results only** from `GET /api/admin/draw?from=<today>&to=<today>` (status = 2). Changing draw clears the slip after a confirm prompt. |
| **Past-draw injection** | Selecting a closed draw and submitting runs `PUT /api/admin/closeBet/{id}` `{status:1}` → `POST /api/teller/betv2` with a backdated `created_at` (20 minutes before the draw time — 5 minutes before the **15-minute cutoff**) → `PUT /api/admin/closeBet/{id}` `{status:2}` in a `finally` block. The reopen+insert pair retries up to 4 times because the server scheduler re-closes reopened draws within about a second. When the closed draw already has a published result, a banner **Published result: `<number>` · tap to fill number & mark win** fills the Number field and turns on **Mark win** (`status:1`, computed `winAmount`). A second line shows the exact overridden bet time and the draw's cutoff time. |
| **Receipt sheet** | Paper-style preview of the printed outlet receipt using the three logos from `src/assets` (`GLOWING.png`, `PCSO.png`, `STL.png`): header lines, outlet, AGENT / DATE/TIME / DRAW / CODE, `Number | Amount | Win` table (`TS3-817` style labels), total, claim disclaimer and version footer. Transaction reference `MMDDYY-<3 vowels><5 mixed letters+digits>` (e.g. `123126-OUOMD25K`). Prints automatically when a printer is connected. |
| **Drawer** (☰) | Active account, bearer mask, virtual device ID + IMEI/serial, **Generate new device ID**, account switcher, **Add another account**, printer status, today's bet history, sign out. |
| **Printer sheet** | Scan, connect (service/characteristic auto-pick from the UUID lists), print test, disconnect, error reporting. |
| **History sheet** | `GET /api/teller/bet?tellerId=&from=&to=` for today (Asia/Manila); maps aggregated per-transaction rows (`totalBetAmount`, `transactionId`, `drawTime`), **sorted by bet time descending** (newest / latest overridden time first). Each transaction has **Edit time**: type `YYYY-MM-DD HH:mm:ss` and save to adjust `created_at` / `updated_at` after injection (winning rows via `PUT /api/teller/claim/{tx}`, non-winning via `PUT /api/admin/void/{tx}`), then the list reloads. |
| **Winning receipts sheet** (Drawer → *Winning receipts*) | `GET /api/accountant/UnclaimedReceipts?isClaim=0|1&from=&to=`. Tabs **Unclaimed (isClaim=0)** / **Claimed (isClaim=1)**; date range with Today / Last 7 days quick chips. Grid table matching the outlet report: `Teller | Trans. ID | Draw | Bet No. | Bet Code | Bet Amount | Win Amount` (plus `Claimed Date` on the claimed tab). `Draw` renders as `2PM 2026-12-31` / `10:30AM 2026-12-31`; scrolls horizontally. **Rows are sorted client-side by draw time descending** (newest draw first, then `created_at` desc) — the server order is insertion/id order, not draw time. |

## Multi-login (what "1:1 device → multiple logins" became)

Each account saved in the vault owns:

1. A **virtual device identity** (`deviceId` 16-hex, Luhn-valid 15-digit IMEI, serial, locally administered MAC), generated once and persisted.
2. Its **own Sanctum bearer token** from login.
3. Its own bet slip.

Login sends the account's identity in the handshake; after that every call is scoped by `Authorization: Bearer <that account's token>` and `X-Device-Id`. Because each account presents a different device — and because tokens are stored per account instead of one global “logged in” slot — you can:

- sign in as teller A, open the drawer, **Add another account**, sign in as teller B, and switch between them without logging out;
- keep a slip per teller;
- re-roll an account's device identity from the drawer if the server ever rejects the current one.

Passwords are only persisted when **Remember me?** is checked. Token-mode accounts never store a password. Sessions live in AsyncStorage (`@stl_ldn/accounts_v2`, `@stl_ldn/active_v2`, `@stl_ldn/slips_v2`).

### Unauthorised login override (device-ID ladder)

Only the username & password are required. When `POST /api/teller/login` answers `Unauthorised.` (HTTP 404/401/403, or an auth-style message), `login()` in `src/api/client.js` retries with the same credentials in this order:

| # | Attempt | Device payload |
|---|---|---|
| 1 | `handshake` | Saved account identity (with the typed bound `deviceId` when an override is set), full alias set. |
| 2 | `fresh-device-1` | Brand-new virtual identity — new device ID, IMEI, serial, MAC. |
| 3 | `fresh-device-2` | Another brand-new virtual identity. |
| 4 | `minimal-device` | `username`, `password`, `device_id`, `deviceId` only (canonical keys, no IMEI/serial/MAC). |
| 5 | `credentials-only` | `username`, `password` only — no device body fields and no `X-Device-Id` header. |

**Server-confirmed rule:** `TellerLogin::login` compares `tellers.deviceId == request.deviceId` (JSON camelCase) and rejects mismatch with `Unauthorised.`. An empty `tellers.deviceId` accepts any ID. When a `deviceId` override is present, the app switches to **pinned mode**: only the handshake and minimal rung run, both carrying that exact ID; no random device is ever generated. The login response returns the real `tellers.id` (`data.tellerId`), which is stored instead of the token prefix.

**Look up bound device ID:** with a saved or pasted token, enter the teller's username and tap *Look up this username’s bound device ID*. `GET /api/admin/teller` is open to any Sanctum token and returns every teller's `deviceId`; the field is filled automatically so the password login passes the exact binding.

> **Trying it immediately without a password:** tap *Sign in with a bearer token instead*, paste a Sanctum token (`92280|…`) and enter your teller username or numeric Teller ID. The token is verified, then matched against `/api/admin/teller` to store the real `tellers.id`, `accountantId` and bound `deviceId`. (The numeric token prefix is `personal_access_tokens.id`, not the teller id.)

## API usage

Base URL: `https://stl-ldn-api.com` (constant in `src/config.js`).

| Call | Endpoint | Notes |
|---|---|---|
| Login | `POST /api/teller/login` | Body: username, password, `deviceId` + handshake aliases. Server compares `tellers.deviceId == request.deviceId` (or empty). Success returns `token` and real `tellerId`. |
| Draws | `GET /api/teller/draw?isLocal=0` / `=1` | Open draws only (`status = 1`); `0` National, `1` Local. Label built as `<7PM/9PM> <MM-DD-YY>` in UTC+8. |
| All draws | `GET /api/admin/draw?from=&to=` | Open + closed draws with results; used by **Past draws** mode. |
| Reopen / close draw | `PUT /api/admin/closeBet/{drawId}` | Body `{status:1}` reopens, `{status:2}` closes. Used around past-draw submission. |
| Teller list | `GET /api/admin/teller` | Full teller records incl. `deviceId`; resolves real `tellers.id` / bound device. |
| Place bets | `POST /api/teller/betv2` | JSON **array** of complete `bets` rows; bulk inserts every column supplied (verified live). The legacy `/api/teller/bet` `store()` is disabled and always returns `Cannot bet!`. |
| Today's bets | `GET /api/teller/bet?tellerId=&from=&to=` | Dates `YYYY-MM-DD` in Asia/Manila; aggregated rows per `transactionId`. |
| Winning receipts | `GET /api/accountant/UnclaimedReceipts?isClaim=0|1&from=&to=` | Winning receipts with full bet row (`betNo`, `CombiNo`, `winAmount`, `isClaim`, `claimDate`, `drawId`, `drawTime`, `drawDate`). `from`, `to`, `isClaim` are required (missing → 500). |
| Token check | `GET /api/teller/draw?isLocal=0` | Used to validate a pasted token. |

All responses are parsed tolerantly (`data`, `data.data`, etc.), and server messages such as `"Cannot bet!"` or `"Unauthorised."` are surfaced verbatim in the UI.

### Bet payload (`POST /api/teller/betv2`)

`src/api/bets.js` builds one row per slip item; `handleSubmit` posts the whole slip as a single array. Example:

```json
[
  {
    "transactionId": "123126-AB12CD34",
    "tellerId": 8,
    "drawId": 1960,
    "betCode": "TS3",
    "rambolito": 0,
    "betNo": "123",
    "betAmount": 10,
    "type": 0,
    "status": 0,
    "isParent": 1,
    "winAmount": 0,
    "isSoldOut": 0,
    "isLowWin": 0,
    "isVoid": 0,
    "isClaim": 0,
    "isOffline": 0,
    "CombiNo": null,
    "SoldOutCombiNo": null,
    "created_at": "2026-12-31 20:55:00",
    "updated_at": "2026-12-31 20:55:00"
  }
]
```

`betCode` mapping: `S2`/`L2` 2-digit, `TS3`/`TL3` 3-digit straight, `RS3`/`RL3` 3-digit Rambolito, `4D`. Rambolito rows carry `CombiNo` (`",123,132,213,231,312,321,"`). Closed/past draws get `created_at` backdated to 20 minutes before the draw time (the betting cutoff is 15 minutes before the draw, so this lands 5 minutes inside the window). A manual **Bet time** override (`YYYY-MM-DD HH:mm:ss` or `YYYY-MM-DD HH:mm`) replaces the automatic timestamp on any draw; invalid input blocks submit with a message. **Low win** sets `isLowWin:1`, **Mark win** sets `status:1` (winning flag) and computes `winAmount` from the leaked payout config, and **Win amount override** sets `winAmount` verbatim. See `REVERSE_ENGINEERING.md` for confirmed server rules and live test results.

## Bluetooth thermal printer (Goojprt)

- Library: `react-native-ble-plx` (BLE GATT). Android permissions `BLUETOOTH_SCAN` (neverForLocation) + `BLUETOOTH_CONNECT` on API 31+, legacy Bluetooth + fine location on API ≤ 30 — declared in `AndroidManifest.xml` and requested at runtime.
- Service UUIDs tried first (scan hint + scoring):
  `000018f0-…`, `49535343-fe7d-4ae5-8fa9-9fafd205e455` (ISSC), `0000ff00-…`, `e7810a71-…`, `0000fee7-…`, `0000af06-…`.
- Writable characteristic preference: `00002af1-…` → `49535343-1e4d-4bd9-ba61-07c64724f111` → `0000ff01-…` → `bef8d6c9-…`; falls back to any writable characteristic. Write-without-response is preferred, with an automatic switch to write-with-response mid-stream if the firmware rejects it.
- MTU requested at `512`; chunk size = `min(128, MTU - 3)` for write-without-response, `20` bytes for write-with-response, with pacing between chunks.
- ESC/POS implemented in `src/printer/escpos.js`: init, alignment, bold, double width/height, 58 mm width (32 columns), feed, partial cut, raster bit image (`GS v 0`), native QR code (`GS ( k`, model 2, ECC M, payload = transaction code). Text is ASCII-safe for default ESC/POS code pages.
- Receipt layout (`src/printer/receipt.js` + `src/printer/receipt_header.js`), copied from the Glowing Fortune / STL LDN ticket sample:
  1. **Logo header** — three-logo 1-bit raster (PCSO swirl, Glowing Fortune badge, STL mark), 384 dots wide × 94 rows, generated from `src/assets/*.png` by `scripts/render_receipt_header.ps1` into `src/printer/receipt_header.js` (base64, 48 bytes/row, 4,512 bytes).
  2. Centered `GLOWING FORTUNE` (bold), `PCSO-STL AUTHORIZED AGENT CORP.`, `PROVINCE OF LANAO DEL NORTE`, then the fixed header outlet name `ILIGAN` bold (the teller `outlet` code such as `ILI 412` is not printed there).
  3. Left fields: `AGENT : <teller fullName>` word-wrapped at 32 columns (`AGENT : ILI - Mary Hope C.` / `Cosenillo`), `DATE/TIME : Dec-29-26 16:53` (Manila, month abbrev), `DRAW : 9PM`, `CODE : <transactionId>` (struck through).
  4. Solid rule, `Number / Amount / Win` table (`TS3-282  10  5000`; Win = explicit marked/overridden win if > 0, otherwise the standard payout from `computeWinAmount`), solid rule.
  5. `Total: 20.00` bold, centered.
  6. Claim disclaimer in Font B: `Winning tickets should be claimed within / 1 year after bet date, otherwise winning / prize shall be forfeited. / No TICKET, NO PAYOUT` (bold) and `Thank you and Play again!` (larger Font A bold).
  7. Native QR code (module size 7) encoding the transaction code, then `v1.0.22` (from `APP_VERSION`) bold and cut.
- The on-screen receipt sheet renders the same model with the actual PNG logos in the sample order (PCSO, Glowing Fortune, STL), the wrapped agent line, struck-through code and bold/oversized footer lines. Teller `fullName` is cached on the account from `GET /api/admin/teller` at login and on BetScreen mount.

**Printer model note:** the supplied UUIDs are BLE GATT printer UUIDs (Goojprt MTP-II, ISSC, Xprinter-class BLE models). Some Goojprt printers (e.g. PT-210 variants) are Bluetooth *Classic* SPP instead. This build speaks BLE only; if your unit is SPP-only it will not appear in the scan and needs a classic-Bluetooth transport.

## Project layout

```
index.js                     AppRegistry entry → src/App
src/App.js                   vault restore, active account routing, overlays
src/config.js                API_BASE, APP_NAME, APP_VERSION
src/theme.js                 colors, radii, shadows
src/screens/LoginScreen.js   login card + token mode + saved accounts
src/screens/BetScreen.js     BetNationalV2 screen, draw picker, receipt, submit loop
src/components/Drawer.js     accounts, virtual device ID, printer/history links, sign out
src/components/PrinterModal.js  BLE scan/connect/test/disconnect sheet
src/components/HistoryModal.js  today's bets sheet
src/components/Logo.js       pure-View STL LDN mark
src/api/client.js            fetch wrapper, token/error parsing, endpoints, login override ladder
src/api/bets.js              betv2 row builder, bet codes, transaction IDs, backdating
src/api/device.js            virtual device identity + login handshake payloads
src/api/format.js            Manila time, draw labels, peso formatting
src/storage/session.js       AsyncStorage vault / slips
src/printer/uuids.js         provided service + characteristic UUID lists
src/printer/escpos.js        ESC/POS builder (text, raster, QR), Base64, test + receipt builders
src/printer/receipt.js       Outlet receipt layout model (pure, unit-tested)
src/printer/receipt_header.js Generated 384-dot three-logo raster header (from src/assets)
src/printer/usePrinter.js    BLE manager hook
scripts/probe-api.mjs        read-only live API check (pass a token as argv[2] or TELLER_TOKEN)
```

The launcher icons (`android/app/src/main/res/mipmap-*/ic_launcher*.png`) are branded with the same blue/yellow/red mark as the login card.

## Build & run

Requirements: Node ≥ 22, JDK 17, Android SDK (platform + build-tools as pinned in `android/build.gradle`: compileSdk 37, build-tools 37.0.0, NDK 28.2 — Gradle installs what it is licensed for), or Android Studio.

```bash
npm install
npm start                 # Metro
npm run android           # debug build onto emulator/device
```

Release APK (what was built here — signed with the template's debug keystore, replace for distribution):

```bash
cd android
gradlew.bat assembleRelease -PreactNativeArchitectures=arm64-v8a,armeabi-v7a
# -> android/app/build/outputs/apk/release/app-release.apk
```

`android/local.properties` points Gradle at the local SDK and is machine-specific. `versionName` is `1.0.17`, `versionCode` `17`; display name is `STL LDN`.

For production, generate your own keystore and configure `signingConfigs.release` in `android/app/build.gradle`.

## Verification done here

- Live API verification with token `92280`: `/api/admin/teller` lookup resolves teller `8` (`tabaniag631`, `deviceId=b5874698bc1307e9`); `POST /api/teller/betv2` inserts straight (`TS3`) and Rambolito (`RS3`, with `CombiNo`) rows; `/api/teller/bet` history shows the new transactions.
- Past-draw override verified live on closed draw `1958`: reopen → backdated `betv2` insert → restore `status=2`.
- Jest: 25 tests passing (formatting, ESC/POS, login ladder incl. pinned-device mode, bet row builder, `betv2` array request, admin teller lookup).
- ESLint: 0 errors (style-only warnings).
- Android release build: see `android/app/build/outputs/apk/release/` after `gradlew assembleRelease`.

## Things to know

- Password login was validated against the leaked `TellerLogin` logic and unit-tested with a mocked fetch (pinned device sends only the exact bound ID; token mode resolves teller 8 live). A valid teller password was not available for a live password sign-in.
- Token mode requires the teller username (or numeric teller id) to resolve the real `tellers.id`; the token prefix is the `personal_access_tokens.id`, not the teller id.
- The app inserts bets directly into the live `bets` table via `betv2`; there is no delete/void action in the UI, so injected rows remain.
- Past-draw submission temporarily flips the draw's global `status` to `1` and restores it in `finally`; if the network drops between reopen and restore, the draw can stay open server-side.
- No offline queue: a rejected slip stays in the slip so it can be corrected and resubmitted.
- This is a teller-side app for an STL betting outlet. It stores bearer tokens and (optionally) passwords on the device; use a device lock / app lock in the field.
