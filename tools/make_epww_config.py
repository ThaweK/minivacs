"""Generates vacs-mini.epww.json: layouts for every EPWW position (DEL / GND / TWR per airport,
APP per approach unit, one dynamic ACC layout, FMP, FIS and a default).

Run from the repo root:  python3 tools/make_epww_config.py <path to a vacs-data checkout>

Station IDs and top-down chains come from vacs-data (dataset/EP + neighbouring FIRs); the script
stops if an ID used here no longer exists there. Geography (which ACC sectors border each other,
which sectors lie over each TMA, which sectors touch which foreign FIR) is not in vacs-data; it was
measured once from the AIP ENR 2.1 sector and TMA polygons (AIRAC 07/25) and is kept in the
tables below.

How the layouts behave:
- One tile / row per controller: stations owned by the same position are merged into one, using
  same() (vacs mini works out owners from the vacs-data top-down chains). The first unit of a merged
  group is called; the label comes from the merge rules (e.g. KK APP W + E -> "APP", WA APP N + S ->
  "APP UP", WA APP + N + S (+ FIN) -> "APP", ACC D L + D M + D H -> "D LMH").
- The ACC layout works for any sector combination: a neighbour sector is listed when I own a
  sector next to it (same level) or right above / below it, and I do not own it myself.
"""
import json
import os
import sys
import tomllib

LETTERS = "BCDEFGJNRT"
LEVELS = [("LOW", "L"), ("MID", "M"), ("HIGH", "H")]

# Lateral neighbours of the elementary sectors (identical at LOW, MID and HIGH).
ADJ = {
    "B": "DFG", "C": "GJTED", "D": "TBCG", "E": "NRCJG", "F": "GB",
    "G": "CFNBDE", "J": "RCET", "N": "EG", "R": "EJ", "T": "DCJ",
}

# LOW sectors under / around each approach unit (>= 10 % of the TMA outline).
TMA_SECTORS = {
    "EPWA_TMA": "E", "EPWA_DIR": "E", "EPWA_TMA_N": "ECG", "EPWA_TMA_S": "ERJC",
    "EPKK_TMA_W": "JT", "EPKK_TMA_E": "J", "EPKK_DIR": "J", "EPKT_DIR": "J", "EPRZ_TMA": "R",
    "EPPO_TMA_N": "DGC", "EPPO_TMA_S": "T", "EPGD_UTMA": "GFB", "EPGD_LTMA": "FG",
    "EPBY_TMA": "G", "EPLL_TMA": "C", "EPRA_TMA": "RJ", "EPLB_TMA": "R", "EPSC_TMA": "B",
    "EPSY_TMA": "NG", "EPZG_TMA": "D", "EPDE_MTMA": "RE",
}

