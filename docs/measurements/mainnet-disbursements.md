# Account opening and first payment on Stellar mainnet

On 18 December 2026 we measured the time from account creation to the first payment from a particular source. We also checked how many accounts opened by one funder received USDC from the sources we could trace. All dates below are UTC.

## Results

| Group | Qualifying USDC payment | Payment dates in 2026 | Distinct recipients | Sample | Visible opening and payment | Over 24 hours | Longest wait, rounded |
|---|---:|---|---:|---:|---:|---:|---:|
| A | 240 | 8 July–17 August | 497 | 100 | 96 | 26 (27%) | 18 days |
| B | 100 | 13 January–30 June | 466 | 90 | 90 | 3 (3%) | 14 days |
| C | 50 | 14–15 May | 197 | 60 | 59 | 1 (2%) | 21 days |

In all 245 visible pairs, the opening transaction created the USDC trustline and a separate transaction delivered the first payment. Some accounts received 0.01 or 0.1 USDC before a larger transfer, giving a sequence of 2–3 transactions. Each setup committed 1.5–2 XLM. The sponsor reserved 1.5 XLM for the account and trustline, and group B also received a 0.5 XLM starting balance.

| Accounts opened by `GA7KA6…6PFN` from December 2025 through June 2026 | Count |
|---|---:|
| Distinct accounts opened | 1,039 |
| Matched to a payment from A–E (all matches from B) | 536 |
| Additional accounts paid by the treasury that funded A and B | 2 |
| Total matched | 538 |
| No matching USDC payment from these sources | 501 (48%) |

**Scope.** A missing match leaves payments from other sources, activity outside the available Horizon history and off-chain registration outcomes unknown.

## Public accounts

The six most frequent `sdp-` memos in the channel scan each had a different payment source in the transaction inspected for that memo. The letters identify accounts only. The channel counts include failed transactions.

| Group | Memo | Channel transactions | Payment source (owner not published) |
|---|---|---:|---|
| A | `sdp-cf97ad88a556` | 1,772 | `GDEQNLXP6VGIXIBQHEHJHA6LPNEKN5KFJY7BNNMSM7K3IMNTYMCPMURX` |
| B | `sdp-7d268ced827b` | 1,169 | `GB67WOF2472KJRFXWXEWYE76BCW6BAAARPE5VZQNEKX43P5GNSCJBWHE` |
| C | `sdp-71173b8801cf` | 249 | `GBUB47C763ZDDJJWMSXKZYVIE3DEXO3IIB4Q2PHPRK7MS35GOXRGG72W` |
| D | `sdp-2f3fb32b9bef` | 346 | `GCHH4LNEYF66JXMI7ZAATG2FRCPN6XLBOHD22XHL2J7UXREBKR47FYEW` |
| E | `sdp-d1f12a57ab97` | 181 | `GDEPAWHBWSKSIQ5NPH3QGYZV7332H3PE5PDOYZRUL45MYQJQ257GIWNH` |
| F | `sdp-a39147e747b3` | 135 | `GCG4NWGELLALMY2FQZA4OT5ZKR6XQQMOMVGFDYSDVM5S6X6X7XK5HDXK` |

- Group B account funder (owner not published) — `GA7KA6DX6THNU3MIJ62ZGPZ42EJIPOW4KET7B6PPZ7TGJN3IFCQC6PFN`
- Shared treasury (owner not published) — `GBPHTKJ2VQDJJKJDOACNV4GBMJU5GHU2SUX7RWBI3UVHAVBTVN4BX5UV`
- Mainnet USDC issuer used for the payment filter — `GA5ZSEJYB37JRC5AVCIA5MOP4RHTM335X2KGX3IHOJAPP5RE34K4KZVN`

## Method

The [Python scripts](../../scripts/measurements/) use read-only GET requests to `https://horizon.stellar.org`. The original source histories spanned 8 November 2025 to 18 December 2026. The dates in the first table describe the qualifying transfers, which can be later than the first payment.

