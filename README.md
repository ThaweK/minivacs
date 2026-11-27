# vacs mini

**Pobierz:** [`vacs-mini.exe` z najnowszego wydania](https://github.com/ThaweK/minivacs/releases/latest)
(Windows 10/11 x64, pojedynczy plik, WebView2 jest w systemie).

Mały panel (domyślnie 300×118 px, bez ramki, zawsze na wierzchu) do sterowania [vacs](https://vacs.network) przez
[Remote Control API](https://docs.vacs.network/advanced/remote-api/). Dźwięk dalej idzie przez desktopowe vacs —
vacs mini to tylko pilot.

Nieoficjalne narzędzie — niezwiązane z projektem vacs; korzysta wyłącznie z jego publicznego Remote Control API.

Stos: Tauri v2 (Rust + WebView2), UI w czystym HTML/JS (`ui/`). Bez Node, bez bundlera.

## Funkcje

- Kafelki szybkiego wybierania (dowolna liczba): stacja `STN`, pozycja `POS` albo folder `DIR`; szare, gdy offline.
- Klik: dzwoń / odbierz (gdy ta stacja dzwoni) / rozłącz (albo usuń z konferencji). Prawy klik: połączenie **PRIO**.
- Duży przycisk w dwóch liniach — słowo na górze, nazwa pod spodem: `ANSWER` (miga, czerwony dla PRIO),
  `CALLING` (po najechaniu `CANCEL`), `END`. Gdy ktoś dzwoni w trakcie rozmowy: ANSWER + mały `END` dla bieżącej.
- Brak odrzucania połączeń — vacs go nie ma (także w oficjalnym UI); `signaling_end_call` od odbiorcy serwer ignoruje.
- Folder: przycisk `▸ online/wszystkie`, lista stacji w osobnym oknie z boku panelu (może wychodzić poza okno).
  Folder przejmuje najpilniejszy stan swoich stacji (dzwoni / PRIO / rozmowa). W liście: klik, prawy klik = PRIO,
  `1`–`9`, `Esc` zamyka. Separatory: `---` (cienka linia) i `--- tekst ---`.
- Kafelki: Auto (rząd albo kolumna zależnie od kształtu okna) / tylko poziomo / tylko pionowo; opcja **Dynamic**
  dokłada kolumny i rzędy, gdy jest miejsce (siatka dobierana do rozmiaru okna). Jeśli w żadnej siatce etykiety
  się nie mieszczą (ucięte do „…”), Dynamic sam się wyłącza i zostaje zwykły rząd / kolumna.
- Minimalny rozmiar panelu: 40×80 px — chwytając **od środka okna** prawą lub dolną krawędź albo uchwyt w rogu.
  Systemowa ramka tuż za krawędzią (przeciąganie przez Windows) kończy się na ok. 116 px szerokości (minimum okien
  z paskiem tytułu; tao zostawia ten styl także w oknach bez ramki). Przy wąskim oknie pasek tytułu chowa `TOP`
  i kropkę, ⚙ i ✕ zostają.
- Układy (layouts) przełączane automatycznie po zalogowaniu, z warunkami logicznymi — patrz niżej.
- Podpowiedzi ID w ustawieniach: własna stacja, online z vacs, profil vacs (z nazwą klawisza), polski dataset
  (`ui/vacs-ids-ep.js`, wygenerowany z vacs-data — odświeżyć, gdy dataset się zmieni).
- Etykiety użytkownika mają pierwszeństwo przed ID (ID skraca się pierwsze); ID można ukryć („Show station IDs…”).
- Klawisze (fokus w oknie): `Enter`/`Spacja` odbierz/rozłącz, `Esc` zamyka listę albo kończy bieżącą rozmowę
  przy połączeniu w trakcie, `1`–`9` kafelki (`Shift` = PRIO).
- Zmiana rozmiaru krawędziami albo uchwytem w rogu; pozycja i rozmiar okna zapisują się w `vacs-mini.json`.

## Plik konfiguracyjny `vacs-mini.json`

Leży **obok exe** (wersja portable); jeśli folder jest tylko do odczytu — w `%APPDATA%\pl.p21.vacsmini\`.
Ścieżka jest widoczna w ustawieniach (sekcja *Config file*). Plik można edytować ręcznie i wczytać przyciskiem
**Reload file**. Przy pierwszym uruchomieniu stare ustawienia przenoszą się do układu „Default”.
Przykład z polskimi stacjami: [`vacs-mini.example.json`](vacs-mini.example.json) (skopiuj obok exe jako `vacs-mini.json`).

Globalne: adres vacs, stacja źródłowa, `list` (wymiary listy folderu), `tiles`, `window`, always-on-top.
Układy (`layouts`) zawierają **tylko** strukturę kafelków / folderów / stacji.

### Układy i warunki

- Układy sprawdzane są po kolei; wygrywa **pierwszy, którego warunek jest prawdziwy**. Układ bez warunku
  to zapasowy (fallback). Tryb „Always: X” w ustawieniach wymusza układ ręcznie.
- Warunek może mieć też każdy kafelek (`show if …`) i każda linia folderu (`… if <warunek>`).
  Separator chowa się, gdy wszystkie linie pod nim są ukryte.

| Funkcja | Znaczenie | Przykład |
|---|---|---|
| `pos(...)` | mój zalogowany callsign | `pos(EPWW_*_CTR)` |
| `profile(...)` | mój profil vacs | `profile(ACC_EPWW)` |
| `covers(...)` | stacja, którą teraz obsługuję (także top-down) | `covers(EPWA_TWR)` |
| `online(...)` | stacja online (ktokolwiek) | `online(EPKK_TMA_*)` |
| `posonline(...)` | callsign zalogowany (ktokolwiek) | `posonline(EPKK_APP)` |
| `cid(...)` | mój VATSIM CID | `cid(1234567)` |
| `connected` | połączony z siecią vacs | |

Kilka ID w nawiasie = którykolwiek z nich; `*` i `?` to wieloznaczniki (bez rozróżniania wielkości liter).
Bramki: `and` / `&&`, `or` / `||`, `not` / `!`, nawiasy; priorytet `not` > `and` > `or`.

```
pos(EPWA_*APP) and not covers(EPWA_TWR)          # EPWA_APP, EPWA_N_APP, … gdy nie mam top-downu na TWR
(profile(ACC_EPWW) or pos(EPWW_*)) and online(EPKK_*)
EPWA_GND Okęcie GND if online(EPWA_GND)           # linia folderu tylko, gdy GND jest online
--- Gdańsk --- if pos(EPWW_*)                     # sekcja tylko dla ACC
```

Uwaga: `pos(EPWA_*_APP)` **nie** pasuje do `EPWA_APP` (wymaga czegoś między podkreślnikami) —
użyj `pos(EPWA_*APP)` albo `pos(EPWA_APP, EPWA_*_APP)`. Ustawienia pokazują na żywo, czy warunek jest
teraz prawdziwy, oraz Twoją pozycję / profil / obsługiwane stacje; błędny warunek blokuje zapis.

## Wymagania w vacs

Settings → Advanced → **Enable Remote Control**, listen address najlepiej `127.0.0.1:9600`
(API nie ma autoryzacji ani szyfrowania — nie wystawiać na sieć).

## Budowanie (Windows)

Jednorazowo: [rustup](https://rustup.rs) z toolchainem `stable-msvc` oraz MSVC Build Tools (VS 2019/2022+).

```bat
cd src-tauri
cargo build --release --features tauri/custom-protocol
```

Wynik: `src-tauri\target\release\vacs-mini.exe` (kilka MB). Z [tauri-cli](https://v2.tauri.app/reference/cli/)
można też `cargo tauri build --no-bundle` albo `cargo tauri dev` (hot-reload UI).

UI działa też w zwykłej przeglądarce (otwórz `ui/index.html`) — bez always-on-top, bez osobnych okien
i bez pliku konfiguracyjnego (ustawienia w pamięci przeglądarki). Parametr `?addr=host:port` nadpisuje adres vacs.

## Znane ograniczenia / do sprawdzenia na żywym vacs

- Kształt `invitedTargets` / `joinedParticipants` nie jest opisany dokładnie; parser jest tolerancyjny
  (CallTarget, CallSource albo CID). Log w ustawieniach pokazuje surowe payloady.
- Stacja źródłowa: auto = `defaultCallSources[0]`, potem własna stacja; przy `invalid-argument` ponawia bez `stationId`.
- Połączenie trwające w momencie startu vacs mini nie jest widoczne (stan rozmów jest tylko w niestabilnym `store:sync`).
- Brak PTT i mute — API tego nie udostępnia.
- API vacs nie gwarantuje kompatybilności wstecznej.