# Airport -> label prefix, DEL / GND present, approach units seen from the tower
# (key, TWR label, station, fallback?, DEL / GND label or None = TWR only), local FIS (first in the
# FIS section), merge rules for TWR and for DEL / GND ({"keys": label}: label for exactly that
# same-owner group; other groups keep the label of their first unit).
AIRPORTS = [
    ("EPWA", "WA", True, True,
     [("A", "APP", "EPWA_TMA", True, "APP"), ("N", "DEP N", "EPWA_TMA_N", False, "DEP N"),
      ("S", "DEP S", "EPWA_TMA_S", False, "DEP S"), ("F", "FIN", "EPWA_DIR", False, None)], ["EPWA_FIS_C"],
     {"N S": "APP UP", "N S F": "APP UP", "A N S": "APP", "A N S F": "APP",
      "A N": "APP N", "A N F": "APP N", "A S": "APP S", "A S F": "APP S"},
     {"N S": "DEP", "A N S": "DEP", "A N": "DEP N", "A S": "DEP S"}),
    ("EPMO", "MO", True, False, [("A", "APP", "EPWA_TMA_N", True, "DEP")], ["EPWA_FIS_C"], {}, {}),
    ("EPLL", "LL", True, False, [("A", "APP", "EPWA_TMA_S", True, "DEP")], ["EPWA_FIS_W", "EPWA_FIS_C"], {}, {}),
    ("EPRA", "RA", False, False, [("A", "APP", "EPWA_TMA_S", True, "DEP")], ["EPWA_FIS_C", "EPKK_FIS_E"], {}, {}),
    ("EPKK", "KK", True, True,
     [("W", "APP W", "EPKK_TMA_W", False, "DEP W"), ("E", "APP E", "EPKK_TMA_E", True, "DEP E"),
      ("F", "FIN", "EPKK_DIR", False, None)], ["EPKK_FIS"],
     {"W E": "APP", "W E F": "APP"}, {"W E": "DEP"}),
    ("EPKT", "KT", True, True,
     [("W", "APP W", "EPKK_TMA_W", True, "DEP W"), ("E", "APP E", "EPKK_TMA_E", False, "DEP E"),
      ("F", "FIN", "EPKT_DIR", False, None)], ["EPKK_FIS"],
     {"W E": "APP", "W E F": "APP"}, {"W E": "DEP"}),
    ("EPRZ", "RZ", False, True, [("A", "APP", "EPRZ_TMA", True, "DEP")], ["EPKK_FIS_E"], {}, {}),
    ("EPPO", "PO", True, True,
     [("N", "APP N", "EPPO_TMA_N", True, "DEP N"), ("S", "APP S", "EPPO_TMA_S", False, "DEP S")], ["EPPO_FIS"],
     {"N S": "APP"}, {"N S": "DEP"}),
    ("EPWR", "WR", True, True,
     [("S", "APP S", "EPPO_TMA_S", True, "DEP S"), ("N", "APP N", "EPPO_TMA_N", False, "DEP N")], ["EPPO_FIS_S"],
     {"S N": "APP"}, {"S N": "DEP"}),
    ("EPZG", "ZG", False, False, [("A", "APP", "EPPO_TMA_N", True, "DEP")], ["EPPO_FIS"], {}, {}),
    ("EPGD", "GD", False, True,
     [("U", "APP", "EPGD_UTMA", True, "APP"), ("L", "L APP", "EPGD_LTMA", False, "L APP")],
     ["EPGD_FIS", "EPGD_FIS_E"], {"U L": "APP"}, {"U L": "APP"}),
    ("EPBY", "BY", False, False, [("A", "APP", "EPGD_UTMA", True, "DEP")], ["EPGD_FIS", "EPWA_FIS_W"], {}, {}),
    ("EPLB", "LB", False, False, [], ["EPWA_FIS_E"], {}, {}),
    ("EPSC", "SC", False, False, [], ["EPPO_FIS", "EPGD_FIS"], {}, {}),
    ("EPSY", "SY", False, False, [], ["EPWA_FIS_N"], {}, {}),
]

# Approach units: layout name, positions, sectors of the unit (key, label, station) and merge rules,
# airports below, approach units next to it (outside the unit), extra tower tiles (label, station,
# shown if covers).
APP_UNITS = [
    ("APP Warszawa", ["EPWA_APP", "EPWA_N_APP", "EPWA_S_APP", "EPWA_F_APP"],
     [("A", "APP", "EPWA_TMA"), ("N", "APP N", "EPWA_TMA_N"), ("S", "APP S", "EPWA_TMA_S"), ("F", "FIN", "EPWA_DIR")],
     {"N S": "APP UP", "N S F": "APP UP", "A N S": "APP", "A N S F": "APP",
      "A N": "APP N", "A N F": "APP N", "A S": "APP S", "A S F": "APP S"},
     ["EPWA", "EPMO", "EPLL", "EPRA"], ["EPLL_TMA", "EPRA_TMA", "EPDE_MTMA", "EPLB_TMA"], []),
    ("APP Krakow", ["EPKK_APP", "EPKK_E_APP", "EPKK_KK_APP", "EPKK_KT_APP", "EPKK_RZ_APP"],
     [("W", "APP W", "EPKK_TMA_W"), ("E", "APP E", "EPKK_TMA_E"), ("K", "KK FIN", "EPKK_DIR"),
      ("T", "KT FIN", "EPKT_DIR"), ("R", "RZ APP", "EPRZ_TMA")],
     {"W E": "APP", "W E K": "APP", "W E T": "APP", "W E K T": "APP"},
     ["EPKK", "EPKT", "EPRZ"], [], []),
    ("APP Poznan", ["EPPO_N_APP", "EPPO_S_APP"],
     [("N", "APP N", "EPPO_TMA_N"), ("S", "APP S", "EPPO_TMA_S")], {"N S": "APP"},
     ["EPPO", "EPWR", "EPZG"], ["EPBY_TMA"], [("KS TWR", "EPKS", "EPPO_TMA_N")]),
    ("APP Gdansk", ["EPGD_APP", "EPGD_L_APP"],
     [("U", "APP", "EPGD_UTMA"), ("L", "L APP", "EPGD_LTMA")], {"U L": "APP"},
     ["EPGD", "EPBY"], ["EPSY_TMA"], []),
]

