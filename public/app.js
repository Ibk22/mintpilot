// MintPilot dashboard + launch wizard (frontend, no dependencies).
const $ = (id) => document.getElementById(id);
const short = (a) => a.slice(0, 6) + '…' + a.slice(-4);
const fmt = (n) => n === null || n === undefined ? '—' : n.toLocaleString('en-US');
const fmtBnb = (n) => n === null || n === undefined ? '—' : n.toFixed(6) + ' BNB';
const fmtVel = (n) => n === null || n === undefined ? 'n/a' : n.toFixed(1);

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));
}

// ---------- dashboard ----------

async function load() {
  const btn = $('refresh');
  btn.disabled = true;
  try {
    const res = await fetch('/api/collections');
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    const t = data.totals;
    $('t-collections').textContent = fmt(t.collections);
    $('t-minted').textContent = fmt(t.minted);
    $('t-revenue').textContent = fmtBnb(t.estRevenueBnb) +
      (t.estRevenueUsd !== null && t.estRevenueUsd !== undefined ? '  (≈ $' + t.estRevenueUsd.toFixed(2) + ')' : '');
    $('t-balance').textContent = fmtBnb(t.balanceBnb) +
      (t.balanceUsd !== null && t.balanceUsd !== undefined ? '  (≈ $' + t.balanceUsd.toFixed(2) + ')' : '');
    $('t-price').textContent = data.bnbUsd ? '$' + data.bnbUsd.toLocaleString('en-US', { maximumFractionDigits: 2 }) : '—';
    $('r-total').textContent = fmtBnb(t.estRevenueBnb) +
      (t.estRevenueUsd !== null && t.estRevenueUsd !== undefined ? ' (≈ $' + t.estRevenueUsd.toFixed(2) + ')' : '');
    $('r-paid').textContent = fmt(t.paidMints);
    $('r-free').textContent = fmt(t.freeMints);
    $('r-waiting').textContent = fmtBnb(t.balanceBnb);
    $('r-known').textContent = fmt(t.revenueKnown) + ' of ' + fmt(t.collections) + ' collections';
    $('updated').textContent = 'Updated ' + new Date(data.updatedAt).toLocaleTimeString() + ' · auto-refreshes every 60s';
    $('velocity-note').textContent = data.velocityAvailable
      ? 'Velocity counts mint events (ERC-721 transfers from the zero address) over the trailing ' + data.velocityWindowDays + ' days, divided by ' + data.velocityWindowDays + '.'
      : 'Mint velocity is unavailable right now: the RPC endpoint in use does not serve eth_getLogs, so recent mint events cannot be counted. No number is shown rather than a guessed one. Point BSC_RPC at a log-capable endpoint to enable it.';
    const ins = $('insights');
    if (ins) {
      ins.innerHTML = (data.insights && data.insights.length)
        ? data.insights.map((t) => '<li>' + escapeHtml(t) + '</li>').join('')
        : '<li class="empty-note">No insights from this read yet.</li>';
    }
    const rows = [...data.collections].sort((a, b) => (b.minted || 0) - (a.minted || 0));
    $('rows').innerHTML = rows.map((c) => `
      <tr>
        <td>
          <span class="cname">${escapeHtml(c.name)}</span><span class="sym">${escapeHtml(c.symbol || '')}</span><br>
          <span class="addr" title="${c.address}"><a href="https://bscscan.com/address/${c.address}" target="_blank" rel="noopener">${short(c.address)}</a></span>
          ${c.ok ? '' : '<div class="err">Live read failed for this contract.</div>'}
        </td>
        <td>${fmt(c.minted)}</td>
        <td>${fmtVel(c.velocityPerDay)}</td>
        <td>${c.paidMints === null || c.paidMints === undefined ? 'n/a' : fmt(c.paidMints)}</td>
        <td>${c.priceBnb === null || c.priceBnb === undefined ? 'n/a' : fmtBnb(c.priceBnb)}</td>
        <td>${c.estRevenueBnb === null || c.estRevenueBnb === undefined ? 'n/a' : fmtBnb(c.estRevenueBnb)}</td>
        <td>${fmtBnb(c.balanceBnb)}</td>
      </tr>`).join('');
  } catch (e) {
    $('updated').textContent = 'Could not load live data: ' + e.message;
  } finally {
    btn.disabled = false;
  }
}

