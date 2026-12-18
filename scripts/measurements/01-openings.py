# List accounts opened by each funder. Pass a page limit to override the default of 60.
import json, os, sys, collections
import horizon as o


FUNDERS = {
    "GC3XQ7": "GC3XQ7GM6XO36MORCS2SRHHEC2G52FMO4FHPLKUG76EKMTF73ZRH4HWR",
    "GCZGSF": "GCZGSFPITKVJPJERJIVLCQK5YIHYTDXCY45ZHU3IRCUC53SXSCAL44JV",
    "GDR5FQ": "GDR5FQGB5PCTTGZEURKT6ORMPIITO3457WXZ227AF77YJDQVOTRSWXHP",
}
MAX_PAGES = int(sys.argv[1]) if len(sys.argv) > 1 else 60
results = {}
for name, a in FUNDERS.items():
    url = f"{o.HZ}/accounts/{a}/payments?order=desc&limit=200&join=transactions"
    rs = o.pages(url, MAX_PAGES)
    ca = [dict(acc=r["account"], t=r["created_at"], bal=r["starting_balance"], funder=r["funder"], tx=r["transaction_hash"],
               ops=r.get("transaction", {}).get("operation_count"), src=r.get("transaction", {}).get("source_account"))
          for r in rs if r["type"] == "create_account" and r["funder"] == a]
    types = collections.Counter(r["type"] for r in rs)
    print(name, len(rs), "records", rs[-1]["created_at"] if rs else None, "->", rs[0]["created_at"] if rs else None, dict(types), "create_account (as funder):", len(ca))
    results[name] = dict(address=a, records=len(rs), range_utc=[rs[-1]["created_at"], rs[0]["created_at"]] if rs else None, types=dict(types), opened=ca,
                     usdc_sent=[dict(to=r["to"], amt=r["amount"], t=r["created_at"]) for r in rs if r["type"] == "payment" and r.get("asset_code") == "USDC" and r["from"] == a])
json.dump(results, open(os.path.join(o.OUTPUT, "01-openings.json"), "w"), indent=1)