# Approach units in lists (ACC, other APPs, FMP, FIS): groups merged per city, then the TMAs run by
# their own tower.
APP_GROUPS = [
    ([("N", "WA N APP", "EPWA_TMA_N"), ("S", "WA S APP", "EPWA_TMA_S")], {"N S": "WA APP UP"}),
    ([("W", "KK W APP", "EPKK_TMA_W"), ("E", "KK E APP", "EPKK_TMA_E"), ("R", "RZ APP", "EPRZ_TMA")],
     {"W E": "KK APP", "W E R": "KK APP"}),
    ([("N", "PO N APP", "EPPO_TMA_N"), ("S", "PO S APP", "EPPO_TMA_S")], {"N S": "PO APP"}),
    ([("U", "GD APP", "EPGD_UTMA")], {}),
]
TMA_TWR = [("LL TMA", "EPLL_TMA"), ("RA TMA", "EPRA_TMA"), ("LB TMA", "EPLB_TMA"), ("BY TMA", "EPBY_TMA"),
           ("ZG TMA", "EPZG_TMA"), ("SC TMA", "EPSC_TMA"), ("SY TMA", "EPSY_TMA"), ("DE MTMA", "EPDE_MTMA")]


FIS = [
    ("EPGD_FIS", "GD FIS", "GFB"), ("EPGD_FIS_E", "GD E FIS", "GNF"), ("EPWA_FIS_N", "WA N FIS", "NGE"),
    ("EPWA_FIS_W", "WA W FIS", "CGD"), ("EPWA_FIS_C", "WA C FIS", "CE"), ("EPWA_FIS_E", "WA E FIS", "ER"),
    ("EPPO_FIS", "PO FIS", "DBG"), ("EPPO_FIS_S", "PO S FIS", "TD"), ("EPKK_FIS", "KK FIS", "JT"),
    ("EPKK_FIS_E", "KK E FIS", "RJE"),
]
FIS_LABEL = {s: l for s, l, _ in FIS}

