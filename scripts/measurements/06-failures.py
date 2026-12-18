# Decode result_xdr for failed transactions. Arguments are MAX_PAGES ADDRESS [ADDRESS ...].
import json, os, sys, base64, struct, collections
import horizon as o

TX = {0: "tx_success", -1: "tx_failed", -2: "tx_too_early", -3: "tx_too_late", -4: "tx_missing_operation", -5: "tx_bad_seq", -6: "tx_bad_auth",
      -7: "tx_insufficient_balance", -8: "tx_no_account", -9: "tx_insufficient_fee", -10: "tx_bad_auth_extra", -11: "tx_internal_error",
      -12: "tx_not_supported", 1: "tx_fee_bump_inner_success", -13: "tx_fee_bump_inner_failed", -14: "tx_bad_sponsorship", -15: "tx_bad_min_seq_age_or_gap", -16: "tx_malformed", -17: "tx_soroban_invalid"}
PAY = {0: "op_success", -1: "op_malformed", -2: "op_underfunded", -3: "op_src_no_trust", -4: "op_src_not_authorized", -5: "op_no_destination",
       -6: "op_no_trust", -7: "op_not_authorized", -8: "op_line_full", -9: "op_no_issuer"}
OPC = {-1: "op_bad_auth", -2: "op_no_source_account", -3: "op_not_supported", -4: "op_too_many_subentries", -5: "op_exceeded_work_limit", -6: "op_too_many_sponsoring"}


def decode(b64):
    b = base64.b64decode(b64)
    p = 8
    code = struct.unpack(">i", b[p:p + 4])[0]
    p += 4
    codes = [TX.get(code, str(code))]
    if code in (1, -13):
        p += 32 + 8
        code = struct.unpack(">i", b[p:p + 4])[0]
        p += 4
        codes.append(TX.get(code, str(code)))
    if code in (0, -1):
        n = struct.unpack(">I", b[p:p + 4])[0]
        p += 4
        for _ in range(n):
            c = struct.unpack(">i", b[p:p + 4])[0]
            p += 4
            if c != 0:
                codes.append(OPC.get(c, str(c)))
                continue
            t = struct.unpack(">i", b[p:p + 4])[0]
            p += 4
            inner = struct.unpack(">i", b[p:p + 4])[0]
            p += 4
            if t == 1:
                codes.append("payment:" + PAY.get(inner, str(inner)))
            elif t == 0:
                codes.append("create_account:" + str(inner))
            else:
                codes.append(f"optype{t}:{inner}")
                break
    return codes


max_pages = int(sys.argv[1])
data = {}
for a in sys.argv[2:]:
    rs = o.pages(f"{o.HZ}/accounts/{a}/transactions?order=desc&limit=200&include_failed=true", max_pages)
    failed = [r for r in rs if not r["successful"]]
    codes = collections.Counter()
    example = []
    for r in failed:
        try:
            k = decode(r["result_xdr"])
        except Exception as e:
            k = ["undecodable"]
        codes[" / ".join(k)] += 1
        example.append(dict(t=r["created_at"], hash=r["hash"], src=r["source_account"], ops=r["operation_count"], codes=k, memo=r.get("memo")))
    sources = collections.Counter(r["source_account"] for r in rs)
    feebump = sum(1 for r in rs if r.get("fee_account") and r.get("fee_account") != r["source_account"])
    print("==", a, "transactions", len(rs), (rs[-1]["created_at"][:10], rs[0]["created_at"][:10]) if rs else None, "failed", len(failed), "fee-bump", feebump)
    print("   transaction sources", [(o.short(k), c) for k, c in sources.most_common(4)])
    print("   operation count distribution", collections.Counter(r["operation_count"] for r in rs).most_common(5))
    for k, c in codes.most_common(10): print("   ", c, k)
    data[a] = dict(transactions=len(rs), failed=example, codes=dict(codes), sources=dict(sources), feebump=feebump,
                  average_fee=sum(int(r["fee_charged"]) for r in rs) / max(1, len(rs)))
json.dump(data, open(os.path.join(o.OUTPUT, "06-failures.json"), "w"), indent=1)
