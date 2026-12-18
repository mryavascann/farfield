# Analyse a recipient sample locally. Pass the group name as the only argument.
import json, os, sys, statistics, collections
from datetime import datetime

OUTPUT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "results")
name = sys.argv[1]
d = json.load(open(os.path.join(OUTPUT, f"05-recipients-{name}.json")))
m = d["measurements"]
T = lambda s: datetime.fromisoformat(s.replace("Z", "+00:00"))
def hours(a, b): return (T(b) - T(a)).total_seconds() / 3600
def med(x): return (round(statistics.median(x), 2), round(min(x), 2), round(max(x), 2)) if x else None
def short(a): return a[:6] + "…" + a[-4:] if a else a
out = {}
paid = [x for x in m if x["source_payments"]]
amounts = sum(float(p["amt"]) for x in m for p in x["source_payments"])
counts = collections.Counter(len(x["source_payments"]) for x in m)
out["sample_size"] = len(m)
out["group_size"] = d["recipient_count"]
out["payments_per_recipient"] = dict(counts)
funders = collections.Counter(short(x["opening"]["frm"]) if x["opening"] else "unavailable" for x in m)
out["funders"] = dict(funders)
out["starting_balance"] = dict(collections.Counter(x["opening"]["amt"] if x["opening"] else None for x in m))
out["opening_operation_count"] = dict(collections.Counter(x["opening"]["tx_ops"] if x["opening"] else None for x in m))
out["current_account_sponsor"] = dict(collections.Counter(short(x["account"]["sponsor"]) if x["account"] else "merged/unavailable" for x in m))
out["current_usdc_trustline_sponsor"] = dict(collections.Counter(short(x["account"]["usdc_tl_sponsor"]) if x["account"] else "merged/unavailable" for x in m))
same_transaction = sum(1 for x in m if x["opening"] and x["trustline"] and x["opening"]["tx"] == x["trustline"]["tx"])
out["trustline_in_opening_transaction"] = same_transaction
out["missing_trustline"] = sum(1 for x in m if not x["trustline"])
g1 = [hours(x["opening"]["t"], x["first_payment"]["t"]) for x in m if x["opening"] and x["first_payment"]]
out["opening_to_first_payment_hours_median_min_max"] = med(g1)
out["paired_openings_and_payments"] = len(g1)
out["opening_to_first_payment_distribution"] = dict(collections.Counter("<1h" if h < 1 else "<1d" if h < 24 else "<7d" if h < 168 else ">=7d" for h in g1))
# Check whether the first USDC came from this source.
out["first_usdc_from_source"] = sum(1 for x in m if x["first_incoming_usdc"] and x["first_incoming_usdc"]["frm"] == d["source"])
# Activity after the first payment.
active = [x for x in m if x["outgoing"]]
out["no_outgoing_activity"] = len(m) - len(active)
out["at_operation_limit_possibly_incomplete"] = sum(1 for x in m if x["n_ops"] >= 100)
g2 = [hours(x["first_payment"]["t"], x["outgoing"][0]["t"]) for x in active if x["first_payment"]]
out["first_activity_hours_median_min_max"] = med(g2)
destinations = collections.Counter(x["outgoing"][0]["to"] for x in active if x["outgoing"][0]["to"])
out["first_outgoing_type"] = dict(collections.Counter(x["outgoing"][0]["type"] + ":" + str(x["outgoing"][0]["asset"]) for x in active))
out["first_outgoing_top_ten_destinations"] = [(a, c) for a, c in destinations.most_common(10)]
out["first_outgoing_with_memo"] = sum(1 for x in active if x["outgoing"][0]["memo"])
out["first_outgoing_memo_type"] = dict(collections.Counter(x["outgoing"][0]["memo_type"] for x in active))
all_destinations = collections.Counter(g["to"] for x in active for g in x["outgoing"] if g["to"])
out["all_outgoing_top_ten_destinations"] = [(a, c) for a, c in all_destinations.most_common(10)]
out["current_usdc_balance"] = dict(collections.Counter(
    "merged" if not x["account"] else ("0" if float(x["account"]["usdc"] or 0) == 0 else ("<1" if float(x["account"]["usdc"]) < 1 else ">=1")) for x in m))
out["current_xlm_balance"] = dict(collections.Counter("merged" if not x["account"] else x["account"]["xlm"] for x in m).most_common(4))
out["merged"] = sum(1 for x in m if x["merged"])
out["median_opening_fee_stroops"] = statistics.median([int(x["opening"]["fee"]) for x in m if x["opening"] and x["opening"]["fee"]]) if any(x["opening"] for x in m) else None
out["first_payment_operation_count"] = dict(collections.Counter(x["first_payment"]["tx_ops"] for x in m if x["first_payment"]))
out["first_payment_transaction_source"] = dict(collections.Counter(short(x["first_payment"]["tx_src"]) for x in m if x["first_payment"]).most_common(5))
out["first_payment_memo"] = dict(collections.Counter(str(x["first_payment"]["memo"])[:20] for x in m if x["first_payment"]).most_common(5))
out["num_sponsored"] = dict(collections.Counter(x["account"]["num_sponsored"] if x["account"] else None for x in m))
out["opening_dates"] = [min((x["opening"]["t"] for x in m if x["opening"]), default=None), max((x["opening"]["t"] for x in m if x["opening"]), default=None)]
json.dump(out, open(os.path.join(OUTPUT, f"07-analysis-{name}.json"), "w"), indent=1)
for k, v in out.items(): print(k, ":", v)
