# Check the first USDC sources for an additional sample from autumn 2026.
import json, os, random, collections
import horizon as o

random.seed(7)
d = json.load(open(os.path.join(o.OUTPUT, "01-openings.json")))
dc = [x for x in d["GC3XQ7"]["opened"] if "2026-09-25" <= x["t"][:10] <= "2026-11-10"]
sample = random.sample(dc, 80)
out = []
src = collections.Counter()
amt = collections.defaultdict(list)
for x in sample:
    rs = o.recs(o.get(f"{o.HZ}/accounts/{x['acc']}/payments?order=asc&limit=50"))
    u = [r for r in rs if r["type"] == "payment" and r.get("to") == x["acc"] and r.get("asset_code") == "USDC"]
    out.append(dict(acc=x["acc"], opened_at=x["t"], first_usdc=(dict(frm=u[0]["from"], amt=u[0]["amount"], t=u[0]["created_at"]) if u else None), n=len(rs)))
    if u:
        src[u[0]["from"]] += 1
        amt[u[0]["from"]].append(u[0]["amount"])
json.dump(out, open(os.path.join(o.OUTPUT, "04-autumn-sample.json"), "w"), indent=1)
print("sample_size", len(sample), "received USDC", sum(1 for x in out if x["first_usdc"]))
for a, c in src.most_common(10): print(" ", a, c, amt[a][:6])
