# MintPilot

MintPilot is an AI agent console that runs an NFT collection business on BNB Chain: it monitors every collection live, prepares each night's launch by itself for the owner's approval, and tracks all revenue in one place — the exact operation its owner already runs by hand every night, turned into one app. It manages a live operation of 35 collections with 15,422 mints counted on 2026-11-20 and real paid-mint revenue already earned and swept on chain.

## What it does

1. **Live dashboard** — every collection's minted count, contract balance and mint velocity (mint events over the trailing 7 days, per day), read live from BSC, with a revenue panel showing what is waiting in each contract plus estimated lifetime mint revenue derived on chain (paid mints × current mint price).
2. **Launch wizard + agent loop** — the agent prepares tonight's launch package by itself: theme from the queue, pixel art, metadata, initcode and the predicted CREATE2 address, presented for one approval. The wizard never deploys, mints, signs or broadcasts anything: an approved package is handed to the owner's Binance wallet flow to sign. Judge-mode testnet deploy is the next step (see the spec) — not built yet.
3. **Insights feed** — plain-language notes from the agent (for example, "Dragon is minting twice as fast as Pixiu", "0.0008 BNB is waiting in Pixiu"). Rule-based for v1.

## Run the dashboard

```bash
node server.js
```

Then open http://localhost:4173. No dependencies and no build step — plain
Node (18+). The server reads every number live from BNB Chain at request
time (raw JSON-RPC against a public BSC endpoint) and never signs or sends
anything. Optional environment variables: `PORT` (default 4173) and
`BSC_RPC` (default https://bsc-dataseed.binance.org). Mint velocity is
counted from on-chain mint events via `eth_getLogs`; the default public
endpoint refuses log queries, so velocity shows as unavailable unless
`BSC_RPC` points at a log-capable endpoint. The collection registry lives
in `collections.json`.

## Launch wizard

The wizard panel sits above the collections table. The flow, in order:

1. **Theme** — the next unlaunched theme from `launch-queue.json` (six fresh
   Chinese luck/wealth themes, each with its own 12×12 pixel-art quadrant,
   story and form names). Any queued theme can be picked instead.
2. **Terms** — max supply, free supply, mint price and max per wallet,
   prefilled with the standing economics (888 supply, 88 free, 0.0005 BNB,
   5/wallet). Fixed by the template standard: payout is immutable, 5%
   ERC-2981 royalty to payout, Agent ID gate, revenue held in the contract
   until `withdraw()`.
3. **Preview** — "Generate launch package" writes the contract source from
   the template, compiles it with solc 0.8.24 (same flags as the nightly
   builds) when solc is available, and predicts the deployment address with
   CREATE2 (salt = keccak256 of `"<slug>-v1"`, factory
   `0x4e59b44847b379578588920cA78FbF26c0B4956C`). The preview shows the
   predicted address, salt, initcode hash, bytecode sizes and the factory
   calldata, plus a link to the generated source. Keccak-256 is implemented
   in pure JS (`lib/keccak.js`, no dependencies) and is tested against the
   Guardian Lion build record: `node lib/keccak.test.js`.
4. **Approval** — Approve or Reject (with an optional reason). The decision
   is recorded in `data/launch-plan.json`; the prepared package (source,
   `build_info.json`, `calldata.txt`) is saved under
   `data/launches/<slug>/`. Nothing is deployed or broadcast at any point.

Without solc the package is still prepared (source + terms) but no predicted
address is shown — the preview says so rather than inventing one. Set
`SOLC_PATH` if solc lives somewhere else. Runtime state under `data/` is
gitignored.

API: `GET /api/launch` (queue + plan + constants), `POST /api/launch/prepare`
`{slug?, terms?}`, `POST /api/launch/approve` / `/reject` `{slug, reason?}`,
`GET /api/launch/source/:slug`.

## Deliberately out of scope

- No in-app wallet signing or sweeping of real funds.
- BSC only — depth on one chain, no second chain.
- No chat interface for the agent in v1.

## Hackathon note

MintPilot is a new project built for **Kiroween 2026** (Devpost), category **Frankenstein** — an AI agent, smart contracts and a live ops dashboard stitched into one tool. The app, dashboard and agent layer are new work built in the submission window (30 October – 4 December 2026) using Kiro; the `/.kiro` directory at the root of this repo holds the specs and steering docs that drive the build.

**Disclosure of pre-existing work:** the NFT contract template (the template-withdrawable standard) and the 35 live collections predate the hackathon. They are pre-existing assets that this new app manages, and they are disclosed as such in the submission.

## Licence

MIT — see [LICENSE](LICENSE).
