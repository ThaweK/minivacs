"""Generates ui/vacs-ids-ep.js from a vacs-data checkout: EP station IDs, position IDs and frequencies
(suggestions in the settings) and the stations' top-down chains (who owns a station, for same() /
ownedby() in conditions).

Run from the repo root:  python3 tools/make_vacs_ids.py <path to a vacs-data checkout>
"""
import json
import os
import subprocess
import sys
import tomllib

HEADER = """// Generated from github.com/vacs-project/vacs-data (dataset/EP, commit {commit}): station IDs and position IDs / frequencies,
// and each station's top-down chain (controlled_by, parent_id).
// Dataset licence: CC BY-NC-SA 4.0 (https://creativecommons.org/licenses/by-nc-sa/4.0/), (c) the vacs-data contributors.
// This adapted list is distributed under the same licence (see THIRD_PARTY_NOTICES.md).
// Fallback suggestions for the settings view (live data from vacs is preferred) and station owners for same() / ownedby().
// Regenerate with tools/make_vacs_ids.py when the dataset changes.
"""


def main():
    if len(sys.argv) != 2:
        sys.exit(__doc__.split("\n\n")[1])
    data = sys.argv[1]
    ep = os.path.join(data, "dataset", "EP")
    stations = tomllib.load(open(os.path.join(ep, "stations.toml"), "rb"))["stations"]
    positions = tomllib.load(open(os.path.join(ep, "positions.toml"), "rb"))["positions"]
    commit = subprocess.run(["git", "-C", data, "rev-parse", "--short", "HEAD"],
                            capture_output=True, text=True).stdout.strip() or "?"
    out = {
        "source": f"vacs-data EP {commit}",
        "stations": [s["id"] for s in stations],
        "positions": [{"id": p["id"], "f": p.get("frequency", "")} for p in positions],
        "chains": {s["id"]: s.get("controlled_by", []) for s in stations},
        "parents": {s["id"]: s["parent_id"] for s in stations if s.get("parent_id")},
    }
    root = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
    path = os.path.join(root, "ui", "vacs-ids-ep.js")
    with open(path, "w", encoding="utf-8") as f:
        f.write(HEADER.format(commit=commit))
        f.write("window.VACS_IDS = " + json.dumps(out, separators=(",", ":")) + ";\n")
    print(f"written: {path}")


if __name__ == "__main__":
    main()