# Foreign stations by neighbour FIR: (section, EPWW sectors on that border, [(station, label)]).
# Belarus (UMMV) and Ukraine (UKLV) are not in vacs-data.
FOREIGN = [
    ("Bremen / Langen", "BDT", [
        ("EDWW-MAR", "EDWW MAR"), ("EDWW-MRZ", "EDWW MRZ"), ("EDWW-FLG", "EDWW FLG"),
        ("EDUU-OSE12", "OSE 285-365"), ("EDUU-OSE22", "OSE +365"), ("EDUU-HVL12", "HVL 285-365"),
        ("EDUU-HVL22", "HVL +365"), ("EDUU-SPE", "SPE +315")]),
    ("Berlin", "DB", [
        ("EDWW-DBAN", "DB N APP"), ("EDWW-DBAS", "DB S APP"), ("EDWW-DBDN", "DB N DEP"), ("EDWW-DBDS", "DB S DEP")]),
    ("Munchen", "TD", [("EDMM-SAS", "SAS -165"), ("EDMM-MEI", "MEI")]),
    ("Praha", "TJ", [
        ("LKAA NL", "LK N -305"), ("LKAA NU", "LK N +305"), ("LKAA SL", "LK S -305"),
        ("LKAA SU", "LK S +305"), ("LKAA MT", "LKMT APP")]),
    ("Bratislava", "JR", [
        ("LZBB_CENTER_0L", "LZ C -305"), ("LZBB_CENTER_1U", "LZ C +305"), ("LZBB_EAST_0L", "LZ E -305"),
        ("LZBB_EAST_1U", "LZ E +305"), ("LZTT_TWR", "LZTT TWR")]),
    ("Malmo", "BFG", [
        ("ESMM_7", "ESMM 7 -365"), ("ESMM_6", "ESMM 6 +365"), ("ESMM_8", "ESMM 8 -365"),
        ("ESMM_9", "ESMM 9 +365"), ("ESMM_L", "ESMM L -195")]),
    ("Kaliningrad", "GN", [("UMKK_ACC", "UMKK"), ("UMKK_APP", "UMKK APP")]),
    ("Vilnius", "N", [("EYVL-L", "EYVL L"), ("EYVL-M", "EYVL M"), ("EYVL-U", "EYVL U"), ("EYVL-E", "EYVL E")]),
]
FOREIGN_FMP = [("EDWW-FMP", "EDWW FMP"), ("EDMM-FMP", "EDMM FMP"), ("ESAA_FMP", "ESAA FMP"), ("UMKK_TMU", "UMKK TMU")]

ACC_POSITIONS = ["DTC", "DT", "D", "C", "J", "JR", "G", "NE", "DBT", "F", "TCJ", "FG", "DBF", "TM",
                 "N", "E", "S", "ALL", "ALH"]
ACC_POS_LETTERS = {"DTC": "CDT", "DT": "DT", "D": "D", "C": "C", "J": "J", "JR": "JR", "G": "G",
                   "NE": "EN", "DBT": "BDT", "F": "F", "TCJ": "CJT", "FG": "FG", "DBF": "BDFG", "TM": "T",
                   "N": "BCDEFGN", "E": "CEJNR", "S": "CEJRT", "ALL": LETTERS, "ALH": LETTERS}

FIS_POSITIONS = ["EPWW_I_CTR", "EPWW_IE_CTR", "EPGD_I_APP", "EPGD_IE_APP", "EPKK_I_APP", "EPKK_IE_APP",
                 "EPPO_I_APP", "EPPO_IS_APP", "EPSY_I_APP", "EPWA_I_APP", "EPWA_IE_APP", "EPWA_IW_APP"]


def load_ids(root):
    """All station IDs in vacs-data, plus the EP stations' controlled_by chains."""
    ids, chains = set(), {}
    base = os.path.join(root, "dataset")
    for fir in os.listdir(base):
        for name in ("stations.toml", "stations.json"):
            p = os.path.join(base, fir, name)
            if not os.path.exists(p):
                continue
            data = tomllib.load(open(p, "rb")) if name.endswith(".toml") else json.load(open(p))
            for st in data["stations"] if isinstance(data, dict) else data:
                ids.add(st["id"])
                if fir == "EP":
                    chains[st["id"]] = st.get("controlled_by", [])
    return ids, chains


def cov(stations):
    return f"covers({', '.join(stations)})"


def pon(positions):
    return f"posonline({', '.join(positions)})"


def stn(sid, label, when=""):
    return {"kind": "station", "id": sid, "label": label, "when": when}


def posn(pid, label, when=""):
    return {"kind": "position", "id": pid, "label": label, "when": when}


def sep(label="", when=""):
    return {"kind": "sep", "label": label, "when": when}


def tile(label, sid, when=""):
    return {"label": label, "kind": "station", "id": sid, "when": when}


def folder(label, entries, when=""):
    return {"label": label, "kind": "folder", "id": "", "when": when, "entries": entries}


def sector(letter, level="LOW"):
    return f"EPWW{letter}_{level}"


def all_of(parts):
    parts = [p for p in parts if p]
    return " and ".join(f"({p})" if " or " in p else p for p in parts)


