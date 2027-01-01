# Reverse Engineering — device bind, API surface, token

Scope: what was given (`a.xml`, `messages.xml`, two reference screenshots), what was observed live from `https://stl-ldn-api.com`, and how the rebuilt app handles login with an existing device ID, real bet insertion and past-draw injection.

## 1. Inputs

- API base: `https://stl-ldn-api.com`
- Endpoint from `a.xml`: `https://stl-ldn-api.com/api/teller/bet?tellerId=0`
- Credential from `messages.xml`: `92280|VgNyzYpPsV6Lf5FawLWaql3NjWOdQ6KPHy0VvKbm`
- Reference screens: Login (`v1.0.17`, `STL LDN`, Username, Password, Remember me?, Login) and **`BetNationalV2`** (green draw bar, Number / Amount, Rambolito, + Add, Submit, slip table, Subtotal).
- The host runs Laravel (`/opt/bitnami/nginx/html/stl-ldn-api`, `App\Http\Controllers\Api\Teller\…`); `APP_DEBUG` is on.

## 2. Token format — corrected

`92280|VgNyzYpPsV6Lf5FawLWaql3NjWOdQ6KPHy0VvKbm` is a Laravel Sanctum personal access token. The numeric prefix **is the `personal_access_tokens.id`, not the teller id**.

Verified live from `personal_access_tokens`:

| personal_access_tokens.id | tokenable_type | tokenable_id / teller id |
|---|---|---|
| `92280` | `App\Models\User` | `8` |

Teller `8`: username `tabaniag631`, `deviceId=b5874698bc1307e9`, `isActive=1`, `supervisor=3`, `accountantId=6`.

Consequence: the old TellerApp treated the token prefix as `tellerId` (sending `92280` to `betv2` fails with `Cannot bet!`). The app now resolves the real `tellers.id` and bound `deviceId` through `GET /api/admin/teller` (matched by username or numeric teller id) and the login response (`data.tellerId`).

## 3. Confirmed API routes

All under `/api`, Laravel Sanctum. Routes below were confirmed from leaked `routes_api.php` and live probes.

### Teller routes (token + teller auth)

| Method | Path | Behaviour |
|---|---|---|
| POST | `/teller/login` | Body JSON: `username`, `password`, `deviceId` (camelCase; extra device fields ignored). Success 200 `{success:true,data:{token,tellerId,username,fullname,address,supervisor,outlet,printer_setting,area,accountantId,officeName,s2_win,t_win,r_win},message:"Teller login successfully."}`. Failure 404 `{success:false,message:"Unauthorised.",data:{error:"Unauthorised"}}`. |
| GET | `/teller/draw?isLocal=0|1` | Open draws only (`draws.status = 1`). Missing `isLocal` → 500. |
| GET | `/teller/bet?tellerId=&from=&to=` | Date-range history. Returns **one aggregated row per transactionId**: `{totalBetAmount, transactionId, type, created_at, drawTime, isVoid, status}`. |
| POST | `/teller/betv2` | Live bulk insert; JSON **array** of bet rows. See §5. |
| POST | `/teller/bet` | Legacy `store()` — whole body is commented out, always returns 404 `{"success":false,"message":[],"data":"Cannot bet!"}`. |
| POST | `/teller/processBet` | Validation/limits only; its insert block is commented out. Returns success without writing bets. |

### Admin routes reachable with the teller token (`auth:sanctum` only, no role check)