// ---------- launch wizard ----------

// The wizard prepares a launch package and waits for one approval.
// It never deploys, mints, signs or broadcasts anything.
const wiz = {
  state: null,       // GET /api/launch response
  selectedSlug: null,
  pkg: null,         // prepared package (POST /api/launch/prepare response)
  error: null,
};

const ART_BODY = '#2E7D5B';   // Jade body for the preview draw
const ART_ACCENT = '#FFD700'; // Gold accent
const ART_BG = '#14213D';     // Midnight background

// Expand a 12x12 quadrant (mirrored on both axes) to the 24x24 grid,
// then render it as SVG rects, one rect per horizontal run.
function artSvg(pixels, size) {
  const top = pixels.map((row) => row + [...row].reverse().join(''));
  const grid = [...top, ...[...top].reverse()];
  let rects = `<rect x="0" y="0" width="24" height="24" fill="${ART_BG}"/>`;
  grid.forEach((row, y) => {
    let x = 0;
    while (x < row.length) {
      const ch = row[x];
      if (ch === '.') { x++; continue; }
      let w = 1;
      while (x + w < row.length && row[x + w] === ch) w++;
      const fill = ch === 'B' ? ART_BODY : ART_ACCENT;
      rects += `<rect x="${x}" y="${y}" width="${w}" height="1" fill="${fill}"/>`;
      x += w;
    }
  });
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" shape-rendering="crispEdges" width="${size || 144}" height="${size || 144}">${rects}</svg>`;
}

function selectedTheme() {
  if (!wiz.state) return null;
  return wiz.state.queue.find((t) => t.slug === wiz.selectedSlug) || null;
}

