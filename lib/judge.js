// judge.js — MintPilot judge mode: the full launch flow, live on BSC
// TESTNET (chain 97), so hackathon judges can run it end to end.
//
// How it differs from the mainnet wizard (lib/launch.js):
//   - Same pipeline, same template, same CREATE2 factory — only the
//     network and three constants change: owner and payout are the
//     testnet deployer below, and the Agent ID gate points at a mock
//     (judge/MockAgentID.sol) because the real Binance .ai Agent ID
//     contract exists only on mainnet. The salt preimage gains a
//     "-testnet" suffix so testnet predictions never collide with the
//     mainnet plan.
//   - It signs with a dedicated TESTNET-ONLY key kept in
//     data/judge-deployer.json (gitignored, mode 0600). That key was
//     generated for this purpose, holds no mainnet assets and must
//     never be funded on mainnet.
//   - Broadcasting happens only here, only on chain 97, and only after
//     the same prepare -> approve steps as the mainnet wizard.
//
// The deployer needs a little testnet BNB (tBNB) for gas — roughly
// 0.02 tBNB covers the mock deploy, one collection deploy and a mint.
// tBNB is free from the BSC testnet faucets (testnet.bnbchain.org
// faucet); the status endpoint reports the balance so a dry deployer
// is obvious instead of failing mid-flow.

'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const launch = require('./launch');

const ROOT = path.join(__dirname, '..');
const DATA_DIR = path.join(ROOT, 'data');
const CHAIN_ID = 97;
const RPC = process.env.JUDGE_RPC || 'https://bsc-testnet-rpc.publicnode.com';
const EXPLORER = 'https://testnet.bscscan.com';
const CAST = process.env.CAST_PATH || '/home/hatch/workspace/tools/foundry/bin/cast';

// Judge state is scoped to the RPC it was produced against: the default
// BSC testnet RPC uses data/judge; any other JUDGE_RPC (e.g. a local
// anvil mirror used to rehearse the flow) gets its own directory, so a
// rehearsal can never masquerade as a real testnet deployment.
const crypto = require('crypto');
const ENV_TAG = RPC === 'https://bsc-testnet-rpc.publicnode.com'
  ? ''
  : '-' + crypto.createHash('sha256').update(RPC).digest('hex').slice(0, 8);
const JUDGE_DIR = path.join(DATA_DIR, 'judge' + ENV_TAG);
const LAUNCHES_DIR = path.join(JUDGE_DIR, 'launches');
const PLAN_FILE = path.join(JUDGE_DIR, 'plan.json');
const STATE_FILE = path.join(JUDGE_DIR, 'state.json');
const DEPLOYER_FILE = path.join(DATA_DIR, 'judge-deployer.json');
const MOCK_SOURCE = path.join(ROOT, 'judge', 'MockAgentID.sol');

// ---------- small helpers ----------

function run(file, args, timeoutMs = 120000) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: timeoutMs }, (err, stdout, stderr) => {
      if (err) reject(new Error(((stderr || stdout || String(err)) + '').slice(0, 1500)));
      else resolve(stdout);
    });
  });
}

async function rpc(method, params) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 30000);
  try {
    const res = await fetch(RPC, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: ctrl.signal,
    });
    if (!res.ok) throw new Error('RPC HTTP ' + res.status);
    const body = await res.json();
    if (body.error) throw new Error(body.error.message || 'RPC error');
    return body.result;
  } finally {
    clearTimeout(timer);
  }
}

function weiToBnb(wei) {
  const str = wei.toString().padStart(19, '0');
  return Number(str.slice(0, -18) + '.' + str.slice(-18, -12));
}

// ---------- deployer (testnet-only key) ----------

function loadDeployer() {
  try {
    const d = JSON.parse(fs.readFileSync(DEPLOYER_FILE, 'utf8'));
    if (d.address && d.privateKey) return d;
  } catch (_) { /* fall through to generate */ }
  return null;
}

async function ensureDeployer() {
  const existing = loadDeployer();
  if (existing) return existing;
  const out = await run(CAST, ['wallet', 'new']);
  const hexes = out.match(/0x[0-9a-fA-F]+/g) || [];
  const address = hexes.find((h) => h.length === 42);
  const privateKey = hexes.find((h) => h.length === 66);
  if (!address || !privateKey) throw new Error('Could not generate a testnet deployer key');
  const deployer = {
    address, privateKey, chainId: CHAIN_ID,
    note: 'MintPilot judge-mode TESTNET-ONLY deployer. Never use on mainnet.',
  };
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.writeFileSync(DEPLOYER_FILE, JSON.stringify(deployer, null, 2) + '\n', { mode: 0o600 });
  return deployer;
}

// ---------- judge state ----------

function loadState() {
  try {
    return JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
  } catch (_) {
    return { mock: null, deployments: [], mints: [] };
  }
}