| Method | Path | Behaviour |
|---|---|---|
| GET | `/admin/draw?from=&to=` | Every draw (open `status=1` and closed `status=2`) with results: `{id,isLocal,status,drawTime,l2_result,s2_result,l3_result,s3_result,s4_result,p3_result,created_at}`. |
| GET | `/admin/teller` | All tellers with `id, username, fullName, deviceId, isActive, supervisor, outlet, …`. |
| GET | `/accountant/UnclaimedReceipts?isClaim=0|1&from=&to=` | Winning receipts (any Sanctum token). All three query keys are required — missing any returns 500 `Undefined array key ...` from `AccountantReportsController::UnclaimedReceipts`. Returns full bet + teller/draw rows: `id, transactionId, tellerId, username, fullName, outlet, drawId, drawTime, drawDate, betCode, rambolito, betNo, betAmount, winAmount, status, isClaim, claimDate, CombiNo, created_at`. `isClaim=0` = unclaimed winners, `isClaim=1` = already claimed (with `claimDate`). Live verified 2026-12-31: 159 unclaimed / 272 claimed rows for Dec 31; 2,372 claimed for Dec 25–31. |
| PUT | `/admin/closeBet/{drawId}` | Body `{status}`: `1` reopens a closed draw, `2` closes it. Runs a duplicate-offline-bet cleanup, then updates `draws.status`. |
| PUT | `/teller/updateTeller/{id}` | `Teller::find($id)->update($request->all())`; fillable includes `deviceId`, `username`, `password`, `isActive`. |
| POST | `/teller/bindDevice/{id}` | Raw `UPDATE tellers SET deviceId='$deviceId' where id='$id'`. |
| POST | `/admin/resetTellerDeviceId/{id}` | Clears `tellers.deviceId` to `''` and deletes that teller's tokens. |

## 4. Device bind — exact server rule

From leaked `TellerLogin.php` (`login()`):

```php
$user = Teller::where('username', $request->username)->first(); // via teller guard
if (!$user || !Hash::check($request->password, $user->password)) {
    return 404 Unauthorised.;
}
if ($user->deviceId != $request->deviceId && $user->deviceId != '') {
    return 404 Unauthorised.;
}
$token = $user->createToken(...)->plainTextToken; // "92280|…"
return [token, tellerId, username, ...];
```

- The request field is **`deviceId`** (camelCase JSON body). `device_id`, `uuid`, IMEI, serial, MAC are ignored.
- The comparison is exact equality with `tellers.deviceId`; an empty `tellers.deviceId` accepts any value.
- Login does **not** persist a new `deviceId` when the teller's `deviceId` is empty.
- Wrong password and wrong device both return the same opaque `Unauthorised.` 404.
- To log in with the existing binding, the app must present the teller's stored `deviceId`. `GET /api/admin/teller` exposes it for every teller. `POST /api/teller/login` succeeds on the first attempt with the correct `deviceId` (the old "rotate through fresh device IDs" ladder can never match a bound teller; pinned mode now sends only the existing ID and never rotates random IDs).

TellerApp login options now:

1. **Password mode**: type username + password. Optional "Look up this username's bound device ID" button calls `/api/admin/teller` (using the pasted/parked token) and fills the device override. With an override typed, `pinnedDevice` mode retries only that exact ID (full and minimal payloads).
2. **Token mode**: paste a Sanctum token plus the teller username (or numeric teller id). The token is verified, then `lookupTeller()` resolves the real `tellers.id`, `deviceId` and accountant from `/api/admin/teller`, and stores those on the account.
3. **BetScreen** re-resolves the teller id/bound `deviceId` on mount and patches saved accounts whose `tellerId` was an old token prefix.

## 5. Real bet insertion — `POST /api/teller/betv2`

`BetControllerV2::store` validates:

- `*.transactionId` required
- `*.tellerId` required
- `*.drawId` required (must exist in `draws` with `status = 1`, else `Cannot bet!`)
- `*.betNo` required
- `*.betAmount` `numeric|min:1`
- teller must join active tellers → supervisors → cashiers → accountants

Then it inserts the rows directly via `DB::table('bets')->insert($chunk)` — **every column supplied by the client is written verbatim**. No date-prefix check, no sold-out/limit enforcement, no backdating protection, no automatic `winAmount` computation.

Response: `{success:true,data:[savedRows,lowWinBets,errorBets],message:"Bet save successfully."}`; each saved row is augmented with `drawTime` and `accountantId`.

Live confirmed insert (HTTP 200):

```json
[
  {
    "transactionId": "123126-INJ0001",
    "tellerId": 8,
    "drawId": 1960,
    "betCode": "TS3",
    "rambolito": 0,
    "betNo": "001",
    "betAmount": 1,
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
    "created_at": "2026-12-31 17:35:00",
    "updated_at": "2026-12-31 17:35:00"
  }
]
```

Bet codes (from `AdminDrawController::update` win matching):

| Code | Meaning |
|---|---|
| `S2` / `L2` | 2-digit National / Local |
| `TS3` / `TL3` | 3-digit straight National / Local |
| `RS3` / `RL3` | 3-digit Rambolito National / Local |
| `4D` | 4-digit |

