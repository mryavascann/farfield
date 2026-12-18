# Inspect large transactions and compare the accounts opened by GA7KA6 with group B payments.
import json, os, collections
import horizon as o

out = {}
for a in ["GDEQNLXP6VGIXIBQHEHJHA6LPNEKN5KFJY7BNNMSM7K3IMNTYMCPMURX", "GB67WOF2472KJRFXWXEWYE76BCW6BAAARPE5VZQNEKX43P5GNSCJBWHE"]:
    rs = o.pages(f"{o.HZ}/accounts/{a}/transactions?order=desc&limit=200&include_failed=true", 12)
    big = [r for r in rs if r["operation_count"] >= 85]
    if big:
        ops = o.recs(o.get(f"{o.HZ}/transactions/{big[0]['hash']}/operations?limit=200"))
        out[a] = dict(batches=len(big), first=min(r["created_at"] for r in big), last=max(r["created_at"] for r in big), source=dict(collections.Counter(r["source_account"] for r in big)),
                      example_operation_types=dict(collections.Counter(x["type"] for x in ops)), example_memo=big[0].get("memo"), example_operations=[{k: x.get(k) for k in ("type", "from", "to", "amount", "asset_code", "source_account")} for x in ops[:3]])
        print(o.short(a), out[a]["batches"], out[a]["first"], out[a]["last"], {o.short(k): v for k, v in out[a]["source"].items()}, out[a]["example_operation_types"], out[a]["example_operations"][:2])
FUNDER = "GA7KA6DX6THNU3MIJ62ZGPZ42EJIPOW4KET7B6PPZ7TGJN3IFCQC6PFN"
rs = o.pages(f"{o.HZ}/accounts/{FUNDER}/payments?order=desc&limit=200", 15)
ca = [r for r in rs if r["type"] == "create_account" and r["funder"] == FUNDER]
k = json.load(open(os.path.join(o.OUTPUT, "03-sources.json")))["GB67WOF2472KJRFXWXEWYE76BCW6BAAARPE5VZQNEKX43P5GNSCJBWHE"]
recipients = set(r["to"] for r in k["outgoing"])
opened = set(r["account"] for r in ca)
by_month = collections.Counter(r["created_at"][:7] for r in ca)
paid_by_month = collections.Counter(r["created_at"][:7] for r in ca if r["account"] in recipients)
print("GA7KA6 records", len(rs), rs[-1]["created_at"] if rs else None, rs[0]["created_at"] if rs else None, "create_account", len(ca), "balance", collections.Counter(r["starting_balance"] for r in ca).most_common(2))
print("opened / paid by GB67WO per month:", [(m, by_month[m], paid_by_month[m]) for m in sorted(by_month)])
print("GB67WO recipients opened by GA7KA6:", len(recipients & opened), "/", len(recipients))
out["GA7KA6"] = dict(records=len(rs), range_utc=[rs[-1]["created_at"], rs[0]["created_at"]] if rs else None, opened=len(ca), by_month=dict(by_month), paid_by_month=dict(paid_by_month),
                     group_b_recipients=len(recipients), group_b_opened_by_funder=len(recipients & opened), types=dict(collections.Counter(r["type"] for r in rs)),
                     openings=[dict(acc=r["account"], t=r["created_at"], bal=r["starting_balance"]) for r in ca])
json.dump(out, open(os.path.join(o.OUTPUT, "09-additional.json"), "w"), indent=1)
