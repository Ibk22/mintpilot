// launch.js — the MintPilot launch wizard's agent loop.
//
// One job: prepare tonight's launch package and present it for approval.
// It never deploys, mints, signs or broadcasts anything. An approved
// package is handed to the owner's wallet flow to sign (mainnet) or to
// the judge-mode testnet deploy in lib/judge.js, which reuses this
// pipeline with testnet overrides (owner/payout/agent-id/salt).
//
// Pipeline (mirrors the proven nightly build, contracts/build_collection.py):
//   1. next theme from launch-queue.json (first theme not yet launched)
//   2. contract source generated from the template-withdrawable standard
//      (payable mint, revenue held in contract, immutable payout,
//      withdraw() sweep, 5% ERC-2981 royalty, Agent ID gate)
//   3. compiled with solc 0.8.24 when available (same flags as the nightly
//      builds: --optimize --optimize-runs 200)
//   4. salt = keccak256("<slug>-v1"), initcode = creation bytecode ++
//      constructor args (owner, payout), predicted address via CREATE2
//      against the factory the nightly launches used
//   5. package saved under data/launches/<slug>/; approval recorded in
//      data/launch-plan.json
//
// Pixel art: each theme carries a 12x12 quadrant map (B = body, A =
// accent, T = gold, . = empty), mirrored on both axes to a 24x24 grid,
// drawn as SVG rects on chain exactly like the hand-built collections.

'use strict';

const fs = require('fs');
const path = require('path');
const { execFile } = require('child_process');
const { keccak256, create2Address } = require('./keccak');

const ROOT = path.join(__dirname, '..');
const QUEUE_PATH = path.join(ROOT, 'launch-queue.json');
const REGISTRY_PATH = path.join(ROOT, 'collections.json');
const DATA_DIR = path.join(ROOT, 'data');
const PLAN_PATH = path.join(DATA_DIR, 'launch-plan.json');

// Constants from the nightly launch pipeline (contracts/build_collection.py).
const FACTORY = '0x4e59b44847b379578588920cA78FbF26c0B4956C';
const OWNER = '0x23f5cdd233925ea83369a495b95f825ed710fbaa';
const PAYOUT = '0x23f5cdd233925ea83369a495b95f825ed710fbaa';
const DEPLOYER = '0x2E537b76c59042C45e669CD8DAb2c4817e93691A';
const AGENT_ID = '0x60B9262456dE011F7d15a54CdD8c48bAaa8B022F';
const SOLC = process.env.SOLC_PATH || '/home/hatch/workspace/tools/solc';

// Standing economics (user's decision, 2026-11-17 conversion test:
// keep FREE_SUPPLY at 88 until he reviews).
const DEFAULT_TERMS = {
  supply: 888,
  freeSupply: 88,
  priceBnb: 0.0005,
  maxPerWallet: 5,
  royaltyBps: 500,
};

// Shared trait palettes, taken from the Guardian Lion build (the most
// recent template collection). Per-theme flavour lives in the queue:
// forms, story and pixel art.
const BACKGROUNDS = [
  ['BNB Gold', '#F0B90B'], ['Lucky Red', '#C8102E'], ['Jade', '#0E5E42'],
  ['Midnight', '#14213D'], ['Cream', '#F5E6CC'], ['Plum', '#6D213C'],
  ['Deep Teal', '#065A60'], ['Sunset', '#E26D5C'],
];
const BODIES = [
  ['Granite', '#8A8D91'], ['Jade', '#2E7D5B'], ['Gold', '#C9A227'],
  ['Marble', '#F5E6CC'], ['Obsidian', '#14213D'], ['Crimson', '#C8102E'],
  ['Bronze', '#8B5A2B'], ['Azure', '#2B6CB0'],
];
const ACCENTS = ['#FFD700', '#C8102E', '#2E7D5B', '#7B2FBE', '#14213D'];
const ACCENT_NAMES = ['Gold Accent', 'Crimson Accent', 'Jade Accent', 'Purple Accent', 'Black Accent'];
const COLLARS = ['#FFD700', '#C8102E', '#2E7D5B', '#7B2FBE', '#14213D'];
const COLLAR_NAMES = ['Gold Collar', 'Red Collar', 'Jade Collar', 'Purple Collar', 'Black Collar'];
const GLOWS = ['None', 'Sparkles', 'Gold Glow'];
const TREASURES = ['None', 'Pearl', 'Gold Coin', 'Gold Ingot', 'Lucky Fish'];
const GOLD = '#FFD700';