function saveState(state) {
  fs.mkdirSync(JUDGE_DIR, { recursive: true });
  fs.writeFileSync(STATE_FILE, JSON.stringify(state, null, 2) + '\n');
}

// ---------- cast wrappers ----------

async function castSend(deployer, args, valueWei) {
  // NB: options must precede the positional arguments — with a trailing
  // --rpc-url, cast treats it as call arguments (notably after --create).
  const out = await run(CAST, [
    'send',
    '--rpc-url', RPC,
    '--private-key', deployer.privateKey,
    '--json',
    ...(valueWei && valueWei !== '0' ? ['--value', valueWei] : []),
    ...args,
  ]);
  try {
    return JSON.parse(out);
  } catch (_) {
    const tx = out.match(/transactionHash\s+(0x[0-9a-fA-F]{64})/);
    if (tx) return { transactionHash: tx[1] };
    throw new Error('Unparseable cast send output: ' + out.slice(0, 300));
  }
}

async function castCall(to, sig, args = []) {
  const out = await run(CAST, ['call', '--rpc-url', RPC, to, sig, ...args], 60000);
  return out.trim();
}

// cast prints large uints as "500000000000000 [5e14]" — take the plain
// decimal token.
function castUint(out) {
  return String(out).trim().split(/\s+/)[0];
}

// ---------- flow steps ----------

async function deployMock() {
  const deployer = await ensureDeployer();
  const state = loadState();
  if (state.mock && state.mock.address) {
    const code = await rpc('eth_getCode', [state.mock.address, 'latest']);
    if (code && code !== '0x') return state.mock;
  }
  const balance = BigInt(await rpc('eth_getBalance', [deployer.address, 'latest']));
  if (balance === 0n) {
    throw new Error('Testnet deployer ' + deployer.address + ' holds 0 tBNB — fund it from a BSC testnet faucet (about 0.02 tBNB is enough) and try again.');
  }
  const source = fs.readFileSync(MOCK_SOURCE, 'utf8');
  const compiled = await launch.compile(source, 'MockAgentID', 'mock-agent-id');
  if (!compiled.available || compiled.error || !compiled.creation) {
    throw new Error('MockAgentID compile failed: ' + (compiled.error || 'solc unavailable'));
  }
  const receipt = await castSend(deployer, ['--create', '0x' + compiled.creation]);
  const address = receipt.contractAddress;
  if (!address) throw new Error('Mock deploy sent but no contract address in the receipt');
  const code = await rpc('eth_getCode', [address, 'latest']);
  if (!code || code === '0x') throw new Error('Mock deploy not visible on chain at ' + address);
  state.mock = { address, txHash: receipt.transactionHash, at: new Date().toISOString() };
  saveState(state);
  return state.mock;
}

async function prepare(input = {}) {
  const deployer = await ensureDeployer();
  const state = loadState();
  if (!state.mock || !state.mock.address) {
    throw new Error('Deploy the mock Agent ID first (step 0) — the testnet package points its Agent ID gate at it.');
  }
  const theme = input.slug ? launch.getTheme(input.slug) : launch.nextTheme();
  if (!theme) throw new Error(input.slug ? 'Unknown theme: ' + input.slug : 'No unlaunched theme in the queue');
  if (theme.launched) throw new Error(theme.english + ' already launched');
  const terms = launch.validateTerms(input.terms || {});
  const pkg = await launch.buildPackage(theme, terms, {
    network: 'bsc-testnet',
    owner: deployer.address,
    payout: deployer.address,
    agentId: state.mock.address,
    saltPreimage: theme.slug + '-testnet-v1',
    buildSlug: theme.slug + '-testnet',
    launchesDir: LAUNCHES_DIR,
    planFile: PLAN_FILE,
  });
  return pkg;
}

function decide(slug, status, reason) {
  return launch.decide(slug, status, reason, PLAN_FILE);
}

