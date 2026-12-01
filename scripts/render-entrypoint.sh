#!/bin/bash
# MintPilot Render start step.
# Restores the testnet-only judge deployer key from the JUDGE_DEPLOYER_JSON
# environment secret (the file itself is gitignored and never committed),
# then starts the server. The key is testnet-only and holds ~0.1 tBNB.
set -e
cd "$(dirname "$0")/.."
mkdir -p data

if [ ! -s data/judge-deployer.json ] && [ -n "$JUDGE_DEPLOYER_JSON" ]; then
  printf '%s' "$JUDGE_DEPLOYER_JSON" > data/judge-deployer.json
  chmod 600 data/judge-deployer.json
  echo "Judge deployer key restored from environment secret."
fi

if [ ! -s data/judge-deployer.json ]; then
  echo "WARNING: no judge deployer key found — Judge mode will generate a fresh, unfunded one."
fi

exec node server.js