function renderWizard() {
  const box = $('wizard-body');
  const st = wiz.state;
  if (!st) { box.innerHTML = '<p class="note">Loading the launch queue…</p>'; return; }

  const plan = st.plan;
  // A decided plan: show the decision and offer a fresh launch.
  if (plan && plan.status !== 'draft') {
    const decided = plan.status === 'approved';
    box.innerHTML = `
      <div class="banner ${decided ? 'ok' : 'no'}">
        <strong>${decided ? 'Approved' : 'Rejected'}:</strong>
        ${escapeHtml(plan.name)} (${escapeHtml(plan.symbol)})
        ${plan.predictedAddress ? '· predicted address <a href="https://bscscan.com/address/' + plan.predictedAddress + '" target="_blank" rel="noopener">' + short(plan.predictedAddress) + '</a>' : ''}
        ${plan.decidedAt ? '· decided ' + new Date(plan.decidedAt).toLocaleString() : ''}
        ${plan.reason ? '<br>Reason: ' + escapeHtml(plan.reason) : ''}
      </div>
      <p class="note">${decided
        ? 'Approved packages are never broadcast by this app. The package (contract source, initcode and calldata) is ready for the owner to sign in their Binance wallet flow.'
        : 'Nothing was deployed. Pick the next theme when ready.'}</p>
      <button id="wz-again">Prepare another launch</button>`;
    $('wz-again').addEventListener('click', () => {
      wiz.pkg = null; wiz.selectedSlug = st.next; renderWizard();
    });
    return;
  }

  // A draft plan with a prepared package: show the preview + approval step.
  if (plan && plan.status === 'draft' && wiz.pkg && wiz.pkg.slug === plan.slug) {
    renderPreview(box, wiz.pkg);
    return;
  }

  // Steps 1-2: pick a theme, confirm the mint terms, generate the package.
  const unlaunched = st.queue.filter((t) => !t.launched);
  const theme = selectedTheme() || unlaunched[0];
  if (!theme) {
    box.innerHTML = '<p class="note">The launch queue is empty — every queued theme has launched. Add fresh themes to <code>launch-queue.json</code> to keep going.</p>';
    return;
  }
  wiz.selectedSlug = theme.slug;
  const d = st.defaults;
  box.innerHTML = `
    <div class="steps"><span class="step on">1 · Theme</span><span class="step">2 · Terms</span><span class="step">3 · Preview</span><span class="step">4 · Approval</span></div>
    <div class="wizard-grid">
      <div class="art">${artSvg(theme.pixels, 168)}<div class="art-cap">Pixel art preview — one trait draw of the ${escapeHtml(theme.english)} emblem</div></div>
      <div>
        <label class="field-label" for="wz-theme">Next launch</label>
        <select id="wz-theme" class="field">${unlaunched.map((t) =>
          `<option value="${t.slug}" ${t.slug === theme.slug ? 'selected' : ''}>${escapeHtml(t.english)} (${escapeHtml(t.symbol)})</option>`).join('')}</select>
        <p class="note">${escapeHtml(theme.story)}</p>
        <p class="note">Forms: ${theme.forms.map(escapeHtml).join(' · ')}</p>
        <div class="terms">
          <label>Max supply <input id="wz-supply" class="field" type="number" min="1" max="10000" value="${d.supply}"></label>
          <label>Free supply <input id="wz-free" class="field" type="number" min="0" value="${d.freeSupply}"></label>
          <label>Mint price (BNB) <input id="wz-price" class="field" type="number" step="0.0001" min="0.0001" max="1" value="${d.priceBnb}"></label>
          <label>Max / wallet <input id="wz-max" class="field" type="number" min="1" max="10" value="${d.maxPerWallet}"></label>
        </div>
        <p class="note">Fixed by the template standard: payout <code>${short(st.constants.payout)}</code> (immutable),
          5% ERC-2981 royalty to payout, Agent ID gate, revenue held in the contract until <code>withdraw()</code>.
          ${st.solcAvailable ? '' : '<br><strong>Note:</strong> solc is not available in this environment, so the package will be prepared without compiling — no predicted address until it is compiled.'}</p>
        <button id="wz-generate">Generate launch package</button>
        <span class="wz-status" id="wz-status">${wiz.error ? '<span class="err">' + escapeHtml(wiz.error) + '</span>' : ''}</span>
      </div>
    </div>`;
  $('wz-theme').addEventListener('change', (e) => { wiz.selectedSlug = e.target.value; wiz.error = null; renderWizard(); });
  $('wz-generate').addEventListener('click', async () => {
    const btn = $('wz-generate');
    btn.disabled = true;
    $('wz-status').textContent = 'Compiling the contract and predicting the address…';
    try {
      const terms = {
        supply: parseInt($('wz-supply').value, 10),
        freeSupply: parseInt($('wz-free').value, 10),
        priceBnb: parseFloat($('wz-price').value),
        maxPerWallet: parseInt($('wz-max').value, 10),
        royaltyBps: 500,
      };
      const res = await fetch('/api/launch/prepare', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ slug: wiz.selectedSlug, terms }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      wiz.pkg = data.package;
      wiz.state.plan = data.plan;
      wiz.error = null;
      renderWizard();
    } catch (e) {
      wiz.error = e.message;
      renderWizard();
    }
  });
}

function kv(k, v) {
  return `<div class="kv"><span class="k">${k}</span><span class="v">${v}</span></div>`;
}