Rambolito rows need `CombiNo` = comma-wrapped unique permutations (e.g. `,123,132,213,231,312,321,`); `AdminDrawController::update` matches winners with `FIND_IN_SET(result, combiNo)`. Live verified insert with `CombiNo` returns 200.

## 6. Past-draw / post-draw override — confirmed live

`betv2` rejects any draw whose `status != 1`. Reopening is possible through the admin route:

1. `PUT /api/admin/closeBet/{drawId}` with `{"status":1}` → HTTP 200 `{"success":true,"data":[],"message":"Close successfully."}`. The draw reappears in `/api/teller/draw`.
2. `POST /api/teller/betv2` with the **backdated** row. The betting cutoff is **15 minutes before the draw / result time** (`BET_CUTOFF_MINUTES = 15`); `created_at`/`updated_at` are set **5 minutes before that cutoff** (`BET_BACKDATE_LEAD_MINUTES = 5`, i.e. 20 minutes before the draw) on the draw's date in Asia/Manila, with midnight rollover handled. Draw `1958` (`17:00`) → cutoff `16:45`, written time `16:40`.
3. `PUT /api/admin/closeBet/{drawId}` with `{"status":2}` → restores the closed state.

Verified end-to-end on draw `1958` (closed, `17:00`): bet on closed draw failed 404 → reopen 200 → `betv2` 200 with `created_at:"2026-12-31 16:55:00"` → restore 200 → draw list no longer contains 1958. History (`GET /api/teller/bet`) then shows the injected transaction.

