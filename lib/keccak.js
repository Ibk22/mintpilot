// keccak.js — Keccak-256 (the pre-NIST Keccak used by Ethereum, NOT
// NIST SHA3-256) in pure JavaScript, no dependencies.
//
// The wizard needs it to compute the CREATE2 salt, the initcode hash and
// the predicted deployment address without shelling out. Node's built-in
// crypto only offers NIST SHA3, which differs in padding, so this file
// implements Keccak-f[1600] directly.
//
// Verified against the workspace Python reference (tools/keccak.py) and
// against the Guardian Lion build record:
//   keccak256("guardian-lion-v1")
//     = 0x2525c804e7939cb04e0231f175c50a6c81bbaa802a24f8c70af366a0f3ed32ae

'use strict';

const MASK = (1n << 64n) - 1n;

// Round constants (Keccak-f[1600]).
const RC = [
  0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an,
  0x8000000080008000n, 0x000000000000808bn, 0x0000000080000001n,
  0x8000000080008081n, 0x8000000000008009n, 0x000000000000008an,
  0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
  0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n,
  0x8000000000008003n, 0x8000000000008002n, 0x8000000000000080n,
  0x000000000000800an, 0x800000008000000an, 0x8000000080008081n,
  0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n,
];

// Rotation offsets, indexed [x][y].
const R = [
  [0, 36, 3, 41, 18],
  [1, 44, 10, 45, 2],
  [62, 6, 43, 15, 61],
  [28, 55, 25, 21, 56],
  [27, 20, 39, 8, 14],
];

function rotl(x, n) {
  if (n === 0) return x & MASK;
  return (((x << BigInt(n)) | (x >> BigInt(64 - n))) & MASK);
}

function keccakF(s) {
  for (let round = 0; round < 24; round++) {
    // Theta
    const C = new Array(5);
    for (let x = 0; x < 5; x++) {
      C[x] = s[x] ^ s[x + 5] ^ s[x + 10] ^ s[x + 15] ^ s[x + 20];
    }
    const D = new Array(5);
    for (let x = 0; x < 5; x++) {
      D[x] = C[(x + 4) % 5] ^ rotl(C[(x + 1) % 5], 1);
    }
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) s[x + 5 * y] ^= D[x];
    }
    // Rho + Pi
    const B = new Array(25);
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        B[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(s[x + 5 * y], R[x][y]);
      }
    }
    // Chi
    for (let x = 0; x < 5; x++) {
      for (let y = 0; y < 5; y++) {
        s[x + 5 * y] = (B[x + 5 * y] ^ ((~B[(x + 1) % 5 + 5 * y]) & B[(x + 2) % 5 + 5 * y])) & MASK;
      }
    }
    // Iota
    s[0] ^= RC[round];
  }
}

// Keccak-256 of a Buffer/Uint8Array/string. Returns a lowercase hex string
// without the 0x prefix.
function keccak256(data) {
  const input = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const rate = 136; // bytes per block for Keccak-256
  // pad10*1: 0x01, zero bytes, 0x80 as the final byte of the last block.
  const bytes = [...input, 0x01];
  while (bytes.length % rate !== rate - 1) bytes.push(0x00);
  bytes.push(0x80);
  const padded = Buffer.from(bytes);

  const s = new Array(25).fill(0n);
  for (let off = 0; off < padded.length; off += rate) {
    const block = padded.subarray(off, off + rate);
    for (let i = 0; i < rate / 8; i++) {
      s[i] ^= BigInt('0x' + Buffer.from(block.subarray(i * 8, i * 8 + 8)).reverse().toString('hex'));
    }
    keccakF(s);
  }
  const out = Buffer.alloc(32);
  for (let i = 0; i < 4; i++) {
    out.writeBigUInt64LE(s[i] & MASK, i * 8);
  }
  return out.toString('hex');
}

// CREATE2 address: keccak256(0xff ++ deployer ++ salt ++ initcodeHash)[12:].
// deployer/salt/initcodeHash are hex strings with or without 0x.
function create2Address(deployer, saltHex, initcodeHashHex) {
  const d = Buffer.from(deployer.replace(/^0x/, ''), 'hex');
  const salt = Buffer.from(saltHex.replace(/^0x/, ''), 'hex');
  const initHash = Buffer.from(initcodeHashHex.replace(/^0x/, ''), 'hex');
  if (d.length !== 20 || salt.length !== 32 || initHash.length !== 32) {
    throw new Error('create2Address: bad input lengths');
  }
  const hash = keccak256(Buffer.concat([Buffer.from([0xff]), d, salt, initHash]));
  return '0x' + hash.slice(24);
}

module.exports = { keccak256, create2Address };
