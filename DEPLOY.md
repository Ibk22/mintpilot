# MintPilot public link — deploy guide (Kiroween 2026)

Prepared Sun 29 Nov 2026, ahead of the Mon 30 Nov 20:00 build session.
Deadline: Fri 4 Dec 2026, 23:00 WAT. Target submit: Thu 3 Dec.

## The call

**Render free tier** is the pick. It is $0, needs no card, and deploys straight
from the GitHub repo with the `render.yaml` in this folder. The one honest
trade-off: a free service sleeps after 15 minutes with no traffic, so the
first judge to open the link after a quiet spell waits ~30-60 seconds while
it wakes. That is acceptable for a demo link and costs nothing.

Fly.io was checked and ruled out: its free tier ended for new accounts in
October 2024. A new account pays from the first second (~$2.19/month for the
smallest machine) and needs a card on file. Railway's $5 trial credit is the
backup if Render ever balks, but Render is the free, no-card route.

## What is already done

- `render.yaml` — free web service, Node 20, build + start commands, all
  non-secret env vars (JUDGE_RPC is the seed endpoint that worked last night:
  `data-seed-prebsc-1-s1.bnbchain.org:8545`).
- `scripts/render-build.sh` — fetches cast (Foundry nightly) and solc 0.8.24
  at deploy time into `.tools/bin/` (gitignored, never committed). Both
  download URLs were verified live on 29 Nov.
- `scripts/cast-bsc.sh` — the gas-price wrapper from the dev box, relocated
  so the host behaves identically (BSC testnet seed enforces a 0.1 gwei
  minimum tip that cast's default estimation undershoots).
- `scripts/render-entrypoint.sh` — restores the judge deployer key from the
  `JUDGE_DEPLOYER_JSON` env secret into `data/judge-deployer.json` (mode 600)
  at boot, then starts the server.
- The build script was test-run end to end on 29 Nov: cast and solc both
  downloaded, extracted and reported their versions. The entrypoint was
  test-run with a dummy key and wrote the file correctly.

## Steps for the build session (his account steps, ~15 minutes)

1. Sign up at render.com (GitHub sign-in is fine) and create a **Web Service**
   from the `Ibk22/mintpilot` repo. Render detects `render.yaml`; confirm
   the service name `mintpilot`, plan **Free**.
2. Before the first deploy, add the secret in the Render dashboard:
   Environment > Add Environment Variable, key `JUDGE_DEPLOYER_JSON`,
   value = the **entire contents** of `data/judge-deployer.json` on the dev
   box (the testnet-only deployer, ~0.1 tBNB). Copy it from the file, never
   type it anywhere else, never paste it in chat, never commit it.
3. Deploy. First build takes a few minutes (it downloads cast + solc).
4. Open the URL Render gives (like `https://mintpilot.onrender.com`).
   Verify: the dashboard loads with live collection numbers; the Judge panel
   shows the deployer balance (~0.0999 tBNB). If it shows 0, the secret did
   not land — re-check step 2.
5. Put that URL in the Devpost submission as the live app link.

## Notes for the submission

- Judge state starts empty on the hosted app. That is correct: judges run
  Deploy mock -> Prepare -> Approve -> Deploy -> Mint themselves, and the
  flow is verified end to end (Lotus Agents #1 minted on testnet 28 Nov).
- The `data/judge-78b534f9/` state from last night's broadcast stays on the
  dev box as the evidence record; it is not needed on the host.
- If a judge hits the sleeping service, the wait is under a minute and the
  app then behaves normally.