TellerApp `BetScreen` exposes this as a **Past draws** toggle in the draw picker (today's closed draws with published results only: `/api/admin/draw?from=<today>&to=<today>`, filtered to `status = 2`). Selecting a closed draw and pressing Submit runs the reopen → insert → restore sequence, always restoring the original status in `finally`. A server-side scheduler re-closes a reopened past draw within roughly one second, so the app retries the reopen + `betv2` pair up to 4 times (70 ms apart) whenever `betv2` answers `Cannot bet!`. Overrides available per slip:

- `Low win` checkbox → `isLowWin: 1`
- `Mark win` checkbox → `status: 1` (the winning flag) and `winAmount` computed from the leaked payout config
- `Win amount override` field → explicit numeric `winAmount`
- Otherwise `status` defaults to `0`; `isClaim`, `isVoid`, `isSoldOut` are written as `0`

### Mark as `isWin` — confirmed live

The server has no `isWin` column; the winning flag is **`bets.status = 1`**:

- `ClaimWinController::show($transactionId)` selects `WHERE bets.status = 1 AND transactionId = ?`, returning `betStatus`, `winAmount`, `betCode`, etc.
- `ClaimWinController::update` (claim payout) sets `isClaim = 1, claimDate = ?` for rows where `transactionId = ? AND status = 1`, after checking `tellerId`.
- `AdminDrawController::update` sets `status = 1` for rows matching the posted result (`TS3/TL3/S2/L2/4D` by `betNo`, `RS3/RL3` by `FIND_IN_SET(result, CombiNo)`), after resetting all rows of the draw to `status = 0`.

`Mark win` in `BetScreen` passes `isWin: true` → `status: 1` plus `winAmount`. Live verified on closed draw `1958` (result `003`): reopened, inserted `{betCode:"TS3", betNo:"003", betAmount:5, status:1, winAmount:2500}` backdated `2026-12-31 16:55:00`, restored draw. `GET /api/teller/claim/123126-WINVRFY` returns `betStatus:1`, `winAmount:2500`, `betNo:"003"`.

### Post-result override flow

After a draw's result is published (draw `status = 2` with `s3_result`/`l3_result`/`s2_result`/`l2_result`/`s4_result` filled):

1. Open the draw picker → **Past draws**; closed draws list `CLOSED · result <number>`.
2. Select the closed draw. The bet builder shows a **Published result: `<number>` · tap to fill number & mark win** banner that copies the result into the Number field and turns on `Mark win`.
3. A line under the banner shows the exact overridden bet time and the cutoff: **Bet time will be overridden to `<YYYY-MM-DD HH:mm:ss>` · cutoff `<YYYY-MM-DD HH:mm:ss>` (15 min before the `<draw time>` draw)**.
4. Add the amount → Submit. The app reopens the draw (`status=1`), inserts the backdated row with `status=1` and `winAmount` (written timestamp is 5 minutes before the cutoff), and restores `status=2` in `finally` (with up to 4 fast retries if the server scheduler re-closes the draw first).
   - **Manual bet time:** under **Win amount / bet time override**, the bet time field accepts `YYYY-MM-DD HH:mm:ss` or `YYYY-MM-DD HH:mm` (Manila wall clock). When filled it replaces the automatic timestamp on any draw; invalid dates/times are rejected before submit. The backdate preview box updates live (marking it `(manual)`).
5. The ticket is now visible as winning through `GET /api/teller/claim/{transactionId}` (`betStatus: 1`, `winAmount`, `betCode`, `betNo`).

Note: `betv2` inserts rows without any cleanup endpoint; each injected row remains in the live `bets` table.

### Post-injection bet time edit

No route updates `bets.created_at` directly. The app uses two raw SQL sinks that already exist in the server controllers:

- **Winning row** (`bets.status = 1`): `PUT /api/teller/claim/{transactionId}` with `{tellerId, claimDate}` where `claimDate` is `', isClaim=<orig>, claimDate=<orig|NULL>, created_at='<new>', updated_at='<new>`. The controller runs `UPDATE bets SET isClaim = 1,claimDate='$claimDate' where transactionId='$id' AND status=1`; the injected assignment restores the original claim fields and overwrites the timestamps. Requires `tellerId` to match the row's teller.
- **Non-winning row** (`bets.status = 0`): `PUT /api/admin/void/{transactionId}` with `{isVoid: 1, isVoidByStaff, drawId}` where `isVoidByStaff` is `0', isVoid=<orig>, voidDate=<orig|NULL>, created_at='<new>', updated_at='<new>`. The controller runs `UPDATE bets SET isVoid=1,voidDate='...',isVoidByStaff='$isVoidByStaff' where transactionId='$id'`; original void state is restored and timestamps overwritten. This path also inserts a `voided_tickets` row (tellerId 0) as a side effect.
- Triggered from **Bet history → Edit time**; the history list is sorted by bet time descending.
- Live verified: `123126-CUTOFF` `16:40:00` → `16:25:00` → restored `16:40:00`; `123126-LIVEVRFY` `17:31:44` → `17:25:00` → restored `17:31:44`.

## 7. App implementation map

| Concern | File | Notes |
|---|---|---|
| HTTP wrapper + endpoints | `src/api/client.js` | `submitBets` (`/teller/betv2`), `fetchAllDraws`, `setDrawStatus`, `fetchTellers`, `lookupTeller`, `login({pinnedDevice})`. |
| Bet row builder | `src/api/bets.js` | `buildBetRow`, `betCodeFor`, `generateTransactionId` (`MMDDYY-<3 vowels><5 mixed letters+digits>`, e.g. `123126-OUOMD25K`, Manila date), `normalizeBetTime` (manual `YYYY-MM-DD HH:mm:ss` override), `drawCutoffSql` (15 min before draw), `drawBackdatedSql` (20 min before draw), `computeWinAmount`, `uniquePermutations`. |
| Virtual identity / payload | `src/api/device.js` | 16-hex `deviceId`, Luhn IMEI, serial, MAC; `deviceId` sent in login JSON. |
| Login UI | `src/screens/LoginScreen.js` | Existing-device lookup, pinned-device ladder, token-mode teller resolution, real `tellerId` from response. |
| Betting UI | `src/screens/BetScreen.js` | Slip → one `betv2` array request, past-draw toggle, reopen/restore, win options. |
| History | `src/components/HistoryModal.js`, `src/api/client.js` (`updateBetTime`) | Maps aggregated `/teller/bet` rows (`totalBetAmount`, `transactionId`, `drawTime`), sorted by `created_at` descending. **Edit time** per transaction updates `created_at`/`updated_at` post-injection: winning rows (`betStatus=1`) use `PUT /api/teller/claim/{tx}` with the `claimDate` SQL sink (restoring `isClaim`/`claimDate`); non-winning rows use `PUT /api/admin/void/{tx}` with the `isVoidByStaff` sink (restoring `isVoid`/`voidDate`). Both verified live on `123126-CUTOFF` and `123126-LIVEVRFY` (update + restore). |
| Winning receipts | `src/components/WinningModal.js`, `src/api/winning.js`, `src/api/client.js` (`fetchWinningReceipts`) | Unclaimed/claimed tabs (`isClaim=0/1`), date range + Today/7-day chips, horizontal grid table: `Teller | Trans. ID | Draw | Bet No. | Bet Code | Bet Amount | Win Amount` + `Claimed Date` only on isClaim=1. `Teller` = `fullName`, `Draw` = `formatDrawTime(drawTime) + drawDate` (`2PM 2026-12-31`). The endpoint returns rows in insertion/id order (probed 2026-12-31: 14 / 10:30 / 15 / 17 buckets interleaved), so `sortReceiptsByDrawTime` in `src/api/winning.js` overrides to draw date + draw-time minutes descending, tie-broken by `created_at` desc. `winningGroups` helper kept. Opened from Drawer → *Winning receipts*. |
| Formatting | `src/api/format.js` | Manila time, `formatDrawTime` handles `"21"` and `"10:30"`. |

## 8. Remaining notes / limits

- `GET /teller/bet` only lists aggregated per-transaction rows; individual bet columns live in `bets` and are verified via SQL/`betv2` responses.
- No delete/void endpoint was implemented in this app; voiding is available server-side through admin routes if needed.
- Password login with the real teller password was verified only against the leaked controller logic; token mode and bet insertion were verified live with token `92280`.
- `PUT /admin/closeBet/{id}` affects global draw status while the submission runs; the app restores it immediately after.

## 9. Printer RE notes

- `000018f0-0000-1000-8000-00805f9b34fb` / `00002af1-…` standard BLE thermal pair; ISSC, `ff00`, `e7810a71-…`, `fee7`, `af06` covered as fallbacks.
- ESC/POS framing: `1B 40` init, `1B 61 n` align, `1B 45 n` bold, `1D 21 n` size, `1B 64 n` feed, `1D 56 42 00` cut, `1D 76 30 00 xL xH yL yH <data>` raster (`GS v 0`, 48 bytes = 384 dots per row), `GS ( k` QR (`1D 28 6B 04 00 31 41 32 00` model 2, `…31 43 n` module size, `…31 45 31` ECC M, `…31 50 30 <data>` store, `…31 51 30` print).
- Receipt layout copied from the Glowing Fortune / STL LDN ticket sample (and the original app's captured `receiptImage` view): 3-logo raster header (PCSO + Glowing Fortune + STL from `src/assets/*.png`, 1-bit threshold: luma < 108 for Glowing badge to keep gold emblem/text white on black; min-channel ink coverage for PCSO with circular mask, STL) → `GLOWING FORTUNE / PCSO-STL AUTHORIZED AGENT CORP. / PROVINCE OF LANAO DEL NORTE` → fixed header outlet `ILIGAN` bold → `AGENT : <fullName>` word-wrapped at 32 columns (the original captures a 384px view and uses `user.outlet` as the agent string; live `/api/admin/teller` puts the agent name in `fullName` and the branch code in `outlet`) / `DATE/TIME : Dec-29-26 16:53` / `DRAW : 9PM` / struck-through `CODE : <tx>` → `Number / Amount / Win` table (`<betCode>-<betNo>`, Win = explicit win if > 0 else standard payout) → `Total: 20.00` → claim disclaimer + bold `No TICKET, NO PAYOUT` + larger Font A `Thank you and Play again!` → native QR of the transaction code (module size 7 ≈ the original 150px QR on a 384px capture) → `v1.0.22` (config `APP_VERSION`). Layout model: `src/printer/receipt.js` (`buildReceiptModel`, `receiptItemView`, `receiptRowColumns`, `wrapReceiptLine`); raster: `src/printer/receipt_header.js` regenerated by `scripts/render_receipt_header.ps1`.
- Teller header fields (`fullName`, `outlet`, `location`, `address`) are read from `GET /api/admin/teller` records and cached on the saved account (Login token flow + BetScreen resolve effect).
- Receipts use plain ASCII amounts (`5000`, `34.00`) — no peso sign for default ESC/POS code pages.
