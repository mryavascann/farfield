# Prototypes carried into this repository

The prototypes below were written on 18 December 2026, inside the submission window (14 December 2026 at 19:00 to 29 December 2026 at 23:00, both UTC+3). No code predates the hackathon.
The table shows which prototype logic we moved into the repository. The original experiments are in the team's private notes.

| Prototype source | Repository file | Logic carried over |
|---|---|---|
| Rust contract `lib.rs` in the prototype's `sozlesme` (contract) crate | [lib.rs](../contracts/disburser/src/lib.rs) | Fund with XLM, call `trust`, transfer USDC |
| `cevrimdisi_imza.mjs` (offline signature) | [trust-auth.ts](../src/core/trust-auth.ts) | Offline V2 authorisation |
| `cevrimdisi_imza.mjs` (offline signature) | [offline.ts](../scripts/lib/offline.ts) | Block network calls while signing |
| `cevrimici_odeme.mjs` (online payment) | [disburser.ts](../src/core/disburser.ts) | Simulate with `record_allow_nonroot`, then `enforce` |
| `cevrimici_odeme.mjs` (online payment) | [force.ts](../scripts/lib/force.ts) | Submit rejection cases to testnet |
| `sep_cekim.mjs` (SEP withdrawal) | [anchor.ts](../src/core/anchor.ts) | SEP-10 login and SEP-24 withdrawal request |
| `etkilesimli.mjs` (interactive form) | [anchor-interactive.ts](../scripts/lib/anchor-interactive.ts) | Simulate the test anchor form |
| `cekim_ode.mjs` (withdrawal payment) | [anchor.ts](../src/core/anchor.ts) and [demo.ts](../scripts/demo.ts) | Pay with the required memo and poll the anchor |