async function deploy() {
  const deployer = await ensureDeployer();
  const plan = launch.loadPlan(PLAN_FILE);
  if (!plan) throw new Error('No testnet launch prepared yet');
  if (plan.status === 'deployed') throw new Error(plan.slug + ' is already deployed on testnet');
  if (plan.status !== 'approved') throw new Error('Approve the testnet launch before deploying (plan is ' + plan.status + ')');
  const pkg = launch.loadPackage(plan.slug, LAUNCHES_DIR);
  if (!pkg || !pkg.compiled || !pkg.calldata) throw new Error('Testnet package for ' + plan.slug + ' is missing or uncompiled');
  const balance = BigInt(await rpc('eth_getBalance', [deployer.address, 'latest']));
  if (balance === 0n) {
    throw new Error('Testnet deployer ' + deployer.address + ' holds 0 tBNB — fund it from a BSC testnet faucet (about 0.02 tBNB is enough) and try again.');
  }
  const receipt = await castSend(deployer, [launch.FACTORY, pkg.calldata]);
  const code = await rpc('eth_getCode', [pkg.predictedAddress, 'latest']);
  if (!code || code === '0x') {
    throw new Error('Deploy transaction sent (' + receipt.transactionHash + ') but no code at the predicted address ' + pkg.predictedAddress);
  }
  plan.status = 'deployed';
  plan.deployedAt = new Date().toISOString();
  plan.deployTx = receipt.transactionHash;
  plan.address = pkg.predictedAddress;
  launch.savePlan(plan, PLAN_FILE);
  const state = loadState();
  const record = {
    slug: plan.slug, contract: plan.contract, name: plan.name, symbol: plan.symbol,
    address: pkg.predictedAddress, txHash: receipt.transactionHash,
    at: plan.deployedAt, explorer: EXPLORER + '/address/' + pkg.predictedAddress,
  };
  state.deployments = state.deployments.filter((d) => d.slug !== plan.slug);
  state.deployments.push(record);
  saveState(state);
  return record;
}

async function mintOne(slug) {
  const deployer = await ensureDeployer();
  const state = loadState();
  const dep = slug
    ? state.deployments.find((d) => d.slug === slug)
    : state.deployments[state.deployments.length - 1];
  if (!dep) throw new Error('No testnet deployment to mint from yet');
  // The first mint from a fresh wallet is free under the template's
  // terms (freeClaimed < FREE_SUPPLY); later mints cost the mint price.
  // Read the contract's own cost() and attach exactly that as value.
  const cost = castUint(await castCall(dep.address, 'cost(address,uint256)(uint256)', [deployer.address, '1']));
  const receipt = await castSend(deployer, [dep.address, 'mint(uint256)', '1'], cost);
  const totalSupply = castUint(await castCall(dep.address, 'totalSupply()(uint256)'));
  // cast prints string returns wrapped in double quotes — strip them,
  // then decode the base64 JSON as the real check: a minted token whose
  // metadata resolves is the end-to-end proof.
  const uri = (await castCall(dep.address, 'tokenURI(uint256)(string)', ['1'])).replace(/^"|"$/g, '');
  let tokenName = null;
  if (uri.startsWith('data:application/json;base64,')) {
    try {
      tokenName = JSON.parse(Buffer.from(uri.slice('data:application/json;base64,'.length), 'base64').toString('utf8')).name || null;
    } catch (_) { /* tokenName stays null */ }
  }
  const record = {
    slug: dep.slug, address: dep.address, txHash: receipt.transactionHash,
    totalSupply: Number(totalSupply), tokenUriOk: tokenName !== null, tokenName,
    tokenUriChars: uri.length, at: new Date().toISOString(),
  };
  state.mints.push(record);
  saveState(state);
  return record;
}

// ---------- status ----------

async function status() {
  const deployer = await ensureDeployer();
  const state = loadState();
  const plan = launch.loadPlan(PLAN_FILE);
  let balanceBnb = null;
  let factoryOnChain = false;
  try {
    balanceBnb = weiToBnb(BigInt(await rpc('eth_getBalance', [deployer.address, 'latest'])));
    const code = await rpc('eth_getCode', [launch.FACTORY, 'latest']);
    factoryOnChain = !!(code && code !== '0x');
  } catch (_) { /* RPC unreachable: status still renders, numbers null */ }
  // Live supply for each deployment, so the panel shows real testnet state.
  const deployments = [];
  for (const d of state.deployments) {
    let totalSupply = null;
    try { totalSupply = Number(castUint(await castCall(d.address, 'totalSupply()(uint256)'))); } catch (_) { /* leave null */ }
    deployments.push({ ...d, totalSupply });
  }
  return {
    chainId: CHAIN_ID,
    rpc: RPC,
    explorer: EXPLORER,
    factory: launch.FACTORY,
    factoryOnChain,
    deployer: { address: deployer.address, balanceBnb },
    mock: state.mock,
    plan,
    deployments,
    mints: state.mints,
    queue: launch.listThemes().map((t) => ({
      slug: t.slug, contract: t.contract, name: t.name, english: t.english,
      symbol: t.symbol, story: t.story, forms: t.forms, pixels: t.pixels,
      launched: t.launched,
    })),
    next: (() => { const n = launch.nextTheme(); return n ? n.slug : null; })(),
    defaults: launch.DEFAULT_TERMS,
    solcAvailable: launch.solcAvailable(),
  };
}

module.exports = {
  CHAIN_ID, RPC, EXPLORER,
  ensureDeployer, deployMock, prepare, decide, deploy, mintOne, status,
  loadState,
  loadPlan: () => launch.loadPlan(PLAN_FILE),
};