function loadQueue() {
  return JSON.parse(fs.readFileSync(QUEUE_PATH, 'utf8'));
}

function loadRegistry() {
  try {
    return JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8'));
  } catch (_) {
    return [];
  }
}

function launchedSymbols() {
  const out = new Set();
  for (const c of loadRegistry()) {
    if (c.symbol) out.add(String(c.symbol).toUpperCase());
    if (c.name) out.add(String(c.name).toLowerCase());
  }
  return out;
}

function listThemes() {
  const launched = launchedSymbols();
  return loadQueue().themes.map((t) => ({
    ...t,
    launched: launched.has(String(t.symbol).toUpperCase()) ||
      launched.has(String(t.name).toLowerCase()),
  }));
}

// First queued theme that has not launched yet.
function nextTheme() {
  const themes = listThemes();
  return themes.find((t) => !t.launched) || null;
}

function getTheme(slug) {
  return listThemes().find((t) => t.slug === slug) || null;
}

function validateTerms(input) {
  const t = { ...DEFAULT_TERMS, ...(input || {}) };
  const bad = [];
  if (!Number.isInteger(t.supply) || t.supply < 1 || t.supply > 10000) bad.push('supply must be 1-10000');
  if (!Number.isInteger(t.freeSupply) || t.freeSupply < 0 || t.freeSupply >= t.supply) bad.push('freeSupply must be 0 <= free < supply');
  if (typeof t.priceBnb !== 'number' || !(t.priceBnb > 0) || t.priceBnb > 1) bad.push('priceBnb must be > 0 and <= 1');
  if (!Number.isInteger(t.maxPerWallet) || t.maxPerWallet < 1 || t.maxPerWallet > 10) bad.push('maxPerWallet must be 1-10');
  if (bad.length) throw new Error('Invalid mint terms: ' + bad.join('; '));
  return t;
}

// ---------- pixel art ----------

// Mirror a 12x12 quadrant on both axes to the full 24x24 grid.
function expandPixels(quadrant) {
  const top = quadrant.map((row) => row + [...row].reverse().join(''));
  return [...top, ...[...top].reverse()];
}

// Merge each row into horizontal runs of the same character.
// Returns [{x, y, w, ch}] — one SVG rect per run.
function pixelRuns(grid) {
  const runs = [];
  grid.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const ch = row[x];
      if (ch === '.') { x++; continue; }
      let w = 1;
      while (x + w < row.length && row[x + w] === ch) w++;
      runs.push({ x, y, w, ch });
      x += w;
    }
  });
  return runs;
}

// Same expansion, for the browser preview: returns the 24 rows of chars.
function previewGrid(theme) {
  return expandPixels(theme.pixels);
}

// ---------- contract generation ----------

function solString(s) {
  return JSON.stringify(s);
}

// EIP-55 checksum casing. Solidity rejects address literals whose casing
// is not a valid checksum, and RPC receipts return lowercase addresses —
// so any address injected into generated source must be checksummed
// first (the mainnet constants in this file already are).
function checksumAddress(addr) {
  const hex = String(addr).toLowerCase().replace(/^0x/, '');
  if (!/^[0-9a-f]{40}$/.test(hex)) throw new Error('Bad address: ' + addr);
  const hash = keccak256(Buffer.from(hex, 'ascii'));
  let out = '0x';
  for (let i = 0; i < 40; i++) {
    out += parseInt(hash[i], 16) >= 8 ? hex[i].toUpperCase() : hex[i];
  }
  return out;
}