function renderPreview(box, pkg) {
  const st = wiz.state;
  const theme = st.queue.find((t) => t.slug === pkg.slug);
  box.innerHTML = `
    <div class="steps"><span class="step done">1 · Theme</span><span class="step done">2 · Terms</span><span class="step on">3 · Preview</span><span class="step">4 · Approval</span></div>
    <div class="wizard-grid">
      <div class="art">${artSvg(theme.pixels, 168)}<div class="art-cap">${escapeHtml(pkg.english)} emblem — ${escapeHtml(pkg.symbol)}</div></div>
      <div>
        <h3>${escapeHtml(pkg.name)} <span class="sym">${escapeHtml(pkg.symbol)}</span></h3>
        <div class="kv-list">
          ${kv('Contract', escapeHtml(pkg.contract))}
          ${kv('Max supply', fmt(pkg.terms.supply))}
          ${kv('Free first mints', fmt(pkg.terms.freeSupply))}
          ${kv('Mint price after free', pkg.terms.priceBnb + ' BNB')}
          ${kv('Max per wallet', fmt(pkg.terms.maxPerWallet))}
          ${kv('Royalty', '5% ERC-2981 to payout')}
          ${kv('Payout (immutable)', '<a href="https://bscscan.com/address/' + pkg.payout + '" target="_blank" rel="noopener">' + short(pkg.payout) + '</a>')}
          ${kv('Factory', '<a href="https://bscscan.com/address/' + pkg.factory + '" target="_blank" rel="noopener">' + short(pkg.factory) + '</a>')}
          ${pkg.compiled ? kv('Salt', '<code>' + escapeHtml(pkg.salt) + '</code>') : ''}
          ${pkg.compiled ? kv('Predicted address', '<a href="https://bscscan.com/address/' + pkg.predictedAddress + '" target="_blank" rel="noopener">' + pkg.predictedAddress + '</a>') : ''}
          ${pkg.compiled ? kv('Initcode hash', '<code>' + escapeHtml(pkg.initcodeHash) + '</code>') : ''}
          ${pkg.compiled ? kv('Creation / initcode / runtime', fmt(pkg.creationBytes) + ' / ' + fmt(pkg.initcodeBytes) + ' / ' + fmt(pkg.runtimeBytes) + ' bytes' + (pkg.runtimeUnderLimit ? ' · under the 24,576-byte limit' : ' · OVER the 24,576-byte limit')) : ''}
          ${pkg.compiled ? '' : kv('Compile', '<span class="err">solc unavailable — ' + escapeHtml(pkg.compileError || 'not compiled') + '. No predicted address yet.</span>')}
        </div>
        ${pkg.compiled ? `<p class="note">Calldata for the factory call (salt + initcode):<br><code class="mono">${escapeHtml(pkg.calldata.slice(0, 120))}…</code></p>` : ''}
        <p><a href="/api/launch/source/${pkg.slug}" target="_blank" rel="noopener">View the generated contract source</a> (${fmt(pkg.sourceLength)} chars)</p>
        <p class="note"><strong>This app never deploys or broadcasts.</strong> Approving only records the decision.
          On mainnet the package goes to the owner's Binance wallet flow to sign; nothing moves until then.</p>
        <div class="approve-row">
          <button id="wz-approve">Approve this launch</button>
          <button id="wz-reject" class="ghost">Reject</button>
          <input id="wz-reason" class="field" placeholder="Reason (optional, for rejects)">
        </div>
        <span class="wz-status" id="wz-status">${wiz.error ? '<span class="err">' + escapeHtml(wiz.error) + '</span>' : ''}</span>
      </div>
    </div>`;
  const decide = async (approved) => {
    const btn = $(approved ? 'wz-approve' : 'wz-reject');
    btn.disabled = true;
    $('wz-status').textContent = 'Recording…';
    try {
      const res = await fetch('/api/launch/' + (approved ? 'approve' : 'reject'), {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ slug: pkg.slug, reason: $('wz-reason').value || null }),
      });
      const data = await res.json();
      if (data.error) throw new Error(data.error);
      wiz.state.plan = data.plan;
      wiz.pkg = null;
      wiz.error = null;
      await refreshWizard();
    } catch (e) {
      wiz.error = e.message;
      renderWizard();
    }
  };
  $('wz-approve').addEventListener('click', () => decide(true));
  $('wz-reject').addEventListener('click', () => decide(false));
}

async function refreshWizard() {
  try {
    const res = await fetch('/api/launch');
    wiz.state = await res.json();
    if (!wiz.selectedSlug) wiz.selectedSlug = wiz.state.next;
    renderWizard();
  } catch (e) {
    $('wizard-body').innerHTML = '<p class="err">Could not load the launch wizard: ' + escapeHtml(e.message) + '</p>';
  }
}

