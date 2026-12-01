#!/bin/bash
# MintPilot Render build step: fetch the two binaries the app shells out to.
# - cast (Foundry) for Judge-mode signing/broadcasting on BSC testnet
# - solc 0.8.24 (static) for compiling launch packages
# Both land in .tools/bin/ inside the app directory (never committed).
# The app itself is plain Node with zero dependencies: no npm install needed.
set -e
cd "$(dirname "$0")/.."
mkdir -p .tools/bin

if [ ! -x .tools/bin/cast ]; then
  echo "Fetching cast (Foundry nightly, linux x64)..."
  curl -sSL -o /tmp/foundry.tar.gz https://github.com/foundry-rs/foundry/releases/download/nightly/foundry_nightly_linux_amd64.tar.gz
  tar -xzf /tmp/foundry.tar.gz -C /tmp cast
  mv /tmp/cast .tools/bin/cast
  chmod +x .tools/bin/cast
  rm -f /tmp/foundry.tar.gz
fi

if [ ! -x .tools/bin/solc ]; then
  echo "Fetching solc 0.8.24 (static linux binary)..."
  curl -sSL -o .tools/bin/solc https://github.com/ethereum/solidity/releases/download/v0.8.24/solc-static-linux
  chmod +x .tools/bin/solc
fi

echo "Build tools ready:"
.tools/bin/cast --version
.tools/bin/solc --version | head -1