def merged(units, rules, extra=None):
    """One row per controller over a list of units [(key, label, station)].

    The first unit of each same-owner group leads (it is the one called). The row is labelled by the
    rule for exactly that group ({"K1 K2": label}) or keeps the lead's own label. extra(keys, lead
    station) adds a condition (e.g. "not mine"). Returns [(label, station, condition)]; nothing is
    shown for units nobody owns."""
    keys = [k for k, _, _ in units]
    st = {k: s for k, _, s in units}
    rule_sets = [(tuple(sorted(r.split(), key=keys.index)), lbl) for r, lbl in rules.items()]
    out = []
    for i, (k, label, s) in enumerate(units):
        later = keys[i + 1:]
        lead = [f"same({s})"] + [f"not same({st[e]}, {s})" for e in keys[:i]]

        def exact(group):
            return all_of([f"same({', '.join(st[g] for g in group)})"]
                          + [f"not same({s}, {st[l]})" for l in later if l not in group])
        mine = [(g, lbl) for g, lbl in rule_sets if g[0] == k and len(g) > 1]
        for g, lbl in mine:
            out.append((lbl, s, all_of(lead + [exact(g), extra(g, s) if extra else ""])))
        out.append((label, s, all_of(lead + [f"not ({exact(g)})" for g, _ in mine]
                                     + [extra((k,), s) if extra else ""])))
    return out