$('refresh').addEventListener('click', load);
load();
setInterval(load, 60000);
refreshWizard();

// ---------- judge mode (BSC testnet) ----------

// Same prepare -> approve -> deploy flow as the wizard, executed on BSC
// testnet by the server with a testnet-only key. The panel re-renders
// from GET /api/judge after every step.
const jz = { state: null, pkg: null, selectedSlug: null, error: null, busy: null, fresh: false };

async function judgeFetch(path, body) {
  const res = await fetch(path, body ? {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  } : {});
  const data = await res.json();
  if (data.error) throw new Error(data.error);
  return data;
}

async function refreshJudge() {
  try {
    jz.state = await judgeFetch('/api/judge');
    if (!jz.selectedSlug) jz.selectedSlug = jz.state.next;
    renderJudge();
  } catch (e) {
    $('judge-body').innerHTML = '<p class="err">Could not load judge mode: ' + escapeHtml(e.message) + '</p>';
  }
}

function judgeAct(id, label, fn) {
  const btn = $(id);
  if (!btn) return;
  btn.addEventListener('click', async () => {
    jz.busy = label; jz.error = null; renderJudge();
    try { await fn(); } catch (e) { jz.error = e.message; }
    jz.busy = null;
    await refreshJudge();
  });
}

function renderJudge() {
  const box = $('judge-body');
  const st = jz.state;
  if (!st) { box.innerHTML = '<p class="note">Loading judge mode…</p>'; return; }
  const ex = st.explorer;
  const dep = st.deployer;
  const bal = dep.balanceBnb;
  const lowBal = bal === null || bal < 0.005;
  const plan = jz.fresh ? null : st.plan;
  const status = (txt) => jz.busy
    ? '<span class="wz-status">' + escapeHtml(jz.busy) + '…</span>'
    : (jz.error ? '<span class="wz-status"><span class="err">' + escapeHtml(jz.error) + '</span></span>' : (txt || ''));

  let html = '<div class="kv-list">' +
    kv('Network', 'BSC Testnet (chain ' + st.chainId + ') · factory ' +
      (st.factoryOnChain ? 'live at <a href="' + ex + '/address/' + st.factory + '" target="_blank" rel="noopener">' + short(st.factory) + '</a>' : 'not reachable')) +
    kv('Testnet deployer', '<a href="' + ex + '/address/' + dep.address + '" target="_blank" rel="noopener">' + dep.address + '</a>') +
    kv('Deployer balance', bal === null ? 'unavailable' : bal.toFixed(6) + ' tBNB' +
      (lowBal ? ' — <span class="err">too low to deploy. Fund this address with free testnet BNB from a BSC testnet faucet (≈0.02 tBNB covers everything below), then refresh.</span>' : '')) +
    kv('Mock Agent ID', st.mock
      ? '<a href="' + ex + '/address/' + st.mock.address + '" target="_blank" rel="noopener">' + st.mock.address + '</a> · deployed ' + new Date(st.mock.at).toLocaleString()
      : 'not deployed yet') +
    '</div>';

  if (!st.mock) {
    html += '<p class="note"><strong>Step 0.</strong> Deploy the mock Agent ID contract — the testnet stand-in for the ' +
      'mainnet-only Binance .ai Agent ID gate. Every testnet collection points its gate at it.</p>' +
      '<button id="jz-mock"' + (jz.busy ? ' disabled' : '') + '>Deploy mock Agent ID (testnet)</button>' + status();
    box.innerHTML = html;
    judgeAct('jz-mock', 'Deploying the mock Agent ID', async () => { await judgeFetch('/api/judge/mock', {}); });
    return;
  }

  // A deployed plan: show the result and the mint check.
  if (plan && plan.status === 'deployed') {
    const d = st.deployments.find((x) => x.slug === plan.slug);
    const mint = st.mints.filter((m) => m.slug === plan.slug).slice(-1)[0];
    html += '<div class="banner ok"><strong>Deployed on BSC testnet:</strong> ' + escapeHtml(plan.name) +
      ' (' + escapeHtml(plan.symbol) + ') at <a href="' + ex + '/address/' + plan.address + '" target="_blank" rel="noopener">' + plan.address + '</a>' +
      (plan.deployTx ? '<br>Deploy tx <a href="' + ex + '/tx/' + plan.deployTx + '" target="_blank" rel="noopener">' + short(plan.deployTx) + '</a>' : '') +
      (d && d.totalSupply !== null ? '<br>Total supply so far: ' + fmt(d.totalSupply) : '') +
      (mint ? '<br>Test mint confirmed: supply ' + mint.totalSupply + ', tokenURI resolves to on-chain JSON metadata' + (mint.tokenName ? ' ("' + escapeHtml(mint.tokenName) + '")' : '') + ' · <a href="' + ex + '/tx/' + mint.txHash + '" target="_blank" rel="noopener">mint tx</a>' : '') +
      '</div>' +
      '<div class="approve-row"><button id="jz-mint"' + (jz.busy ? ' disabled' : '') + '>Mint one (testnet)</button>' +
      '<button id="jz-again" class="ghost">Prepare another testnet launch</button></div>' + status();
    box.innerHTML = html;
    judgeAct('jz-mint', 'Minting on testnet', async () => { await judgeFetch('/api/judge/mint', { slug: plan.slug }); });
    judgeAct('jz-again', null, async () => { jz.pkg = null; jz.fresh = true; jz.selectedSlug = st.next; });
    return;
  }

  // An approved plan waiting for its deploy.
  if (plan && plan.status === 'approved') {
    html += '<div class="banner ok"><strong>Approved for testnet:</strong> ' + escapeHtml(plan.name) +
      ' (' + escapeHtml(plan.symbol) + ') · predicted address <a href="' + ex + '/address/' + plan.predictedAddress + '" target="_blank" rel="noopener">' + plan.predictedAddress + '</a></div>' +
      '<div class="approve-row"><button id="jz-deploy"' + (jz.busy || lowBal ? ' disabled' : '') + '>Deploy to BSC testnet</button></div>' +
      (lowBal ? '<p class="note">Deployment is disabled until the deployer holds tBNB.</p>' : '') + status();
    box.innerHTML = html;
    judgeAct('jz-deploy', 'Deploying to BSC testnet', async () => { await judgeFetch('/api/judge/deploy', {}); });
    return;
  }

  // A decided (rejected) plan.
  if (plan && plan.status === 'rejected') {
    html += '<div class="banner no"><strong>Rejected:</strong> ' + escapeHtml(plan.name) + ' — nothing was deployed.</div>' +
      '<button id="jz-again">Prepare another testnet launch</button>';
    box.innerHTML = html;
    judgeAct('jz-again', null, async () => { jz.pkg = null; jz.fresh = true; jz.selectedSlug = st.next; });
    return;
  }

  // A draft plan with a prepared package: preview + approval.
  if (plan && plan.status === 'draft' && jz.pkg && jz.pkg.slug === plan.slug) {
    const pkg = jz.pkg;
    const theme = st.queue.find((t) => t.slug === pkg.slug);
    html += '<div class="steps"><span class="step done">0 · Mock ID</span><span class="step done">1 · Theme</span><span class="step done">2 · Terms</span><span class="step on">3 · Preview</span><span class="step">4 · Approve &amp; deploy</span></div>' +
      '<div class="wizard-grid"><div class="art">' + artSvg(theme.pixels, 168) + '<div class="art-cap">' + escapeHtml(pkg.english) + ' emblem — ' + escapeHtml(pkg.symbol) + '</div></div>' +
      '<div><h3>' + escapeHtml(pkg.name) + ' <span class="sym">' + escapeHtml(pkg.symbol) + '</span></h3><div class="kv-list">' +
      kv('Max supply', fmt(pkg.terms.supply)) +
      kv('Free first mints', fmt(pkg.terms.freeSupply)) +
      kv('Mint price after free', pkg.terms.priceBnb + ' tBNB') +
      kv('Owner / payout (testnet)', short(pkg.owner)) +
      kv('Agent ID gate (mock)', '<a href="' + ex + '/address/' + pkg.agentId + '" target="_blank" rel="noopener">' + short(pkg.agentId) + '</a>') +
      (pkg.compiled ? kv('Predicted testnet address', '<a href="' + ex + '/address/' + pkg.predictedAddress + '" target="_blank" rel="noopener">' + pkg.predictedAddress + '</a>') : kv('Compile', '<span class="err">' + escapeHtml(pkg.compileError || 'not compiled') + '</span>')) +
      '</div>' +
      '<div class="approve-row"><button id="jz-approve">Approve testnet launch</button><button id="jz-reject" class="ghost">Reject</button></div>' +
      status() + '</div></div>';
    box.innerHTML = html;
    judgeAct('jz-approve', 'Recording approval', async () => {
      const data = await judgeFetch('/api/judge/approve', { slug: pkg.slug });
      jz.state.plan = data.plan; jz.pkg = null;
    });
    judgeAct('jz-reject', 'Recording rejection', async () => {
      const data = await judgeFetch('/api/judge/reject', { slug: pkg.slug });
      jz.state.plan = data.plan; jz.pkg = null;
    });
    return;
  }

  // Steps 1-2: pick a theme and terms, prepare the testnet package.
  const unlaunched = st.queue.filter((t) => !t.launched);
  const theme = st.queue.find((t) => t.slug === jz.selectedSlug) || unlaunched[0];
  if (!theme) {
    box.innerHTML = html + '<p class="note">The launch queue is empty — every queued theme has launched.</p>';
    return;
  }
  jz.selectedSlug = theme.slug;
  const d = st.defaults;
  html += '<div class="steps"><span class="step done">0 · Mock ID</span><span class="step on">1 · Theme</span><span class="step">2 · Terms</span><span class="step">3 · Preview</span><span class="step">4 · Approve &amp; deploy</span></div>' +
    '<div class="wizard-grid"><div class="art">' + artSvg(theme.pixels, 168) + '<div class="art-cap">Pixel art preview — ' + escapeHtml(theme.english) + '</div></div>' +
    '<div><label class="field-label" for="jz-theme">Testnet launch</label>' +
    '<select id="jz-theme" class="field">' + unlaunched.map((t) =>
      '<option value="' + t.slug + '"' + (t.slug === theme.slug ? ' selected' : '') + '>' + escapeHtml(t.english) + ' (' + escapeHtml(t.symbol) + ')</option>').join('') + '</select>' +
    '<p class="note">' + escapeHtml(theme.story) + '</p>' +
    '<div class="terms">' +
    '<label>Max supply <input id="jz-supply" class="field" type="number" min="1" max="10000" value="' + d.supply + '"></label>' +
    '<label>Free supply <input id="jz-free" class="field" type="number" min="0" value="' + d.freeSupply + '"></label>' +
    '<label>Mint price (tBNB) <input id="jz-price" class="field" type="number" step="0.0001" min="0.0001" max="1" value="' + d.priceBnb + '"></label>' +
    '<label>Max / wallet <input id="jz-max" class="field" type="number" min="1" max="10" value="' + d.maxPerWallet + '"></label>' +
    '</div>' +
    '<button id="jz-generate"' + (jz.busy ? ' disabled' : '') + '>Generate testnet package</button>' + status() +
    '</div></div>';
  box.innerHTML = html;
  $('jz-theme').addEventListener('change', (e) => { jz.selectedSlug = e.target.value; jz.error = null; renderJudge(); });
  judgeAct('jz-generate', 'Compiling the testnet package', async () => {
    const terms = {
      supply: parseInt($('jz-supply').value, 10),
      freeSupply: parseInt($('jz-free').value, 10),
      priceBnb: parseFloat($('jz-price').value),
      maxPerWallet: parseInt($('jz-max').value, 10),
      royaltyBps: 500,
    };
    const data = await judgeFetch('/api/judge/prepare', { slug: jz.selectedSlug, terms });
    jz.pkg = data.package;
    jz.state.plan = data.plan;
    jz.fresh = false;
  });
}

refreshJudge();
