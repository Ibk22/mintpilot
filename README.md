# MintPilot

MintPilot is an AI agent console that runs an NFT collection business on BNB Chain: it monitors every collection live, prepares each night's launch by itself for the owner's approval, and tracks all revenue in one place — the exact operation its owner already runs by hand every night, turned into one app. It manages a live operation of 34 collections with 15,691 mints counted live on 2026-11-25 and real paid-mint revenue already earned and swept on chain.

## What it does

1. **Live dashboard** — every collection's minted count, contract balance and mint velocity (mint events over the trailing 7 days, per day), read live from BSC, with a revenue panel showing what is waiting in each contract plus estimated lifetime mint revenue derived on chain (paid mints × current mint price).
2. **Launch wizard + agent loop** — the agent prepares tonight's launch package by itself: theme from the queue, pixel art, metadata, initcode and the predicted CREATE2 address, presented for one approval. The wizard never deploys, mints, signs or broadcasts anything: an approved package is handed to the owner's Binance wallet flow to sign. **Judge mode** (below) runs the same flow for real on BSC testnet.
3. **Insights feed** — plain-language notes from the agent (for example, "Dragon is minting twice as fast as Pixiu", "0.0008 BNB is waiting in Pixiu"), computed rule-based from the same live reads as the dashboard and shown above it. A rule whose data is unavailable produces no note rather than a guess.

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

## Judge mode — the full flow on BSC testnet

The panel below the wizard runs the identical launch flow **for real on BSC
testnet (chain 97)**, so judges can execute it end to end: deploy the mock
Agent ID, prepare a collection, approve it, deploy it through the same
CREATE2 factory (`0x4e59b44847b379578588920cA78FbF26c0B4956C`, live on
testnet), then mint from it and watch `tokenURI` resolve to the on-chain
metadata. Only three things change versus mainnet:

- **Network** — chain 97 via `JUDGE_RPC` (default
  `https://bsc-testnet-rpc.publicnode.com`; the Binance testnet seeds are
  unreachable from some networks).
- **Owner/payout** — a dedicated **testnet-only deployer key** generated for
  this purpose, kept in `data/judge-deployer.json` (gitignored, mode 0600).
  It holds no mainnet assets and must never be funded on mainnet. Signing is
  done with Foundry's `cast` (`CAST_PATH` if it lives elsewhere).
- **Agent ID gate** — the real Binance .ai Agent ID contract exists only on
  mainnet, so testnet packages point the gate at `judge/MockAgentID.sol`, a
  minimal stand-in whose `balanceOf` returns 1 for everyone. It performs no
  identity check and must never be used on mainnet.

The deployer needs a little testnet BNB for gas — about 0.02 tBNB covers
the mock deploy, a collection deploy and test mints. tBNB is free from the
BSC testnet faucets (e.g. testnet.bnbchain.org); the panel shows the
deployer's live balance and refuses to broadcast at zero rather than
failing mid-flow. Judge state is scoped to the RPC it was produced
against (`data/judge*`, gitignored), so a rehearsal against a local node
can never masquerade as a testnet deployment.

Status at the last build session (2026-11-25): the complete flow —
mock deploy → prepare → approve → CREATE2 deploy landing exactly on the
predicted address → free first mint → paid mint at the contract's own
`cost()` → `tokenURI` decoding to the token's JSON metadata — was executed
and verified against a local mirror etched with the real testnet factory
code. The one step outstanding is the same broadcast against the public
testnet, which waits only on faucet funding for the deployer address
shown in the panel.

API: `GET /api/judge`, `POST /api/judge/mock`, `POST /api/judge/prepare`,
`POST /api/judge/approve` / `/reject`, `POST /api/judge/deploy`,
`POST /api/judge/mint`.

## Deliberately out of scope

- No in-app wallet signing or sweeping of real funds.
- BSC only — depth on one chain, no second chain.
- No chat interface for the agent in v1.

## Hackathon note

MintPilot is a new project built for **Kiroween 2026** (Devpost), category **Frankenstein** — an AI agent, smart contracts and a live ops dashboard stitched into one tool. The app, dashboard and agent layer are new work built in the submission window (30 October – 4 December 2026) using Kiro; the `/.kiro` directory at the root of this repo holds the specs and steering docs that drive the build.

**Disclosure of pre-existing work:** the NFT contract template (the template-withdrawable standard) and the 35 live collections predate the hackathon. They are pre-existing assets that this new app manages, and they are disclosed as such in the submission.

## Licence

MIT — see [LICENSE](LICENSE).
