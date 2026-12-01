#!/bin/bash
# Wrapper around cast for BSC testnet.
# The testnet seed node enforces a minimum gas tip (0.1 gwei) that cast's
# default estimation undershoots, so sends stall. Inject sane gas caps for
# sends only; every other cast call passes through untouched.
# Same wrapper the local dev box uses (~/workspace/tools/cast-bsc/cast),
# relocated here so a deployed host behaves identically.
DIR="$(cd "$(dirname "$0")" && pwd)"
REAL="$DIR/../.tools/bin/cast"
if [ "$1" = "send" ]; then
  exec "$REAL" send --gas-price 300000000 --priority-gas-price 100000000 "${@:2}"
else
  exec "$REAL" "$@"
fi