class Gen:
    def __init__(self, root):
        self.ids, self.chains = load_ids(root)
        self.used = set()

    def use(self, sid):
        self.used.add(sid)
        return sid

    def primary(self, sid):
        return self.chains[sid][0]

    def local(self, sid, app_only=False):
        """Condition: the station is staffed by an APP (or, unless app_only, TWR) position, not by ACC."""
        return pon([p for p in self.chains[sid] if not p.endswith("_CTR") and not (app_only and p.endswith("_TWR"))])

    def app_positions(self, sid):
        return [p for p in self.chains[sid] if p.endswith("_APP")]

    def main_letter(self, sid):
        """Sector of the first ACC position in a station's top-down chain (the one that takes over)."""
        for p in self.chains[sid]:
            if p.startswith("EPWW_") and p.endswith("_CTR"):
                letters = ACC_POS_LETTERS[p[5:-4]]
                geo = [x for x in letters if x in TMA_SECTORS.get(sid, "")]
                return (geo or list(letters))[0]
        if TMA_SECTORS.get(sid):  # e.g. the military EPDE_MTMA: no top-down to ACC, use the geography
            return TMA_SECTORS[sid][0]
        raise SystemExit(f"no ACC in chain of {sid}")

    # -- approach tiles seen from DEL / GND / TWR ------------------------------------------
    def approach(self, units, rules, dep):
        """Tiles for an airport's approach units, one per controller (see merged()). While none of them
        is online the fallback unit stays as a grey tile."""
        sel = [(k, (dl if dep else lbl), self.use(st)) for k, lbl, st, _, dl in units if not dep or dl]
        if len(sel) == 1:
            return [(sel[0][1], sel[0][2], "")]
        out = merged(sel, rules)
        fb = next(st for _, _, st, f, _ in units if f)
        fb_label = next(l for _, l, st in sel if st == fb)
        out.append((fb_label, fb, f"not online({', '.join(st for _, _, st in sel)})"))
        return out

    def fis_entries(self, local):
        return [stn(self.use(s), FIS_LABEL[s]) for s in local]

    def airport_layouts(self):
        layouts = []
        for icao, pre, has_del, has_gnd, block, fis, rules_twr, rules_del in AIRPORTS:
            twr, gnd, dlv = f"{icao}_TWR", f"{icao}_GND", f"{icao}_DEL"
            for s in [twr] + ([gnd] if has_gnd else []) + ([dlv] if has_del else []):
                self.use(s)
            stations = [u[2] for u in block]
            # ACC over the airport: the sector that takes over the fallback approach unit (or the
            # tower's own TMA), then the other sectors under that unit.
            ref = next((u[2] for u in block if u[3]), f"{icao}_TMA" if f"{icao}_TMA" in TMA_SECTORS else twr)
            main = self.main_letter(ref)
            near = [main] + [x for x in TMA_SECTORS.get(ref, "") if x != main]
            acc_entries = [stn(self.use(sector(x)), f"{x} L") for x in near if stations or x != main]
            fmp = self.use("EPWW_FMP")

            # TWR
            t = []
            if has_del:
                t.append(tile("DEL", dlv, pon([dlv])))
            if has_gnd:
                t.append(tile("GND", gnd, pon([gnd])))
            t += [tile(l, s, w) for l, s, w in self.approach(block, rules_twr, False)] if block else []
            if not block:
                t.append(tile(f"ACC {main}", self.use(sector(main))))
            more = []
            if acc_entries:
                more += [sep("ACC")] + acc_entries
            more += [sep("FIS")] + self.fis_entries(fis) + [sep(), stn(fmp, "FMP")]
            t.append(folder("MORE", more))
            layouts.append({"name": f"{icao} TWR", "when": f"pos({twr})", "presets": t})

            # GND
            if has_gnd:
                g = []
                if has_del:
                    g.append(tile("DEL", dlv, pon([dlv])))
                g.append(tile("TWR", twr))
                gm = [stn(fmp, "FMP")]
                if block:
                    gm += [sep("DEP")] + [stn(s, l, w) for l, s, w in self.approach(block, rules_del, True)]
                g.append(folder("MORE", gm))
                layouts.append({"name": f"{icao} GND", "when": f"pos({gnd})", "presets": g})

            # DEL
            if has_del:
                d = [tile("FMP", fmp)]
                if has_gnd:
                    d.append(tile("GND", gnd, pon([gnd])))
                d.append(tile("TWR", twr))
                d += [tile(l, s, w) for l, s, w in self.approach(block, rules_del, True)]
                layouts.append({"name": f"{icao} DEL", "when": f"pos({dlv})", "presets": d})
        return layouts

    # -- APP -----------------------------------------------------------------------------
    def app_layouts(self):
        layouts = []
        ap = {a[0]: a for a in AIRPORTS}
        for name, positions, units, rules, airports, near_units, extra in APP_UNITS:
            unit_st = [s for _, _, s in units]
            t = []
            for icao in airports:
                block = [u[2] for u in ap[icao][4]]
                twr = f"{icao}_TWR"
                t.append(tile(f"{ap[icao][1]} TWR", twr, f"{cov(block)} and {pon([twr])}"))
            for label, sid, cond_station in extra:
                t.append(tile(label, self.use(sid), f"{cov([cond_station])} and {self.local(sid)}"))
            # The other sectors of my unit, one tile per (APP) controller.
            not_me = lambda g, s: f"not {cov([s])} and not ownedby({s}, *_CTR)"
            for label, sid, w in merged([(k, l, self.use(s)) for k, l, s in units], rules, not_me):
                t.append(tile(label, sid, w))
            # ACC directly above, then the other sectors around the TMA.
            mains = {}
            for s in unit_st:
                mains.setdefault(self.main_letter(s), []).append(s)
            for x, ss in mains.items():
                t.append(tile(f"ACC {x}", self.use(sector(x)), "" if len(mains) == 1 else cov(ss)))
            around = {}
            for s in unit_st:
                for x in TMA_SECTORS[s]:
                    if x not in mains:
                        around.setdefault(x, []).append(s)
            if around:
                t.append(folder("ACC", [stn(self.use(sector(x)), f"{x} L", cov(ss)) for x, ss in around.items()]))
            tma = [stn(self.use(s), l, self.tma_twr_cond(s)) for l, s in TMA_TWR if s in near_units]
            t.append(folder("TMA", tma + [sep()] + self.app_rows(exclude=unit_st + near_units)))
            local = []
            for icao in airports:
                for f in ap[icao][5]:
                    if f not in local:
                        local.append(f)
            t.append(folder("FIS", self.fis_entries(local)))
            layouts.append({"name": name, "when": f"pos({', '.join(positions)})", "presets": t})
        return layouts

    # -- ACC -----------------------------------------------------------------------------
    def acc_layout(self):
        # Neighbour sectors, grouped per elementary sector: levels with the same controller merge
        # ("D L" + "D M" + "D H" -> "D LMH"). A row shows when any of its levels is my neighbour.
        neigh = []
        names = [l for l, _ in LEVELS]
        for x in LETTERS:
            vis = {}
            for i, (lvl, short) in enumerate(LEVELS):
                me = sector(x, lvl)
                near = [sector(y, lvl) for y in ADJ[x]]
                near += [sector(x, names[j]) for j in (i - 1, i + 1) if 0 <= j < len(LEVELS)]
                vis[short] = f"not {cov([me])} and {cov(near)}"
            units = [(short, f"{x} {short}", self.use(sector(x, lvl))) for lvl, short in LEVELS]
            rules = {"L M": f"{x} LM", "L H": f"{x} LH", "L M H": f"{x} LMH", "M H": f"{x} MH"}
            any_vis = lambda g, s, vis=vis: " or ".join(f"({vis[k]})" for k in g)
            neigh += [stn(sid, label, w) for label, sid, w in merged(units, rules, any_vis)]
        # Approach units under me (staffed by APP, not by ACC), merged per city.
        under = lambda sid: [sector(x) for x in dict.fromkeys(self.main_letter(sid) + TMA_SECTORS[sid])]
        apps = [sep("APP")] + self.app_rows(under=under)
        # Towers whose approach unit is offline (so I own it): call the tower directly.
        apps.append(sep("TWR"))
        for icao, pre, _, _, block, *_ in AIRPORTS:
            # Tower logged in, no approach unit for it staffed, and I own the sector over its TMA.
            fb = next((u[2] for u in block if u[3]), None)
            if fb:
                under_fb = dict.fromkeys(self.main_letter(fb) + TMA_SECTORS[fb])
                # APPs that take this tower in vacs: its own chain, its main approach unit's and its FIN's.
                via = [f"{icao}_TWR", fb] + [u[2] for u in block if u[0] == "F"]
                apps_pos = list(dict.fromkeys(p for s in via for p in self.app_positions(s)))
                apps.append(stn(f"{icao}_TWR", f"{pre} TWR", f"{pon([icao + '_TWR'])} and not {pon(apps_pos)} and "
                                f"{cov([sector(x) for x in under_fb])}"))
        fir = []
        for section, letters, sts in FOREIGN:
            when = cov([f"EPWW{x}_*" for x in letters])
            fir.append(sep(section, when))
            fir += [stn(self.use(s), l, when) for s, l in sts]
        fis = [sep("FIS")]
        fis += [stn(self.use(s), l, f"online({s}) and {cov([sector(x) for x in xs])}") for s, l, xs in FIS]
        fis.append(sep("other FIS"))
        fis += [stn(s, l, f"online({s}) and not {cov([sector(x) for x in xs])}") for s, l, xs in FIS]
        return {
            "name": "ACC",
            "when": "pos(EPWW_*_CTR) and not pos(EPWW_I_CTR, EPWW_IE_CTR)",
            "presets": [folder("ACC", neigh), folder("APP", apps), folder("FIR", fir), folder("FIS", fis),
                        tile("FMP", "EPWW_FMP")],
        }

    # -- FMP, FIS, default ---------------------------------------------------------------
    def app_rows(self, exclude=(), under=None):
        """Approach units as folder rows, one per controller and city, then the TMAs run by their tower.
        Rows show while the unit is staffed by an APP (not fallen back to TWR / ACC) and is not mine;
        under(station) -> sectors: also only while I own one of them."""
        rows = []
        for units, rules in APP_GROUPS:
            units = [u for u in units if u[2] not in exclude]
            if not units:
                continue
            st = {k: s for k, _, s in units}
            rules = {r: l for r, l in rules.items() if all(k in st for k in r.split())}

            def cond(g, s, st=st):
                parts = [f"not {cov([s])}", f"not ownedby({s}, *_CTR, *_TWR)"]
                if under:
                    parts.append(cov(list(dict.fromkeys(x for k in g for x in under(st[k])))))
                return all_of(parts)
            rows += [stn(self.use(s), l, w) for l, s, w in merged(units, rules, cond)]
        for label, sid in TMA_TWR:
            if sid in exclude:
                continue
            rows.append(stn(self.use(sid), label, all_of([self.tma_twr_cond(sid)] + ([cov(under(sid))] if under else []))))
        return rows

    def tma_twr_cond(self, sid):
        """A TMA run by its own tower (or the military APP): listed only while that unit has it, not
        after it fell back to an APP (which has its own row) or ACC."""
        own = [p for p in self.chains[sid][:1]]
        return f"not {cov([sid])} and ownedby({sid}, {', '.join(own)})"

    def acc_online(self):
        return [posn(f"EPWW_{p}_CTR", p, f"posonline(EPWW_{p}_CTR) and not pos(EPWW_{p}_CTR)") for p in ACC_POSITIONS]

    def all_towers(self):
        out = []
        for icao, pre, has_del, has_gnd, *_ in AIRPORTS:
            out.append(stn(f"{icao}_TWR", f"{pre} TWR", pon([icao + "_TWR"])))
        return out

    def other_layouts(self):
        dels = []
        for icao, pre, has_del, has_gnd, *_ in AIRPORTS:
            s = f"{icao}_DEL" if has_del else f"{icao}_TWR"
            local = [f"{icao}_{x}" for x, ok in (("DEL", has_del), ("GND", has_gnd), ("TWR", True)) if ok]
            dels.append(stn(s, f"{pre} {'DEL' if has_del else 'TWR'}", pon(local)))
        apps = self.app_rows()
        fmp = {"name": "FMP", "when": "pos(EPWW_FMP)", "presets": [
            folder("DEL", dels), folder("ACC", self.acc_online()), folder("APP", apps),
            folder("FMP", [stn(self.use(s), l) for s, l in FOREIGN_FMP])]}
        fis_list = [stn(s, l, f"online({s}) and not {cov([s])}") for s, l, _ in FIS]
        fis = {"name": "FIS", "when": f"pos({', '.join(FIS_POSITIONS)})", "presets": [
            folder("ACC", self.acc_online()), folder("APP", apps), folder("TWR", self.all_towers()),
            folder("FIS", fis_list)]}
        default = {"name": "Default", "when": "", "presets": [
            folder("ACC", self.acc_online()), folder("APP", apps), folder("TWR", self.all_towers()),
            folder("FIS", [stn(s, l, f"online({s})") for s, l, _ in FIS]), tile("FMP", "EPWW_FMP")]}
        return [fmp, fis, default]

    def build(self):
        layouts = [self.acc_layout()] + self.app_layouts() + self.airport_layouts() + self.other_layouts()
        cfg = {
            "version": 2, "addr": "127.0.0.1:9600", "sourceStation": "", "onTop": True, "showIds": False,
            "list": {"side": "auto", "width": 150, "rowHeight": 24, "maxRows": 16, "closeOnDial": True},
            "tiles": {"flow": "auto", "dynamic": True}, "window": None, "layoutMode": "auto",
            "layouts": layouts,
        }
        # Every station ID must exist in vacs-data.
        missing = set()
        for lay in layouts:
            for p in lay["presets"]:
                items = p["entries"] if p["kind"] == "folder" else [p]
                for e in items:
                    if e.get("kind") == "station" and e["id"] not in self.ids:
                        missing.add(e["id"])
        if missing:
            raise SystemExit("not in vacs-data: " + ", ".join(sorted(missing)))
        return cfg


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__.split("\n\n")[1])
    cfg = Gen(sys.argv[1]).build()
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    out = os.path.join(root, "vacs-mini.epww.json")
    with open(out, "w", encoding="utf-8") as f:
        json.dump(cfg, f, ensure_ascii=False, indent=2)
        f.write("\n")
    print(f"written: {out} ({len(cfg['layouts'])} layouts)")


if __name__ == "__main__":
    main()
