"""Generates vacs-mini.epww.json: layouts for every EPWW position (DEL / GND / TWR per airport,
APP per approach unit, one dynamic ACC layout, FMP, FIS and a default).

Run from the repo root:  python3 tools/make_epww_config.py <path to a vacs-data checkout>

Station IDs and top-down chains come from vacs-data (dataset/EP + neighbouring FIRs); the script
stops if an ID used here no longer exists there. Geography (which ACC sectors border each other,
which sectors lie over each TMA, which sectors touch which foreign FIR) is not in vacs-data; it was
measured once from the AIP ENR 2.1 sector and TMA polygons (AIRAC 07/25) and is kept in the
tables below.

How the layouts behave:
- A tile for a unit that is not logged in on its own is hidden when its airspace has fallen back
  (top-down) to someone who already has a tile: "posonline(<its own position>)".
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
# (label, station, fallback?). Labels say "APP"; DEL and GND layouts show them as "DEP".
# "FIN" is the final director (TWR only). Local FIS first in the FIS section.
AIRPORTS = [
    ("EPWA", "WA", True, True, [("FIN", "EPWA_DIR", False), ("APP", "EPWA_TMA", True),
                                ("DEP N", "EPWA_TMA_N", False), ("DEP S", "EPWA_TMA_S", False)], ["EPWA_FIS_C"]),
    ("EPMO", "MO", True, False, [("APP", "EPWA_TMA_N", True)], ["EPWA_FIS_C"]),
    ("EPLL", "LL", True, False, [("APP", "EPWA_TMA_S", True)], ["EPWA_FIS_W", "EPWA_FIS_C"]),
    ("EPRA", "RA", False, False, [("APP", "EPWA_TMA_S", True)], ["EPWA_FIS_C", "EPKK_FIS_E"]),
    ("EPKK", "KK", True, True, [("FIN", "EPKK_DIR", False), ("APP W", "EPKK_TMA_W", False),
                                ("APP E", "EPKK_TMA_E", True)], ["EPKK_FIS"]),
    ("EPKT", "KT", True, True, [("FIN", "EPKT_DIR", False), ("APP W", "EPKK_TMA_W", True),
                                ("APP E", "EPKK_TMA_E", False)], ["EPKK_FIS"]),
    ("EPRZ", "RZ", False, True, [("APP", "EPRZ_TMA", True)], ["EPKK_FIS_E"]),
    ("EPPO", "PO", True, True, [("APP N", "EPPO_TMA_N", True), ("APP S", "EPPO_TMA_S", False)], ["EPPO_FIS"]),
    ("EPWR", "WR", True, True, [("APP S", "EPPO_TMA_S", True), ("APP N", "EPPO_TMA_N", False)], ["EPPO_FIS_S"]),
    ("EPZG", "ZG", False, False, [("APP", "EPPO_TMA_N", True)], ["EPPO_FIS"]),
    ("EPGD", "GD", False, True, [("L APP", "EPGD_LTMA", False), ("APP", "EPGD_UTMA", True)], ["EPGD_FIS", "EPGD_FIS_E"]),
    ("EPBY", "BY", False, False, [("APP", "EPGD_UTMA", True)], ["EPGD_FIS", "EPWA_FIS_W"]),
    ("EPLB", "LB", False, False, [], ["EPWA_FIS_E"]),
    ("EPSC", "SC", False, False, [], ["EPPO_FIS", "EPGD_FIS"]),
    ("EPSY", "SY", False, False, [], ["EPWA_FIS_N"]),
]

# Approach units: layout name, positions, (label, station, own position), airports below,
# approach units next to it (outside the unit), extra tower tiles (label, station, shown if covers).
APP_UNITS = [
    ("APP Warszawa", ["EPWA_APP", "EPWA_N_APP", "EPWA_S_APP", "EPWA_F_APP"],
     [("FIN", "EPWA_DIR", "EPWA_F_APP"), ("APP", "EPWA_TMA", "EPWA_APP"),
      ("APP N", "EPWA_TMA_N", "EPWA_N_APP"), ("APP S", "EPWA_TMA_S", "EPWA_S_APP")],
     ["EPWA", "EPMO", "EPLL", "EPRA"], ["EPLL_TMA", "EPRA_TMA", "EPDE_MTMA", "EPLB_TMA"], []),
    ("APP Krakow", ["EPKK_APP", "EPKK_E_APP", "EPKK_KK_APP", "EPKK_KT_APP", "EPKK_RZ_APP"],
     [("KK FIN", "EPKK_DIR", "EPKK_KK_APP"), ("KT FIN", "EPKT_DIR", "EPKK_KT_APP"),
      ("APP W", "EPKK_TMA_W", "EPKK_APP"), ("APP E", "EPKK_TMA_E", "EPKK_E_APP"),
      ("RZ APP", "EPRZ_TMA", "EPKK_RZ_APP")],
     ["EPKK", "EPKT", "EPRZ"], ["EPPO_TMA_S"], []),
    ("APP Poznan", ["EPPO_N_APP", "EPPO_S_APP"],
     [("APP N", "EPPO_TMA_N", "EPPO_N_APP"), ("APP S", "EPPO_TMA_S", "EPPO_S_APP")],
     ["EPPO", "EPWR", "EPZG"], ["EPBY_TMA", "EPGD_UTMA", "EPKK_TMA_W"], [("KS TWR", "EPKS", "EPPO_TMA_N")]),
    ("APP Gdansk", ["EPGD_APP", "EPGD_L_APP"],
     [("APP", "EPGD_UTMA", "EPGD_APP"), ("L APP", "EPGD_LTMA", "EPGD_L_APP")],
     ["EPGD", "EPBY"], ["EPPO_TMA_N", "EPSY_TMA"], []),
]

# Approach units as listed for ACC and for other APPs (label, station).
APP_LIST = [
    ("WA N APP", "EPWA_TMA_N"), ("WA S APP", "EPWA_TMA_S"), ("KK APP", "EPKK_TMA_W"),
    ("KK E APP", "EPKK_TMA_E"), ("RZ APP", "EPRZ_TMA"), ("PO N APP", "EPPO_TMA_N"),
    ("PO S APP", "EPPO_TMA_S"), ("GD APP", "EPGD_UTMA"),
    ("LL TMA", "EPLL_TMA"), ("RA TMA", "EPRA_TMA"), ("LB TMA", "EPLB_TMA"), ("BY TMA", "EPBY_TMA"),
    ("ZG TMA", "EPZG_TMA"), ("SC TMA", "EPSC_TMA"), ("SY TMA", "EPSY_TMA"), ("DE MTMA", "EPDE_MTMA"),
]
UNIT_LABEL = dict((s, l) for l, s in APP_LIST)
UNIT_LABEL.update({"EPWA_TMA": "WA APP", "EPWA_DIR": "WA FIN", "EPKK_DIR": "KK FIN",
                   "EPKT_DIR": "KT FIN", "EPGD_LTMA": "GD L APP"})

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
    def approach(self, block, dep, with_fin):
        """Tiles for an airport's approach units. A unit is shown while its own position is logged in;
        the fallback unit is shown unless its airspace went to another unit that already has a tile."""
        out = []
        fb = next(s for _, s, f in block if f)
        others = [self.primary(s) for _, s, f in block if not f]
        in_chain = [p for p in others if p in self.chains[fb]]
        for label, sid, is_fb in block:
            if label == "FIN" and not with_fin:
                continue
            if dep:
                label = label.replace("APP", "DEP")
            if is_fb:
                when = "" if not in_chain else f"{pon([self.primary(sid)])} or not {pon(in_chain)}"
            else:
                when = pon([self.primary(sid)])
            out.append((label, self.use(sid), when))
        return out

    def fis_entries(self, local):
        return [stn(self.use(s), FIS_LABEL[s]) for s in local]

    def airport_layouts(self):
        layouts = []
        for icao, pre, has_del, has_gnd, block, fis in AIRPORTS:
            twr, gnd, dlv = f"{icao}_TWR", f"{icao}_GND", f"{icao}_DEL"
            for s in [twr] + ([gnd] if has_gnd else []) + ([dlv] if has_del else []):
                self.use(s)
            stations = [s for _, s, _ in block]
            # ACC over the airport: the sector that takes over the fallback approach unit (or the
            # tower's own TMA), then the other sectors under that unit.
            ref = next((s for _, s, f in block if f), f"{icao}_TMA" if f"{icao}_TMA" in TMA_SECTORS else twr)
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
            t += [tile(l, s, w) for l, s, w in self.approach(block, False, True)] if block else []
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
                    gm += [sep("DEP")] + [stn(s, l, w) for l, s, w in self.approach(block, True, False)]
                g.append(folder("MORE", gm))
                layouts.append({"name": f"{icao} GND", "when": f"pos({gnd})", "presets": g})

            # DEL
            if has_del:
                d = [tile("FMP", fmp)]
                if has_gnd:
                    d.append(tile("GND", gnd, pon([gnd])))
                d.append(tile("TWR", twr))
                d += [tile(l, s, w) for l, s, w in self.approach(block, True, False)]
                layouts.append({"name": f"{icao} DEL", "when": f"pos({dlv})", "presets": d})
        return layouts

    # -- APP -----------------------------------------------------------------------------
    def app_layouts(self):
        layouts = []
        ap = {a[0]: a for a in AIRPORTS}
        for name, positions, units, airports, near_units, extra in APP_UNITS:
            unit_st = [s for _, s, _ in units]
            t = []
            for icao in airports:
                block = [s for _, s, _ in ap[icao][4]]
                twr = f"{icao}_TWR"
                t.append(tile(f"{ap[icao][1]} TWR", twr, f"{cov(block)} and {pon([twr])}"))
            for label, sid, cond_station in extra:
                t.append(tile(label, self.use(sid), f"{cov([cond_station])} and {self.local(sid)}"))
            for label, sid, p in units:
                t.append(tile(label, self.use(sid), f"{pon([p])} and not pos({p})"))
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
            tma = [stn(self.use(s), UNIT_LABEL[s], f"not {cov([s])} and {self.local(s)}") for s in near_units]
            other = [stn(s, l, f"not {cov([s])} and {self.local(s)}") for l, s in APP_LIST[:8]
                     if s not in unit_st and s not in near_units]
            t.append(folder("TMA", tma + [sep()] + other))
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
        neigh = []
        for lvl, short in LEVELS:
            neigh.append(sep(lvl))
            for x in LETTERS:
                me = sector(x, lvl)
                near = [sector(y, lvl) for y in ADJ[x]]
                i = [l for l, _ in LEVELS].index(lvl)
                near += [sector(x, LEVELS[j][0]) for j in (i - 1, i + 1) if 0 <= j < len(LEVELS)]
                neigh.append(stn(self.use(me), f"{x} {short}", f"not {cov([me])} and {cov(near)}"))
        apps = [sep("APP")]
        for label, sid in APP_LIST:
            under = dict.fromkeys(self.main_letter(sid) + TMA_SECTORS[sid])
            apps.append(stn(self.use(sid), label, f"not {cov([sid])} and {cov([sector(x) for x in under])} and "
                            f"{self.local(sid, app_only=label.endswith('APP'))}"))
        # Towers whose approach unit is offline (so I own it): call the tower directly.
        apps.append(sep("TWR"))
        for icao, pre, _, _, block, _ in AIRPORTS:
            # Tower logged in, no approach unit for it staffed, and I own the sector over its TMA.
            fb = next((s for _, s, f in block if f), None)
            if fb:
                under = dict.fromkeys(self.main_letter(fb) + TMA_SECTORS[fb])
                # APPs that take this tower in vacs: its own chain, its main approach unit's and its FIN's.
                via = [f"{icao}_TWR", fb] + [s for l, s, _ in block if l == "FIN"]
                apps_pos = list(dict.fromkeys(p for s in via for p in self.app_positions(s)))
                apps.append(stn(f"{icao}_TWR", f"{pre} TWR", f"{pon([icao + '_TWR'])} and not {pon(apps_pos)} and "
                                f"{cov([sector(x) for x in under])}"))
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
    def acc_online(self):
        return [posn(f"EPWW_{p}_CTR", p, f"posonline(EPWW_{p}_CTR) and not pos(EPWW_{p}_CTR)") for p in ACC_POSITIONS]

    def all_towers(self):
        out = []
        for icao, pre, has_del, has_gnd, _, _ in AIRPORTS:
            out.append(stn(f"{icao}_TWR", f"{pre} TWR", pon([icao + "_TWR"])))
        return out

    def other_layouts(self):
        dels = []
        for icao, pre, has_del, has_gnd, _, _ in AIRPORTS:
            s = f"{icao}_DEL" if has_del else f"{icao}_TWR"
            local = [f"{icao}_{x}" for x, ok in (("DEL", has_del), ("GND", has_gnd), ("TWR", True)) if ok]
            dels.append(stn(s, f"{pre} {'DEL' if has_del else 'TWR'}", pon(local)))
        apps = [stn(s, l, f"not {cov([s])} and {self.local(s)}") for l, s in APP_LIST]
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