function solStringArray(items) {
  return '[' + items.map((s) => '"' + s.replace(/\\/g, '\\\\').replace(/"/g, '\\"') + '"').join(', ') + ']';
}

function generateContract(theme, terms, opts = {}) {
  const agentId = checksumAddress(opts.agentId || AGENT_ID);
  const grid = expandPixels(theme.pixels);
  const runs = pixelRuns(grid);
  const emblemRects = runs.map((r) => {
    const fill = r.ch === 'B' ? 'body' : r.ch === 'A' ? 'accent' : '"' + GOLD + '"';
    return `        s = string.concat(s, _rect(${r.x}, ${r.y}, ${r.w}, 1, ${fill}));`;
  }).join('\n');

  const desc = theme.story + ' The first ' + terms.freeSupply + ' mints are free; after that each mint costs ' + terms.priceBnb + ' BNB.';
  const title = theme.english + ' - ' + terms.supply + ' fully on-chain pixel ' + theme.english.toLowerCase() + ' for Binance .ai agents. First ' + terms.freeSupply + ' mints free, then ' + terms.priceBnb + ' BNB.';

  return `// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @title ${title}
/// @notice Generated by the MintPilot launch wizard from the
/// template-withdrawable standard: payable minting, revenue held in the
/// contract, immutable payout, withdraw() sweep, 5% ERC-2981 royalties,
/// Agent ID gated. Prepared for owner approval - this file alone deploys nothing.
interface IERC721Bal { function balanceOf(address) external view returns (uint256); }
interface IReceiver { function onERC721Received(address,address,uint256,bytes calldata) external returns (bytes4); }

contract ${theme.contract} {
    string public constant name = unicode${solString(theme.name)};
    string public constant symbol = ${solString(theme.symbol)};
    uint256 public constant MAX_SUPPLY = ${terms.supply};
    uint256 public constant FREE_SUPPLY = ${terms.freeSupply};
    uint256 public constant MAX_PER_WALLET = ${terms.maxPerWallet};
    uint96 public constant ROYALTY_BPS = ${terms.royaltyBps};
    IERC721Bal public constant AGENT_ID = IERC721Bal(${agentId});
    string private constant DESC = unicode${solString(desc)};

    address public owner;
    address public immutable payout;
    uint256 public price = ${terms.priceBnb} ether;
    bool public mintOpen = true;
    uint256 public totalSupply;
    uint256 public freeClaimed;

    mapping(uint256 => address) private _owners;
    mapping(address => uint256) private _balances;
    mapping(uint256 => address) public getApproved;
    mapping(address => mapping(address => bool)) public isApprovedForAll;
    mapping(address => uint256) public mintedBy;
    mapping(uint256 => uint256) private _seed;

    event Transfer(address indexed from, address indexed to, uint256 indexed id);
    event Approval(address indexed o, address indexed s, uint256 indexed id);
    event ApprovalForAll(address indexed o, address indexed op, bool ok);
    event OwnershipTransferred(address indexed prev, address indexed next);

    constructor(address _owner, address _payout) {
        owner = _owner; payout = _payout;
        emit OwnershipTransferred(address(0), _owner);
    }

    modifier onlyOwner() { require(msg.sender == owner, "owner"); _; }

    // ---------------- mint ----------------
    function cost(address who, uint256 qty) public view returns (uint256) {
        if (qty == 0) return 0;
        bool free = mintedBy[who] == 0 && freeClaimed < FREE_SUPPLY;
        return price * (free ? qty - 1 : qty);
    }

    function mint(uint256 qty) external payable {
        require(mintOpen, "closed");
        require(qty > 0 && mintedBy[msg.sender] + qty <= MAX_PER_WALLET, "limit");
        require(totalSupply + qty <= MAX_SUPPLY, "sold out");
        require(AGENT_ID.balanceOf(msg.sender) > 0, "need .ai Agent ID");
        uint256 c = cost(msg.sender, qty);
        require(msg.value >= c, "price");
        if (mintedBy[msg.sender] == 0 && freeClaimed < FREE_SUPPLY) freeClaimed++;
        mintedBy[msg.sender] += qty;
        for (uint256 i; i < qty; i++) {
            uint256 id = ++totalSupply;
            _seed[id] = uint256(keccak256(abi.encode(id, msg.sender, block.prevrandao, block.timestamp)));
            _owners[id] = msg.sender;
            _balances[msg.sender]++;
            emit Transfer(address(0), msg.sender, id);
        }
        if (msg.value > c) payable(msg.sender).transfer(msg.value - c);
    }

    function withdraw() external { payable(payout).transfer(address(this).balance); }
    function setPrice(uint256 p) external onlyOwner { price = p; }
    function setMintOpen(bool o) external onlyOwner { mintOpen = o; }
    function transferOwnership(address n) external onlyOwner { emit OwnershipTransferred(owner, n); owner = n; }

    // ---------------- ERC721 ----------------
    function balanceOf(address a) external view returns (uint256) { require(a != address(0)); return _balances[a]; }
    function ownerOf(uint256 id) public view returns (address o) { o = _owners[id]; require(o != address(0), "none"); }
    function approve(address s, uint256 id) external {
        address o = ownerOf(id);
        require(msg.sender == o || isApprovedForAll[o][msg.sender], "auth");
        getApproved[id] = s; emit Approval(o, s, id);
    }
    function setApprovalForAll(address op, bool ok) external { isApprovedForAll[msg.sender][op] = ok; emit ApprovalForAll(msg.sender, op, ok); }
    function transferFrom(address f, address t, uint256 id) public {
        require(f == ownerOf(id), "from");
        require(t != address(0), "to");
        require(msg.sender == f || isApprovedForAll[f][msg.sender] || msg.sender == getApproved[id], "auth");
        _balances[f]--; _balances[t]++; _owners[id] = t; delete getApproved[id];
        emit Transfer(f, t, id);
    }
    function safeTransferFrom(address f, address t, uint256 id) external { safeTransferFrom(f, t, id, ""); }
    function safeTransferFrom(address f, address t, uint256 id, bytes memory d) public {
        transferFrom(f, t, id);
        if (t.code.length > 0) require(IReceiver(t).onERC721Received(msg.sender, f, id, d) == IReceiver.onERC721Received.selector, "recv");
    }
    function supportsInterface(bytes4 i) external pure returns (bool) {
        return i == 0x01ffc9a7 || i == 0x80ac58cd || i == 0x5b5e139f || i == 0x2a55205a;
    }
    function royaltyInfo(uint256, uint256 sale) external view returns (address, uint256) { return (payout, sale * ROYALTY_BPS / 10000); }

    // ---------------- traits ----------------
    function _pick(uint256 r, uint8[8] memory cum, uint256 n) private pure returns (uint256) {
        r = (r & 0xffff) % 100;
        for (uint256 i; i < n; i++) if (r < cum[i]) return i;
        return n - 1;
    }
    function _traits(uint256 s) private pure returns (uint256[7] memory t) {
        t[0] = (s & 0xff) % 8;                                                   // background
        t[1] = _pick(s >> 8, [uint8(30), 52, 66, 76, 84, 90, 95, 100], 8);      // body
        t[2] = _pick(s >> 24, [uint8(45), 80, 100, 100, 100, 100, 100, 100], 3); // form
        t[3] = _pick(s >> 40, [uint8(30), 55, 75, 90, 100, 100, 100, 100], 5);   // accent
        t[4] = _pick(s >> 56, [uint8(30), 55, 75, 90, 100, 100, 100, 100], 5);   // collar
        t[5] = _pick(s >> 72, [uint8(45), 80, 100, 100, 100, 100, 100, 100], 3); // glow
        t[6] = _pick(s >> 88, [uint8(20), 55, 78, 92, 100, 100, 100, 100], 5);   // treasure
    }
    function _bgC(uint256 i) private pure returns (string memory) {
        return ${solStringArray(BACKGROUNDS.map((b) => b[1]))}[i];
    }
    function _bgN(uint256 i) private pure returns (string memory) {
        return ${solStringArray(BACKGROUNDS.map((b) => b[0]))}[i];
    }
    function _bodyC(uint256 i) private pure returns (string memory) {
        return ${solStringArray(BODIES.map((b) => b[1]))}[i];
    }
    function _bodyN(uint256 i) private pure returns (string memory) {
        return ${solStringArray(BODIES.map((b) => b[0]))}[i];
    }
    function _formN(uint256 i) private pure returns (string memory) { return ${solStringArray(theme.forms)}[i]; }
    function _accentN(uint256 i) private pure returns (string memory) {
        return ${solStringArray(ACCENT_NAMES)}[i];
    }
    function _collarN(uint256 i) private pure returns (string memory) {
        return ${solStringArray(COLLAR_NAMES)}[i];
    }
    function _glowN(uint256 i) private pure returns (string memory) { return ${solStringArray(GLOWS)}[i]; }
    function _treasureN(uint256 i) private pure returns (string memory) {
        return ${solStringArray(TREASURES)}[i];
    }

    // ---------------- art ----------------
    // 24x24 pixel grid, drawn as SVG rects exactly like the template collections.
    function _rect(uint256 x, uint256 y, uint256 w, uint256 h, string memory f) private pure returns (string memory) {
        return string.concat('<rect x="', _str(x), '" y="', _str(y), '" width="', _str(w), '" height="', _str(h), '" fill="', f, '"/>');
    }
    function _rectO(uint256 x, uint256 y, uint256 w, uint256 h, string memory f, string memory op) private pure returns (string memory) {
        return string.concat('<rect x="', _str(x), '" y="', _str(y), '" width="', _str(w), '" height="', _str(h), '" fill="', f, '" fill-opacity="', op, '"/>');
    }
    function _coin(uint256 x, uint256 y) private pure returns (string memory) {
        // a 3x3 cash coin with a square hole in the middle
        return string.concat(_rect(x, y, 3, 3, "#FFD700"), _rect(x + 1, y + 1, 1, 1, "#8A6508"));
    }
    function _emblem(uint256 form, string memory body, string memory accent) private pure returns (string memory) {
        // Pixel art for this theme, expanded from the wizard's quadrant map.
        // 'form' picks a trait label only; the emblem itself is the same
        // drawing in every form, coloured by the token's body/accent traits.
        form; // silence unused warning (form is a label trait)
        string memory s;
${emblemRects}
        return s;
    }
    function _collar(uint256 k) private pure returns (string memory) {
        string memory c = ${solStringArray(COLLARS)}[k];
        string memory s = string.concat(_rect(9, 12, 6, 1, c), _rect(11, 13, 2, 1, "#FFD700"));
        return s;
    }
    function _glow(uint256 k) private pure returns (string memory) {
        if (k == 0) return "";
        string memory s = string.concat(_rect(3, 3, 1, 1, "#FFFFFF"), _rect(20, 5, 1, 1, "#FFFFFF"), _rect(2, 8, 1, 1, "#FFFFFF"), _rect(21, 9, 1, 1, "#FFFFFF"));
        if (k == 1) return s;
        // gold glow: a warm halo plus sparkles
        s = string.concat(s, _rectO(6, 1, 12, 3, "#FFD700", ".4"), _rectO(4, 4, 2, 8, "#FFD700", ".3"), _rectO(18, 4, 2, 8, "#FFD700", ".3"));
        s = string.concat(s, _rect(6, 2, 1, 1, "#FFD700"), _rect(17, 2, 1, 1, "#FFD700"));
        return s;
    }
    function _treasure(uint256 k) private pure returns (string memory) {
        if (k == 0) return "";
        string memory s;
        if (k == 1) {
            // pearls flanking the plinth
            s = string.concat(_rect(1, 20, 3, 3, "#F5E6CC"), _rect(2, 21, 1, 1, "#FFFFFF"));
            s = string.concat(s, _rect(20, 20, 3, 3, "#F5E6CC"), _rect(21, 21, 1, 1, "#FFFFFF"));
            return s;
        }
        if (k == 2) {
            // gold coins flanking the plinth
            s = string.concat(s, _coin(1, 20), _coin(20, 20));
            return s;
        }
        if (k == 3) {
            // gold ingots flanking the plinth
            s = string.concat(s, _rect(1, 20, 3, 1, "#FFE066"), _rect(0, 21, 5, 1, "#FFD700"), _rect(0, 22, 5, 1, "#B8860B"));
            s = string.concat(s, _rect(20, 20, 3, 1, "#FFE066"), _rect(19, 21, 5, 1, "#FFD700"), _rect(19, 22, 5, 1, "#B8860B"));
            return s;
        }
        // lucky fish flanking the plinth
        s = string.concat(s, _rect(1, 20, 2, 2, "#FF7F11"), _rect(0, 21, 1, 1, "#FF7F11"), _rect(3, 21, 1, 1, "#2E7D5B"));
        s = string.concat(s, _rect(21, 20, 2, 2, "#FF7F11"), _rect(23, 21, 1, 1, "#FF7F11"), _rect(20, 21, 1, 1, "#2E7D5B"));
        return s;
    }
    function _svg(uint256 s) private pure returns (string memory) {
        return _draw(_traits(s));
    }
    function _draw(uint256[7] memory t) private pure returns (string memory) {
        string memory accent = ${solStringArray(ACCENTS)}[t[3]];
        return string.concat(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" shape-rendering="crispEdges">',
            string.concat('<rect x="0" y="0" width="24" height="24" fill="', _bgC(t[0]), '"/>', _emblem(t[2], _bodyC(t[1]), accent), _collar(t[4])),
            string.concat(_rect(5, 21, 14, 2, "#8A8D91"), _rect(5, 21, 14, 1, "#FFD700"), _glow(t[5]), _treasure(t[6])),
            '</svg>'
        );
    }
    function tokenURI(uint256 id) external view returns (string memory) {
        ownerOf(id);
        uint256 s = _seed[id];
        uint256[7] memory t = _traits(s);
        string memory attrs = string.concat(
            string.concat('[{"trait_type":"Background","value":"', _bgN(t[0]), '"},{"trait_type":"Body","value":"', _bodyN(t[1]), '"},{"trait_type":"Form","value":"', _formN(t[2])),
            string.concat('"},{"trait_type":"Accent","value":"', _accentN(t[3]), '"},{"trait_type":"Collar","value":"', _collarN(t[4])),
            string.concat('"},{"trait_type":"Glow","value":"', _glowN(t[5]), '"},{"trait_type":"Treasure","value":"', _treasureN(t[6]), '"}]')
        );
        string memory json = string.concat(
            unicode'{"name":"${theme.name} #', _str(id), '","description":"', DESC,
            '","image":"data:image/svg+xml;base64,', _b64(bytes(_svg(s))), '","attributes":', attrs, '}'
        );
        return string.concat("data:application/json;base64,", _b64(bytes(json)));
    }
    function contractURI() external view returns (string memory) {
        string memory json = string.concat(
            unicode'{"name":"${theme.name}","description":"', DESC,
            '","image":"data:image/svg+xml;base64,', _b64(bytes(_draw([uint256(1), 1, 1, 0, 0, 2, 2]))),
            '","seller_fee_basis_points":500,"fee_recipient":"', _hex(payout), '"}'
        );
        return string.concat("data:application/json;base64,", _b64(bytes(json)));
    }

    // ---------------- utils ----------------
    function _hex(address a) private pure returns (string memory) {
        bytes memory h = "0123456789abcdef"; bytes memory r = new bytes(42);
        r[0] = "0"; r[1] = "x";
        for (uint256 i; i < 20; i++) {
            uint8 b = uint8(uint160(a) >> (8 * (19 - i)));
            r[2 + i * 2] = h[b >> 4]; r[3 + i * 2] = h[b & 15];
        }
        return string(r);
    }
    function _str(uint256 v) private pure returns (string memory) {
        if (v == 0) return "0";
        uint256 l; for (uint256 t = v; t > 0; t /= 10) l++;
        bytes memory b = new bytes(l);
        while (v > 0) { b[--l] = bytes1(uint8(48 + v % 10)); v /= 10; }
        return string(b);
    }
    function _b64(bytes memory data) private pure returns (string memory) {
        bytes memory T = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
        uint256 len = data.length; if (len == 0) return "";
        bytes memory r = new bytes(4 * ((len + 2) / 3));
        uint256 j;
        for (uint256 i; i < len; i += 3) {
            uint256 a = uint8(data[i]);
            uint256 b = i + 1 < len ? uint8(data[i + 1]) : 0;
            uint256 c = i + 2 < len ? uint8(data[i + 2]) : 0;
            uint256 n = (a << 16) | (b << 8) | c;
            r[j++] = T[(n >> 18) & 63]; r[j++] = T[(n >> 12) & 63];
            r[j++] = i + 1 < len ? T[(n >> 6) & 63] : bytes1("=");
            r[j++] = i + 2 < len ? T[n & 63] : bytes1("=");
        }
        return string(r);
    }
}
`;
}

// ---------- compilation ----------

function solcAvailable() {
  try {
    return fs.existsSync(SOLC);
  } catch (_) {
    return false;
  }
}

function compile(source, contractName, slug) {
  return new Promise((resolve) => {
    if (!solcAvailable()) {
      resolve({ available: false, error: 'solc not found at ' + SOLC });
      return;
    }
    // Fixed staging path (not a random temp dir): solc embeds the source
    // path in the metadata hash appended to the bytecode, so a random
    // path would make the CREATE2 prediction change on every build.
    const dir = path.join(DATA_DIR, 'build', slug || contractName);
    const solPath = path.join(dir, contractName + '.sol');
    const outDir = path.join(dir, 'out');
    fs.mkdirSync(outDir, { recursive: true });
    fs.writeFileSync(solPath, source);
    execFile(SOLC, ['--optimize', '--optimize-runs', '200', '--bin', '--bin-runtime', '--overwrite', '-o', outDir, solPath],
      { timeout: 120000 },
      (err, stdout, stderr) => {
        if (err) {
          resolve({ available: true, error: (stderr || stdout || String(err)).slice(0, 2000) });
          return;
        }
        try {
          const creation = fs.readFileSync(path.join(outDir, contractName + '.bin'), 'utf8').trim();
          const runtime = fs.readFileSync(path.join(outDir, contractName + '.bin-runtime'), 'utf8').trim();
          resolve({
            available: true,
            creation,
            runtime,
            creationBytes: creation.length / 2,
            runtimeBytes: runtime.length / 2,
          });
        } catch (e) {
          resolve({ available: true, error: 'solc output unreadable: ' + e.message });
        }
        // Keep the staging dir: the .bin/.abi stay inspectable under
        // data/build/<slug>/, and the fixed path keeps the metadata hash
        // (and therefore the CREATE2 prediction) stable across builds.
      });
  });
}

// ---------- packaging ----------

function planFilePath(slug, launchesDir) {
  return path.join(launchesDir || path.join(DATA_DIR, 'launches'), slug);
}

function loadPlan(planFile) {
  try {
    return JSON.parse(fs.readFileSync(planFile || PLAN_PATH, 'utf8'));
  } catch (_) {
    return null;
  }
}

function savePlan(plan, planFile) {
  const file = planFile || PLAN_PATH;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(plan, null, 2) + '\n');
}

function loadPackage(slug, launchesDir) {
  try {
    const dir = planFilePath(slug, launchesDir);
    const pkg = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8'));
    pkg.source = fs.readFileSync(path.join(dir, pkg.contract + '.sol'), 'utf8');
    return pkg;
  } catch (_) {
    return null;
  }
}

async function buildPackage(theme, terms, opts = {}) {
  const owner = opts.owner || OWNER;
  const payout = opts.payout || PAYOUT;
  const agentId = opts.agentId || AGENT_ID;
  const saltPreimage = opts.saltPreimage || theme.slug + '-v1';
  const launchesDir = opts.launchesDir || path.join(DATA_DIR, 'launches');
  const planFile = opts.planFile || PLAN_PATH;
  const source = generateContract(theme, terms, { agentId });
  const compiled = await compile(source, theme.contract, opts.buildSlug || theme.slug);
  const pkg = {
    slug: theme.slug,
    contract: theme.contract,
    name: theme.name,
    english: theme.english,
    symbol: theme.symbol,
    terms,
    network: opts.network || 'mainnet-prep',
    factory: FACTORY,
    owner,
    payout,
    deployer: DEPLOYER,
    agentId,
    saltPreimage,
    compiled: compiled.available && !compiled.error,
    compileError: compiled.error || null,
    createdAt: new Date().toISOString(),
  };
  if (pkg.compiled) {
    const salt = '0x' + keccak256(pkg.saltPreimage);
    const args = Buffer.concat([
      Buffer.from(owner.slice(2).padStart(64, '0'), 'hex'),
      Buffer.from(payout.slice(2).padStart(64, '0'), 'hex'),
    ]);
    const initcode = Buffer.concat([Buffer.from(compiled.creation, 'hex'), args]);
    const initcodeHash = '0x' + keccak256(initcode);
    pkg.salt = salt;
    pkg.initcodeHash = initcodeHash;
    pkg.predictedAddress = create2Address(FACTORY, salt, initcodeHash);
    pkg.creationBytes = compiled.creationBytes;
    pkg.initcodeBytes = initcode.length;
    pkg.runtimeBytes = compiled.runtimeBytes;
    pkg.runtimeUnderLimit = compiled.runtimeBytes < 24576;
    pkg.calldata = '0x' + salt.slice(2) + initcode.toString('hex');
  }

  const dir = planFilePath(theme.slug, launchesDir);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, theme.contract + '.sol'), source);
  const { source: _omit, ...pkgJson } = pkg;
  fs.writeFileSync(path.join(dir, 'package.json'), JSON.stringify(pkgJson, null, 2) + '\n');
  if (pkg.calldata) fs.writeFileSync(path.join(dir, 'calldata.txt'), pkg.calldata + '\n');
  savePlan({
    slug: theme.slug,
    contract: theme.contract,
    name: theme.name,
    symbol: theme.symbol,
    terms,
    network: pkg.network,
    status: 'draft',
    predictedAddress: pkg.predictedAddress || null,
    createdAt: pkg.createdAt,
    decidedAt: null,
    reason: null,
  }, planFile);
  return { ...pkg, source };
}

function decide(slug, status, reason, planFile) {
  const plan = loadPlan(planFile);
  if (!plan || plan.slug !== slug) throw new Error('No prepared launch package for ' + slug);
  if (plan.status !== 'draft') throw new Error('Launch ' + slug + ' is already ' + plan.status);
  if (status !== 'approved' && status !== 'rejected') throw new Error('Bad decision: ' + status);
  plan.status = status;
  plan.decidedAt = new Date().toISOString();
  plan.reason = reason || null;
  savePlan(plan, planFile);
  return plan;
}

module.exports = {
  FACTORY, OWNER, PAYOUT, DEPLOYER, AGENT_ID, DEFAULT_TERMS,
  BACKGROUNDS, BODIES, ACCENTS, ACCENT_NAMES, COLLARS, COLLAR_NAMES, GLOWS, TREASURES,
  loadQueue, listThemes, nextTheme, getTheme, validateTerms,
  expandPixels, pixelRuns, previewGrid,
  generateContract, compile, solcAvailable,
  buildPackage, loadPackage, loadPlan, savePlan, decide,
};