1. **Find candidate sources.** We listed `create_account` operations from `/accounts/{id}/payments?order=desc&limit=200&join=transactions`. Two funders opened 7,162 and 11,831 accounts in the pages scanned. Scripts 02 and 04 sampled 450 and 80 entries and checked each account's earliest 50 payment records for incoming USDC.
2. **Identify distribution accounts.** Starting with A, we took the transaction sources of its sampled first payments as the 10 submission channels. Script 08 read up to four pages per channel from `/accounts/{id}/transactions?order=desc&limit=200&include_failed=true`, deduplicated hashes and grouped them by memo. For each memo it looked up the earliest successful example when available at `/transactions/{hash}/operations`. The payment operation's `from` identifies the distributor. The memos above match `^sdp-[0-9a-f]{12}$`.
3. **Select recipients.** Script 03 reads `/accounts/{id}/payments?order=desc&limit=200` and keeps outgoing `payment` operations for USDC with the issuer above. Script 05 filters by the amount in the table, sorts unique destinations and draws each sample with Python's `random.seed(11)`.
4. **Measure waits.** For each recipient, script 05 reads `/accounts/{id}/operations?order=asc&limit=100&join=transactions` and `/accounts/{id}`. It pairs `create_account` with the first visible `payment` from the group address, including small payments, and compares the opening and `change_trust` transaction hashes. We subtract the two event timestamps and count waits strictly longer than 24 hours among complete pairs.
5. **Match accounts.** Script 09 reads up to 15 pages of the funder's payments. The summary selects distinct accounts created by that funder from 1 December 2025 through 30 June 2026 inclusive. It checks destinations across the available payment history through the scan date, counting each account once. The saved payment histories cover A–E and the treasury. F appears only in the channel scan and is excluded from this comparison.

## Reproduce the measurements

Use Python 3.11 or newer with the standard library. Run these commands from the repository root with internet access. They start from the public addresses above, so the discovery scan is optional.

```sh
cd scripts/measurements
python 03-sources.py 12 GDEQNLXP6VGIXIBQHEHJHA6LPNEKN5KFJY7BNNMSM7K3IMNTYMCPMURX GB67WOF2472KJRFXWXEWYE76BCW6BAAARPE5VZQNEKX43P5GNSCJBWHE GBUB47C763ZDDJJWMSXKZYVIE3DEXO3IIB4Q2PHPRK7MS35GOXRGG72W
python 03-sources.py 12 GCHH4LNEYF66JXMI7ZAATG2FRCPN6XLBOHD22XHL2J7UXREBKR47FYEW GDEPAWHBWSKSIQ5NPH3QGYZV7332H3PE5PDOYZRUL45MYQJQ257GIWNH GBPHTKJ2VQDJJKJDOACNV4GBMJU5GHU2SUX7RWBI3UVHAVBTVN4BX5UV
python 05-recipients.py A GDEQNLXP6VGIXIBQHEHJHA6LPNEKN5KFJY7BNNMSM7K3IMNTYMCPMURX 240 100
python 05-recipients.py B GB67WOF2472KJRFXWXEWYE76BCW6BAAARPE5VZQNEKX43P5GNSCJBWHE 100 90
python 05-recipients.py C GBUB47C763ZDDJJWMSXKZYVIE3DEXO3IIB4Q2PHPRK7MS35GOXRGG72W 50 60
python 08-channels.py
python 09-additional.py
python summary.py
```

The scripts keep JSON results and cached responses in the ignored `results/` directory. Script 03 accumulates sources across calls. The summary runs locally. A fresh scan can differ as Horizon's history shifts and accounts receive new payments.

For the original discovery steps, failure codes and detailed group statistics, run these additional commands in the same directory.

```sh
python 01-openings.py 60
python 02-first-payments.py
python 04-autumn-sample.py
python 06-failures.py 12 GDEQNLXP6VGIXIBQHEHJHA6LPNEKN5KFJY7BNNMSM7K3IMNTYMCPMURX GB67WOF2472KJRFXWXEWYE76BCW6BAAARPE5VZQNEKX43P5GNSCJBWHE GBUB47C763ZDDJJWMSXKZYVIE3DEXO3IIB4Q2PHPRK7MS35GOXRGG72W
python 07-analysis.py A
python 07-analysis.py B
python 07-analysis.py C
```

The summary logic has unit tests that need no network:

```sh
python -m unittest discover -s scripts/measurements -p "test_*.py"
```
