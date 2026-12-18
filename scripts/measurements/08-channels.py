# Group channel transactions by memo and inspect a representative transaction for each memo.
import json, os, collections
import horizon as o

d = json.load(open(os.path.join(o.OUTPUT, "05-recipients-A.json")))
channels = sorted(set(x["first_payment"]["tx_src"] for x in d["measurements"] if x["first_payment"]))
txs = {}
for c in channels:
    for r in o.pages(f"{o.HZ}/accounts/{c}/transactions?order=desc&limit=200&include_failed=true", 4):
        txs[r["hash"]] = dict(t=r["created_at"], src=r["source_account"], memo=r.get("memo"), ok=r["successful"], ops=r["operation_count"],
                              fee=r["fee_charged"], fee_account=r.get("fee_account"), result_xdr=r["result_xdr"])
memo = collections.defaultdict(list)
for h, r in txs.items(): memo[str(r["memo"])].append(h)
summary = {}
for m, hs in sorted(memo.items(), key=lambda kv: -len(kv[1])):
    hs.sort(key=lambda h: txs[h]["t"])
    example = next((h for h in hs if txs[h]["ok"]), hs[0])
    ops = o.recs(o.get(f"{o.HZ}/transactions/{example}/operations"))
    senders = collections.Counter(x.get("from") or x.get("funder") or x.get("source_account") for x in ops)
    summary[m] = dict(transactions=len(hs), failed=sum(1 for h in hs if not txs[h]["ok"]), first=txs[hs[0]]["t"], last=txs[hs[-1]]["t"],
                   example_transaction=example, senders=dict(senders), operation_types=[x["type"] for x in ops],
                   example_amounts=[x.get("amount") for x in ops], assets=[x.get("asset_code") for x in ops])
    print(m, len(hs), summary[m]["failed"], summary[m]["first"][:10], summary[m]["last"][:10], {o.short(k): v for k, v in senders.items()}, summary[m]["example_amounts"], summary[m]["assets"])
json.dump(dict(channels=channels, memo_summary=summary, transactions=txs), open(os.path.join(o.OUTPUT, "08-channels.json"), "w"), indent=1)
