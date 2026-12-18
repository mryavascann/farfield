"""Recalculate the published comparisons from the local Horizon results."""

import json
from datetime import datetime
from pathlib import Path

RESULTS = Path(__file__).with_name("results")
# Only five of the six memo sources had payment histories in the original scan.
DISTRIBUTORS = (
    "GDEQNLXP6VGIXIBQHEHJHA6LPNEKN5KFJY7BNNMSM7K3IMNTYMCPMURX",
    "GB67WOF2472KJRFXWXEWYE76BCW6BAAARPE5VZQNEKX43P5GNSCJBWHE",
    "GBUB47C763ZDDJJWMSXKZYVIE3DEXO3IIB4Q2PHPRK7MS35GOXRGG72W",
    "GCHH4LNEYF66JXMI7ZAATG2FRCPN6XLBOHD22XHL2J7UXREBKR47FYEW",
    "GDEPAWHBWSKSIQ5NPH3QGYZV7332H3PE5PDOYZRUL45MYQJQ257GIWNH",
)
TREASURY = "GBPHTKJ2VQDJJKJDOACNV4GBMJU5GHU2SUX7RWBI3UVHAVBTVN4BX5UV"


def waiting_times(sample):
    def timestamp(operation):
        return datetime.fromisoformat(operation["t"].replace("Z", "+00:00"))

    waits = [
        (timestamp(row["first_payment"]) - timestamp(row["opening"])).total_seconds()
        for row in sample if row["opening"] and row["first_payment"]
    ]
    if not waits:
        raise ValueError("No opening and payment pairs in the available history")
    return len(waits), sum(seconds > 86400 for seconds in waits), round(max(waits) / 86400)


def compare_openings(openings, payments, treasury):
    cohort = {r["acc"] for r in openings if "2025-12" <= r["t"][:7] <= "2026-06"}
    paid = cohort.intersection(r["to"] for r in payments)
    treasury_only = (cohort - paid).intersection(r["to"] for r in treasury)
    return len(cohort), len(paid), len(treasury_only), len(cohort - paid - treasury_only)


def read(name):
    return json.loads((RESULTS / name).read_text(encoding="utf-8"))


def main():
    for group in "ABC":
        sample = read(f"05-recipients-{group}.json")["measurements"]
        pairs, over_day, longest = waiting_times(sample)
        print(f"{group}: {len(sample)} sampled, {pairs} pairs, {over_day} over 24 hours "
              f"({over_day / pairs:.0%}), longest wait about {longest} days")

    sources = read("03-sources.json")
    openings = read("09-additional.json")["GA7KA6"]["openings"]
    payments = (p for address in DISTRIBUTORS for p in sources[address]["outgoing"])
    total, paid, extra, missing = compare_openings(openings, payments, sources[TREASURY]["outgoing"])
    if not total:
        raise ValueError("No openings in the study period")
    print(f"{total:,} openings, {paid} distribution matches, {extra} treasury only, "
          f"{paid + extra} matched, {missing} unmatched ({missing / total:.0%})")


if __name__ == "__main__":
    main()
