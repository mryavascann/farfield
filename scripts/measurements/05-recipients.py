# Measure recipients. Arguments are GROUP SOURCE AMOUNTS SAMPLE_SIZE (comma-separated amounts or "*").
import json, os, sys, random, collections
import horizon as o

name, source, amounts_filter, n = sys.argv[1], sys.argv[2], sys.argv[3], int(sys.argv[4])
k = json.load(open(os.path.join(o.OUTPUT, "03-sources.json")))[source]
outgoing = k["outgoing"]
if amounts_filter != "*":
    tset = set(float(x) for x in amounts_filter.split(","))
    outgoing = [r for r in outgoing if float(r["amt"]) in tset]
recipients = sorted(set(r["to"] for r in outgoing))
random.seed(11)
sample = recipients if len(recipients) <= n else random.sample(recipients, n)
PAY = ("payment", "path_payment_strict_send", "path_payment_strict_receive")
results = []
for a in sample:
    ops = o.recs(o.get(f"{o.HZ}/accounts/{a}/operations?order=asc&limit=100&join=transactions"))
    account = o.get(f"{o.HZ}/accounts/{a}")
    ca = next((x for x in ops if x["type"] == "create_account" and x["account"] == a), None)
    ct = next((x for x in ops if x["type"] == "change_trust" and x.get("asset_code") == "USDC" and x.get("asset_issuer") == o.USDC_ISS and x.get("trustor") == a), None)
    bs = next((x for x in ops if x["type"] == "begin_sponsoring_future_reserves" and x.get("sponsored_id") == a), None)
    first_payment = next((x for x in ops if x["type"] == "payment" and x.get("to") == a and x.get("from") == source), None)
    first_incoming_usdc = next((x for x in ops if x["type"] in PAY and x.get("to") == a and x.get("asset_code") == "USDC"), None)
    outgoing = [x for x in ops if (x["type"] in PAY and x.get("from") == a) or (x["type"] == "account_merge" and x.get("account") == a)
             or (x["type"] == "invoke_host_function" and x.get("source_account") == a)]
    subsequent = [x for x in outgoing if first_payment and x["created_at"] >= first_payment["created_at"]]
    def describe(x):
        if not x: return None
        tx = x.get("transaction", {})
        return dict(t=x["created_at"], type=x["type"], frm=x.get("from") or x.get("funder") or x.get("source_account"), to=x.get("to") or x.get("into"),
                    amt=x.get("amount") or x.get("starting_balance"), asset=x.get("asset_code"), memo=tx.get("memo"), memo_type=tx.get("memo_type"),
                    tx=x["transaction_hash"], tx_src=tx.get("source_account"), tx_ops=tx.get("operation_count"), fee=tx.get("fee_charged"),
                    sponsor=x.get("sponsor"))
    bal = None
    if account:
        bal = dict(usdc=next((b["balance"] for b in account["balances"] if b.get("asset_code") == "USDC" and b.get("asset_issuer") == o.USDC_ISS), None),
                   xlm=next((b["balance"] for b in account["balances"] if b["asset_type"] == "native"), None),
                   sponsor=account.get("sponsor"), num_sponsored=account.get("num_sponsored"), subentry=account.get("subentry_count"),
                   usdc_tl_sponsor=next((b.get("sponsor") for b in account["balances"] if b.get("asset_code") == "USDC"), None))
    results.append(dict(acc=a, n_ops=len(ops), opening=describe(ca), trustline=describe(ct), begin_sponsoring=describe(bs), first_payment=describe(first_payment), first_incoming_usdc=describe(first_incoming_usdc),
                      source_payments=[dict(t=r["t"], amt=r["amt"]) for r in k["outgoing"] if r["to"] == a],
                      outgoing=[describe(x) for x in subsequent], account=bal, merged=account is None))
json.dump(dict(group=name, source=source, amounts_filter=amounts_filter, recipient_count=len(recipients), sample_size=len(sample), recipients=recipients, measurements=results),
          open(os.path.join(o.OUTPUT, f"05-recipients-{name}.json"), "w"), indent=1)
print(name, "recipients", len(recipients), "sample size", len(sample))
