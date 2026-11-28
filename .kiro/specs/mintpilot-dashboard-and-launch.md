# Spec: MintPilot dashboard + agent launch flow

Status: starter spec (Kiroween 2026, build window 30 Oct – 4 Dec 2026).
This spec covers the first two core features from the concept, in build order:
the live dashboard first, then the launch wizard with the agent loop.

## 1. Live dashboard

### Requirements

- Show every collection the owner operates on BNB Chain in one screen.
- For each collection, read live from BSC (read-only):
  - minted count (total supply against the collection's max supply),
  - contract balance (BNB waiting in the contract),
  - mint velocity: mint events (ERC-721 `Transfer` from the zero address)
    over the trailing 7 days, divided by 7, shown as mints/day. Counted via
    `eth_getLogs` in chunks (one query per chunk covers every collection).
    If no configured RPC endpoint serves `eth_getLogs`, velocity is shown
    as unavailable rather than estimated from other data.
- A revenue panel with two parts:
  - what is waiting across all contracts right now (live balances), with the
    per-contract breakdown in the table;
  - estimated lifetime mint revenue per collection and in total. Mint
    revenue is swept out by `withdraw()`, so it cannot be read from
    balances; it is derived as paid mints × current mint price, where paid
    mints = `totalSupply` − `freeClaimed` (the template gives each wallet
    one free first mint, and `freeClaimed` counts them). The panel labels
    this an estimate: the price is owner-adjustable, and secondary-sale
    royalties bypass the contract entirely (marketplaces pay the payout
    address directly), so royalties are not counted. Collections whose
    contracts do not expose `price()`/`freeClaimed()` show revenue as
    unavailable and are excluded from the totals.
- The dashboard replaces the manual nightly counts the owner currently asks
  for by hand; numbers must come from chain reads, never from cached or
  hand-entered figures.
- Read-only on mainnet: the dashboard never signs, sends or sweeps anything.

### Design notes

- Collection registry: the live collection contract addresses in
  `collections.json` (34 collections at the 2026-11-20 reconciliation) are
  pre-existing assets (disclosed in the submission); the app reads them, it
  did not create them.
- Data source: BSC RPC reads (supply, balance, `price`, `freeClaimed`) plus
  recent mint events for velocity. The free Binance dataseed endpoint
  refuses `eth_getLogs` and prunes historical state, so velocity needs a
  log-capable endpoint in `BSC_RPC`; everything else works on the default.

## 2. Launch wizard + agent loop (agent deploy flow)

Status: built 2026-11-22 (prepare + approval). Judge-mode testnet deploy
built 2026-11-25 (see the judge-mode bullet below).

### Requirements

- Each night, the agent prepares tonight's launch package by itself:
  - next theme from the launch theme queue (`launch-queue.json`, six fresh
    Chinese luck/wealth themes, each with a 12×12 pixel-art quadrant,
    story and form names),
  - pixel art for the collection (quadrant mirrored on both axes to a
    24×24 grid, drawn as on-chain SVG rects exactly like the hand-built
    collections),
  - metadata,
  - contract initcode built from the owner's standard template,
  - the predicted CREATE2 address of the new collection.
- The package is presented to the owner for one approval before anything is
  broadcast. Approval is recorded in `data/launch-plan.json`; the package
  (source, `build_info.json`, `calldata.txt`) is saved under
  `data/launches/<slug>/`.
- **Judge mode (built 2026-11-25, `lib/judge.js`):** the same flow deploys
  for real on BSC testnet (chain 97), so judges can trigger a full deploy
  themselves. Implementation notes: the pipeline is reused with testnet
  overrides (owner/payout = a dedicated testnet-only deployer key in
  `data/judge-deployer.json`, gitignored, mode 0600; the Agent ID gate
  points at `judge/MockAgentID.sol`, a testnet-only stand-in, because the
  real Agent ID contract is mainnet-only; the salt preimage gains a
  `-testnet` suffix). Signing uses Foundry's `cast`; judge state is
  scoped per-RPC under `data/judge*` so a local rehearsal can never be
  mistaken for a testnet deployment. Verified end to end on 2026-11-25
  against a local mirror etched with the real testnet factory code:
  mock deploy, prepare, approve, CREATE2 deploy landing exactly on the
  predicted address, free first mint, paid mint at `cost()`, `tokenURI`
  decoding to the token metadata. The public-testnet broadcast uses the
  identical code path and waits only on faucet tBNB for the deployer.
- **Mainnet:** the app prepares only. Broadcasting stays in the owner's
  Binance wallet flow — the app prepares, the wallet signs. There is no
  in-app wallet signing and no sweeping of real funds. Daily mainnet
  launches are stopped by the owner's word since 20 Nov 2026; the wizard
  only ever prepares and presents.

### Design notes

- The contract template used by the wizard (template-withdrawable standard)
  predates the hackathon and is disclosed as a pre-existing asset; the
  wizard, agent loop and dashboard are new work.
- CREATE2 prediction is deterministic: salt = keccak256 of `"<slug>-v1"`,
  initcode = creation bytecode ++ constructor args (owner, payout), factory
  `0x4e59b44847b379578588920cA78FbF26c0B4956C` — the same scheme as the
  nightly `build_collection.py`. Keccak-256 is implemented in pure JS
  (`lib/keccak.js`) and verified against the Guardian Lion build record and
  the Python reference (`node lib/keccak.test.js`). Compilation uses a
  fixed staging path (`data/build/<slug>/`) because solc embeds the source
  path in the metadata hash — a random temp dir would change the predicted
  address on every build.
- Standing mint economics (user's decision, 2026-11-17): supply 888, first
  88 free, 0.0005 BNB after, max 5/wallet, 5% royalty, Agent ID gate.
  Terms are editable in the wizard and validated server-side.

## 3. Insights feed (v1, rule-based)

Status: built 2026-11-25 — `buildInsights` in `server.js`, computed from
the same live reads as the dashboard and returned with `/api/collections`;
rendered above the collections table.

- Plain-language notes generated from dashboard data, e.g. "Dragon is
  minting twice as fast as Pixiu", "0.0008 BNB is waiting in Pixiu".
- Rule-based for v1; a fuller explainer only if time remains in week 3.

## Out of scope for this spec

- In-app signing or sweeping of real funds.
- Any chain other than BSC.
- A chat interface for the agent.
