# Sample new accounts and count the sources of their first incoming USDC payments.
import json, os, random, collections
import horizon as o

random.seed(42)
d = json.load(open(os.path.join(o.OUTPUT, "01-openings.json")))
sample = []
v = d["GCZGSF"]["opened"]
sample += [("GCZGSF", x) for x in random.sample(v, 200)]
sample += [("GCZGSF_jun30", x) for x in random.sample([x for x in v if x["t"].startswith("2026-06-30")], 50)]
sample += [("GCZGSF_dec25", x) for x in random.sample([x for x in v if "2025-12-21" <= x["t"][:10] <= "2025-12-28"], 50)]
dc = d["GC3XQ7"]["opened"]
sample += [("GC3XQ7", x) for x in random.sample(dc, 150)]
results = []
for label, x in sample:
    rs = o.recs(o.get(f"{o.HZ}/accounts/{x['acc']}/payments?order=asc&limit=50"))
    incoming = [r for r in rs if r["type"] in ("payment", "path_payment_strict_send", "path_payment_strict_receive") and r.get("to") == x["acc"]]
    outgoing = [r for r in rs if r["type"] in ("payment", "path_payment_strict_send", "path_payment_strict_receive", "account_merge") and (r.get("from") == x["acc"] or r.get("account") == x["acc"] and r["type"] == "account_merge")]
    def summary(r):
        return dict(t=r["created_at"], type=r["type"], frm=r.get("from"), to=r.get("to") or r.get("into"), amt=r.get("amount"),
                    asset=(r.get("asset_code") or r.get("asset_type") or r["type"]) + ":" + (r.get("asset_issuer", "") or "")[:6], tx=r["transaction_hash"])
    results.append(dict(label=label, acc=x["acc"], opened_at=x["t"], incoming=[summary(r) for r in incoming], outgoing=[summary(r) for r in outgoing], n=len(rs)))
json.dump(results, open(os.path.join(o.OUTPUT, "02-first-payments.json"), "w"), indent=1)
for label in ["GCZGSF", "GCZGSF_jun30", "GCZGSF_dec25", "GC3XQ7"]:
    g = [x for x in results if x["label"] == label]
    usd = [x for x in g if any(p["asset"].startswith("USDC:GA5ZSE") for p in x["incoming"])]
    first = collections.Counter(next(p["frm"] for p in x["incoming"] if p["asset"].startswith("USDC:GA5ZSE")) for x in usd)
    print(label, len(g), "received USDC:", len(usd), "received any payment:", sum(1 for x in g if x["incoming"]))
    for a, c in first.most_common(8):
        print("   ", a, c)
