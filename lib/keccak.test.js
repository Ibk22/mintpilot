// Test vectors for lib/keccak.js. Run: node lib/keccak.test.js
// Exits non-zero on any mismatch.
'use strict';
const { keccak256, create2Address } = require('./keccak');

let failures = 0;
function check(label, got, want) {
  const ok = String(got).toLowerCase() === String(want).toLowerCase();
  console.log((ok ? 'ok   ' : 'FAIL ') + label + ': ' + got);
  if (!ok) { console.log('      expected: ' + want); failures++; }
}

// Well-known Keccak-256 vectors.
check('keccak256("")', '0x' + keccak256(Buffer.alloc(0)),
  '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
check('keccak256("abc")', '0x' + keccak256('abc'),
  '0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
check('keccak256("hello world")', '0x' + keccak256('hello world'),
  '0x47173285a8d7341e5e972fc677286384f802f8ef42a5ec5f03bbfa254cb01fad');

// Guardian Lion build record (contracts/guardian-lion/build_info.json):
// salt = keccak256("guardian-lion-v1").
check('keccak256("guardian-lion-v1")', '0x' + keccak256('guardian-lion-v1'),
  '0x2525c804e7939cb04e0231f175c50a6c81bbaa802a24f8c70af366a0f3ed32ae');

// CREATE2 prediction for Guardian Lion: factory 0x4e59b44847b379578588920cA78FbF26c0B4956C,
// initcode hash 0x765bebfc7e6e72852ba241b17ede5f492020689514464cba377f2251853596aa
// must reproduce the deployed address 0xdddb9129c40561b0b697d2a2fc22429f04c181d6.
check('create2Address(guardian-lion)',
  create2Address('0x4e59b44847b379578588920cA78FbF26c0B4956C',
    '0x2525c804e7939cb04e0231f175c50a6c81bbaa802a24f8c70af366a0f3ed32ae',
    '0x765bebfc7e6e72852ba241b17ede5f492020689514464cba377f2251853596aa'),
  '0xdddb9129c40561b0b697d2a2fc22429f04c181d6');

if (failures) { console.log(failures + ' FAILURES'); process.exit(1); }
console.log('all keccak tests passed');
