<p align="center"><img src="docs/logo.png" width="128" alt="vacs mini logo"></p>

# vacs mini

A small, frameless, always-on-top panel (300×118 px by default) for controlling [vacs](https://vacs.network)
through its [Remote Control API](https://docs.vacs.network/advanced/remote-api/). Audio still runs through the
vacs desktop app — vacs mini is only a remote.

**Download:** [`vacs-mini.exe` from the latest release](https://github.com/ThaweK/minivacs/releases/latest)
(Windows 10/11 x64, single file; WebView2 ships with Windows).

Unofficial tool, not affiliated with the vacs project; it only uses the public Remote Control API.
Stack: Tauri v2 (Rust + WebView2), UI in plain HTML/JS (`ui/`). No Node, no bundler.

## Quick start

1. **Enable Remote Control in vacs (localhost only).** vacs → *Settings → Advanced* → tick **Enable Remote Control**
   and set the listen address to **`127.0.0.1:9600`**. Keep it on `127.0.0.1`: the API has no authentication
   and no encryption, so it must not be reachable from the network.
2. **Check that vacs is listening.** Open <http://127.0.0.1:9600> in a browser — vacs serves its web UI there.
   (The vacs log also shows `Remote control server listening on …`.)
3. **Run `vacs-mini.exe`.** It connects to `ws://127.0.0.1:9600/ws` on its own and keeps reconnecting every 2 s,
   so the start order does not matter. The dot in the title bar turns green once vacs is connected to the network.
   A different address/port can be set in vacs mini → ⚙ → *vacs address*.
4. **Add tiles.** ⚙ → *+ Add tile* → pick a station (suggestions come from vacs, your vacs profile and the Polish
   dataset) → *Save*. Or take a ready-made config (below) and save it next to the exe as `vacs-mini.json`.

## Ready-made config for Poland (EPWW)

[`vacs-mini.epww.json`](vacs-mini.epww.json) has a layout for every EPWW position; the right one is picked on login.
Built from the vacs EP profiles and station top-down chains, plus the EPWW sectorisation (AIP ENR 2.1).

| You are | Tiles |
|---|---|
| DEL | FMP, GND, TWR, departure APP (e.g. `DEP N` / `DEP S` at EPWA, `DEP W` / `DEP E` at EPKK) |
| GND | DEL, TWR; *MORE*: FMP, departure APP |
| TWR | DEL, GND, FIN, APP, DEP; *MORE*: ACC over the airport, local FIS, FMP. Towers without APP (EPLB, EPSC, EPSY): ACC tile |
| APP | towers below you, the other sectors of your unit (FIN, N / S…), ACC above; *ACC* (sectors around the TMA), *TMA* (staffed approach units nearby), *FIS* |
| ACC (any sector set) | *ACC*: neighbour sectors at each level you own, *APP*: staffed approach units under you (or the tower, when you cover its APP), *FIR*: foreign sectors along your border, *FIS*, FMP |
| FMP, FIS, other | DEL / ACC / APP / TWR / FIS lists of who is online |

One tile / row per controller: stations covered by the same person merge, e.g. KK `APP W` + `APP E` → `APP`,
WA `DEP N` + `DEP S` → `APP UP`, WA `APP` + N + S (+ FIN) → `APP`, ACC `D L` + `D M` + `D H` → `D LMH`. `GND` shows
only while a GND is logged in (otherwise TWR has it). Owners are worked out from the vacs-data top-down chains
(`same()` / `ownedby()`), since vacs itself only says which stations are online and which are yours. Belarus and Ukraine are not in vacs-data, so the
FIR list has no stations for them. Regenerate after vacs-data changes:
`python3 tools/make_epww_config.py <path to a vacs-data checkout>`.

Windows SmartScreen may warn on first start because the exe is not code-signed (*More info → Run anyway*).

## Features

- Quick-dial tiles (any number): station `STN`, position `POS` or folder `DIR`; grey while offline.
- Click: call / answer (when that station is ringing) / hang up (or drop it from a conference). Right-click: **PRIO** call.
- Big two-line button — action on top, name below: `ANSWER` (blinking, red for PRIO), `CALLING` (shows `CANCEL`
  on hover), `END`. Incoming call during a call: ANSWER plus a small `END` for the current call.
- No call rejection — vacs does not have one (not in its own UI either); the server ignores `signaling_end_call`
  from the callee.
- Call state colours follow the P21 labels: incoming = ARR yellow, outgoing = DEP cyan, in call = OVER salmon.
- Folders: a tile showing `▸ online/total` that opens a station list in its own window next to the panel (it may
  extend outside the panel). A folder takes the most urgent state of its stations (ringing / PRIO / in call).
  In the list: click, right-click = PRIO, `1`–`9`, `Esc` closes. Separators: `---` (thin line) and `--- text ---`.
- Tile arrangement: Auto (row or column depending on the window shape) / horizontal only / vertical only;
  **Dynamic** adds rows and columns when there is room. If labels do not fit in any grid (cut to "…"),
  Dynamic switches itself off and the plain row / column is used.
- Minimum panel size 40×80 px — grab the right or bottom edge **from inside the window**, or the corner grip.
  The native frame just outside the edge (Windows sizing) stops at about 116 px wide (minimum for windows with a
  caption style; tao keeps that style on frameless windows too). In a narrow panel the title bar hides `TOP` and
  the dot; ⚙ and ✕ stay.
- Layouts switched automatically on login, with logical conditions — see below.
- ID suggestions in the settings: own station, online in vacs, your vacs profile (with the key label), Polish
  dataset (`ui/vacs-ids-ep.js`, generated from vacs-data — regenerate when the dataset changes).
- Your labels win over station IDs (the ID is shortened first); IDs can be hidden ("Show station IDs…").
- Search (🔍 next to the action button, 1/4 of its width; under it in a very narrow vertical panel, or `/` /
  `Ctrl+F`): a list in the folder style with every station vacs reports online (except your own), filtered as you
  type by station ID and the key label from your vacs profile (`kk twr`, `wa n`). `Enter` calls the first row,
  right-click = PRIO, `Esc` closes.
- Keys (window focused): `Enter` / `Space` answer / hang up, `Esc` closes the list or ends the current call while
  another one is ringing, `1`–`9` tiles (`Shift` = PRIO), `/` search.
- Window position and size are stored in `vacs-mini.json`.

## Config file `vacs-mini.json`

Lives **next to the exe** (portable); if that folder is read-only, in `%APPDATA%\pl.p21.vacsmini\`.
The path is shown in the settings (*Config file*). The file can be edited by hand and loaded with **Reload file**.
Example with Polish stations: [`vacs-mini.example.json`](vacs-mini.example.json).

Global: vacs address, call source station, `list` (folder list size), `tiles`, `window`, always-on-top.
Layouts (`layouts`) hold **only** the structure of tiles / folders / stations.

### Layouts and conditions

- Layouts are checked top to bottom; the **first one whose condition is true** wins. A layout without a condition
  is the fallback. *Mode → Always: X* in the settings forces a layout.
- Every tile (`show if …`) and every folder line (`… if <condition>`) can have a condition too.
  A separator hides itself when all lines below it are hidden.

| Function | Meaning | Example |
|---|---|---|
| `pos(...)` | my logged-in callsign | `pos(EPWW_*_CTR)` |
| `profile(...)` | my vacs profile | `profile(ACC_EPWW)` |
| `covers(...)` | a station I currently own (top-down included) | `covers(EPWA_TWR)` |
| `online(...)` | station online (anyone) | `online(EPKK_TMA_*)` |
| `posonline(...)` | callsign logged in (anyone) | `posonline(EPKK_APP)` |
| `cid(...)` | my VATSIM CID | `cid(1234567)` |
| `same(...)` | all these stations are online and covered by one controller | `same(EPKK_TMA_W, EPKK_TMA_E)` |
| `ownedby(S, ...)` | station S is covered by one of these positions | `ownedby(EPWA_TMA_N, *_CTR)` |
| `connected` | connected to the vacs network | |

Several IDs in one function = any of them; `*` and `?` are wildcards (case-insensitive).
Gates: `and` / `&&`, `or` / `||`, `not` / `!`, brackets; precedence `not` > `and` > `or`.

```
pos(EPWA_*APP) and not covers(EPWA_TWR)          # EPWA_APP, EPWA_N_APP, … without top-down on TWR
(profile(ACC_EPWW) or pos(EPWW_*)) and online(EPKK_*)
EPWA_GND Okecie GND if online(EPWA_GND)           # folder line only while GND is online
--- Gdansk --- if pos(EPWW_*)                     # section only for ACC
```

Note: `pos(EPWA_*_APP)` does **not** match `EPWA_APP` (it needs something between the underscores) —
use `pos(EPWA_*APP)` or `pos(EPWA_APP, EPWA_*_APP)`. The settings show live whether a layout condition is true
right now, plus your position / profile / owned stations; an invalid condition blocks saving.
The full reference is in the app: ⚙ → *Conditions help*.

## Building (Windows)

Once: [rustup](https://rustup.rs) with the `stable-msvc` toolchain and the MSVC Build Tools (VS 2019/2022+).

```bat
cd src-tauri
cargo build --release --features tauri/custom-protocol
```

Output: `src-tauri\target\release\vacs-mini.exe` (a few MB). With [tauri-cli](https://v2.tauri.app/reference/cli/)
you can also use `cargo tauri build --no-bundle` or `cargo tauri dev` (UI hot reload).

The logo and app icons are generated by `python3 tools/make_logo.py` (Pillow).

### Running the UI from source in a browser

The UI also runs in a normal browser against a local vacs — handy for working on it without building:

```bat
cd ui
python -m http.server 8000
```

Open <http://localhost:8000/?addr=127.0.0.1:9600>. In the browser there is no always-on-top, no separate
windows and no config file (settings live in browser storage); `?addr=host:port` overrides the vacs address.

## Known limitations / to verify against live vacs

- `invitedTargets` is an array of CallTarget, `joinedParticipants` an object `{ clientId: CallTarget }` (as in the vacs
  client source); both are read either way. The log in the settings shows raw payloads (*Copy log*).
- Call source station: auto = `defaultCallSources[0]`, then the own station; on `invalid-argument` it retries
  without `stationId`.
- A call already in progress when vacs mini starts is not shown (call state is only in the unstable `store:sync`).
- No PTT and no mute — the API does not expose them.
- The vacs API makes no backward-compatibility promises.

## Licence notes

`ui/vacs-ids-ep.js` and `vacs-mini.epww.json` are derived from the vacs-data dataset and are licensed under
CC BY-NC-SA 4.0 — see [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
