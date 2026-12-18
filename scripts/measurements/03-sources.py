# Summarise USDC payments by candidate source. Arguments are MAX_PAGES ADDRESS [ADDRESS ...].
import json, os, sys, collections
import horizon as o

max_pages = int(sys.argv[1])
path = os.path.join(o.OUTPUT, "03-sources.json")
try:
    data = json.load(open(path))
except Exception:
    data = {}
for a in sys.argv[2:]:
    rs = o.pages(f"{o.HZ}/accounts/{a}/payments?order=desc&limit=200", max_pages)
    outgoing = [r for r in rs if r["type"] == "payment" and r["from"] == a and r.get("asset_code") == "USDC" and r.get("asset_issuer") == o.USDC_ISS]
    incoming = [r for r in rs if r["type"] in ("payment",) and r.get("to") == a and r.get("asset_code") == "USDC"]
    recipients = collections.Counter(r["to"] for r in outgoing)
    amounts = collections.Counter(r["amount"] for r in outgoing)
    tx = collections.Counter(r["transaction_hash"] for r in outgoing)
    days = collections.Counter(r["created_at"][:10] for r in outgoing)
    types = collections.Counter(r["type"] for r in rs)
    print("==", a, "records", len(rs), (rs[-1]["created_at"][:10], rs[0]["created_at"][:10]) if rs else None, dict(types))
    print("   outgoing USDC", len(outgoing), "distinct recipients", len(recipients), "total", round(sum(float(r["amount"]) for r in outgoing), 2), "incoming", len(incoming), round(sum(float(r["amount"]) for r in incoming), 2))
    print("   amounts", amounts.most_common(8))
    print("   most payments per transaction", tx.most_common(3)[:3] and [c for _, c in tx.most_common(3)])
    print("   days", days.most_common(6))
    print("   incoming sources", collections.Counter(r["from"] for r in incoming).most_common(4))
    data[a] = dict(records=len(rs), range_utc=[rs[-1]["created_at"], rs[0]["created_at"]] if rs else None, types=dict(types),
                  outgoing=[dict(to=r["to"], amt=r["amount"], t=r["created_at"], tx=r["transaction_hash"]) for r in outgoing],
                  incoming=[dict(frm=r["from"], amt=r["amount"], t=r["created_at"]) for r in incoming])
json.dump(data, open(path, "w"), indent=1)
