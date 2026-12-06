import sepolia from '../../deployments/sepolia.json';
import ens from '../../deployments/ens-sepolia.json';

const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const short = (h) => (typeof h === 'string' && h.length > 12 ? `${h.slice(0, 6)}…${h.slice(-4)}` : h);
const tx = (entry) => (entry && typeof entry.explorerUrl === 'string' ? entry.explorerUrl : null);
const addr = (h) => `<span class="addr">${short(h)}</span>`;

const sellerPayee = ens?.seller?.payee || sepolia?.demo?.seller;
const vaultAddr = sepolia?.vault;

/* ---------- hero gate pulses (slow loop) ---------- */
{
  const svg = document.getElementById('gate-scene');
  const group = document.getElementById('pulses');
  const lanes = [
    ['lane-in', '#16201c', 0.1],
    ['lane-pay', '#1f7a4d', 0.14],
    ['lane-ask', '#b4570a', 0.11],
    ['lane-block', '#b3261e', 0.11],
  ].map(([id, color, speed]) => ({ path: svg.querySelector(`#${id}`), color, speed, len: 0, t: Math.random() }));
  if (!reduced && svg && group) {
    for (const l of lanes) l.len = l.path.getTotalLength();
    const dots = lanes.map((l) => {
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('r', '4.5');
      c.setAttribute('fill', l.color);
      c.setAttribute('opacity', '0.9');
      group.appendChild(c);
      return c;
    });
    let last = performance.now();
    let visible = true;
    new IntersectionObserver(([e]) => { visible = e.isIntersecting; }).observe(svg);
    const frame = (now) => {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      if (visible) {
        lanes.forEach((l, i) => {
          l.t = (l.t + dt * l.speed) % 1;
          const p = l.path.getPointAtLength(l.t * l.len);
          dots[i].setAttribute('cx', p.x.toFixed(1));
          dots[i].setAttribute('cy', p.y.toFixed(1));
        });
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
}

/* ---------- feature: ENS typing ---------- */
{
  const nameEl = document.getElementById('ens-name');
  const resolved = document.getElementById('ens-resolved');
  const full = 'north-studio.eth';
  const done = `resolves to ${short(sellerPayee)} on Sepolia`;
  if (reduced) {
    nameEl.textContent = full;
    resolved.textContent = done;
  } else {
    let i = 0;
    const tick = () => {
      if (i <= full.length) {
        nameEl.textContent = full.slice(0, i);
        i += 1;
        setTimeout(tick, 110);
      } else {
        resolved.textContent = done;
        setTimeout(() => { i = 0; resolved.textContent = ''; setTimeout(tick, 600); }, 3600);
      }
    };
    tick();
  }
}

/* ---------- feature: verdict cycling ---------- */
{
  const chips = Array.from(document.querySelectorAll('.verdict'));
  if (reduced) {
    chips.forEach((c) => c.classList.add('on'));
  } else {
    let i = 0;
    setInterval(() => {
      chips.forEach((c) => c.classList.remove('on'));
      chips[i % chips.length].classList.add('on');
      i += 1;
    }, 1400);
  }
}

/* ---------- feature: time-lock countdown ---------- */
{
  const el = document.getElementById('lock-count');
  if (reduced) {
    el.textContent = 'Request #11: approved on-chain';
  } else {
    let left = 24 * 3600;
    setInterval(() => {
      left = left > 0 ? left - 1 : 24 * 3600;
      const h = String(Math.floor(left / 3600)).padStart(2, '0');
      const m = String(Math.floor((left % 3600) / 60)).padStart(2, '0');
      const s = String(left % 60).padStart(2, '0');
      el.textContent = `Request #11: time lock ${h}:${m}:${s}`;
    }, 1000);
  }
}

/* ---------- feature: vault status (static text from deployments) ---------- */
{
  const shortEl = document.getElementById('vault-short');
  const linkEl = document.getElementById('vault-link');
  const statusEl = document.getElementById('vault-status');
  if (vaultAddr) {
    shortEl.textContent = `vault ${short(vaultAddr)}`;
    linkEl.href = `https://sepolia.etherscan.io/address/${vaultAddr}`;
    statusEl.textContent = `Live vault status: holding Sepolia USDC at ${short(vaultAddr)}`;
  }
}

/* ---------- use-case scenes ---------- */
const sellerTx = sepolia?.demo?.seller;
const approvals = sepolia?.demo?.onchainApprovals || {};
const ensTx = ens?.transactions || {};
const scenes = [
  {
    title: 'Small invoice paid to an ENS seller',
    caption: 'An invoice for 1 USDC to north-studio.eth resolves on-chain, matches the seller record, and the vault relay pays it at once.',
    link: tx(ens?.ensPayment),
    dur: 8000,
    rows: [
      { t: 300, html: 'invoice #1041, 1 USDC to north-studio.eth', cls: 'hl' },
      { t: 1600, html: `ENS resolves to ${short(sellerPayee)}`, cls: '' },
      { t: 3200, html: 'payee matches seller record', cls: 'good' },
      { t: 4400, html: '<span class="tag pay">PAY</span> under the saved limit', cls: 'good' },
      { t: 5800, html: 'relay broadcast, confirmed on Sepolia', cls: 'good' },
    ],
  },
  {
    title: 'Large invoice waits for a person',
    caption: 'A 25 USDC invoice exceeds the saved limit, so a time-locked request waits in the vault until request #11 is approved. Request #12 was later cancelled.',
    link: tx(approvals.relayApprove11),
    dur: 10000,
    rows: [
      { t: 300, html: 'invoice #1042, 25 USDC to north-studio.eth', cls: 'hl' },
      { t: 1600, html: 'records match, but over the saved limit', cls: 'warn' },
      { t: 3000, html: '<span class="tag ask">ASK</span> time-locked request #11 created', cls: 'warn' },
      { t: 4800, html: 'person reviews amount and recipient', cls: '' },
      { t: 6400, html: 'request #11 approved, executed on-chain', cls: 'good' },
      { t: 8000, html: 'request #12 cancelled by the owner, nothing sent', cls: '' },
    ],
  },
  {
    title: 'Phishing invoice blocked',
    caption: 'The invoice names north-studio.eth but the payee address is not the recorded one. Nothing is signed, nothing is sent.',
    link: null,
    dur: 8000,
    rows: [
      { t: 300, html: 'invoice claims: pay north-studio.eth', cls: 'hl' },
      { t: 1600, html: `payee is not the ENS record ${short(sellerPayee)}`, cls: 'bad' },
      { t: 3200, html: 'mismatch flagged as possible impersonation', cls: 'bad' },
      { t: 4400, html: '<span class="tag block">BLOCK</span> rejected before signing', cls: 'bad' },
      { t: 5800, html: 'no transaction, funds stay in the vault', cls: 'hl' },
    ],
  },
  {
    title: 'Off-policy transfer reverts',
    caption: 'The agent signs a transfer the vault never allowlisted. The Bloxchain guard reverts it on-chain, so the vault keeps the funds.',
    link: tx(sepolia?.demo?.offPolicyRejected),
    dur: 8000,
    rows: [
      { t: 300, html: 'agent signs a WETH transfer', cls: 'hl' },
      { t: 1800, html: 'vault guard checks the allowlist', cls: 'warn' },
      { t: 3400, html: 'TargetNotWhitelisted, reverted on-chain', cls: 'bad' },
      { t: 5000, html: '<span class="tag block">BLOCK</span> nothing left the vault', cls: 'good' },
    ],
  },
  {
    title: 'Agent ENS profile resolving',
    caption: 'payguard.eth publishes its agent endpoint on-chain so other agents and apps can find this firewall.',
    link: tx(ensTx.updateAgentEndpoint),
    dur: 7000,
    rows: [
      { t: 300, html: 'lookup payguard.eth', cls: 'hl' },
      { t: 1600, html: 'agent endpoint: payguard-pied.vercel.app', cls: '' },
      { t: 3200, html: 'agent context: payment firewall for AI agents', cls: '' },
      { t: 4600, html: 'records live on ENS (Sepolia)', cls: 'good' },
    ],
  },
];

{
  const host = document.getElementById('scenes');
  const states = scenes.map((s, si) => {
    const card = document.createElement('article');
    card.className = 'scene';
    const linkHtml = s.link
      ? `<a href="${s.link}" target="_blank" rel="noopener">Etherscan</a>` : '';
    card.innerHTML = `<div class="scene-head"><p class="scene-label">Scene ${si + 1} of 5</p>`
      + `<button type="button" class="replay">Replay</button></div>`
      + `<div class="screen"><div class="screen-bar"><i></i><i></i><i></i>`
      + `<span>scene ${si + 1}</span></div><div class="stage"></div><div class="progress"></div></div>`
      + `<div class="scene-body"><h3>${s.title}</h3><p>${s.caption}</p>${linkHtml}</div>`;
    host.appendChild(card);
    const stage = card.querySelector('.stage');
    const bar = card.querySelector('.progress');
    const replay = card.querySelector('.replay');
    const rowEls = s.rows.map((r) => {
      const d = document.createElement('div');
      d.className = `srow${r.cls ? ` ${r.cls}` : ''}`;
      d.innerHTML = r.html;
      stage.appendChild(d);
      return d;
    });
    const st = { scene: s, rows: rowEls, bar, visible: false, start: 0 };
    replay.addEventListener('click', () => {
      st.start = performance.now();
      st.rows.forEach((d) => d.classList.remove('show'));
      if (reduced) st.rows.forEach((d) => d.classList.add('show'));
    });
    if (reduced) {
      rowEls.forEach((d) => d.classList.add('show'));
      bar.style.width = '100%';
    }
    return st;
  });

  if (!reduced) {
    const vis = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const st = states[Number(e.target.dataset.si)];
        if (st) st.visible = e.isIntersecting;
      }
    }, { threshold: 0.25 });
    host.querySelectorAll('.scene').forEach((card, i) => {
      card.dataset.si = String(i);
      vis.observe(card);
      states[i].start = performance.now() + i * 400;
    });
    let last = performance.now();
    const frame = (now) => {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      for (const st of states) {
        if (!st.visible) { st.start += dt * 1000; continue; }
        const elapsed = (now - st.start) % st.scene.dur;
        st.scene.rows.forEach((r, i) => st.rows[i].classList.toggle('show', elapsed >= r.t));
        st.bar.style.width = `${(elapsed / st.scene.dur) * 100}%`;
      }
      requestAnimationFrame(frame);
    };
    requestAnimationFrame(frame);
  }
  void sellerTx;
}

/* ---------- proof table from deployment files ---------- */
{
  const body = document.getElementById('proof-body');
  const rows = [];
  if (sepolia?.vault) {
    rows.push({
      label: 'Governed vault (Sepolia)',
      hash: short(sepolia.vault),
      url: `https://sepolia.etherscan.io/address/${sepolia.vault}`,
      link: 'Etherscan',
    });
  }
  const demo = sepolia?.demo || {};
  const paid = [
    ['Allowed transfer', demo.allowedTransfer],
    ['Relay auto-pay', demo.relayAutoPay],
    ['Human-approved payment', demo.humanApproved],
    ['Off-policy rejection', demo.offPolicyRejected],
  ];
  for (const [label, entry] of paid) {
    if (entry?.txHash && tx(entry)) {
      rows.push({ label, hash: short(entry.txHash), url: tx(entry), link: 'Etherscan' });
    }
  }
  const named = [
    ['On-chain approval requested #', approvals.relayRequest11],
    ['On-chain approval executed #', approvals.relayApprove11],
    ['On-chain approval requested #', approvals.relayRequest12],
    ['On-chain approval cancelled #', approvals.relayCancel12],
  ];
  for (const [label, entry] of named) {
    if (entry?.txHash && tx(entry)) {
      const name = entry.txId != null ? `${label}${entry.txId}` : label.replace(/ #$/, '');
      rows.push({ label: name, hash: short(entry.txHash), url: tx(entry), link: 'Etherscan' });
    }
  }
  const ensNamed = [
    ['ENS registered: payguard.eth', ensTx['register:payguard']],
    ['ENS registered: north-studio.eth', ensTx['register:north-studio']],
    ['Seller records published (multicall)', ensTx.publishRecords],
    ['Agent endpoint updated: payguard.eth', ensTx.updateAgentEndpoint],
  ];
  for (const [label, entry] of ensNamed) {
    if (entry?.txHash && tx(entry)) {
      rows.push({ label, hash: short(entry.txHash), url: tx(entry), link: 'Etherscan' });
    }
  }
  if (ens?.ensPayment?.txHash && tx(ens.ensPayment)) {
    rows.push({
      label: `ENS-resolved payment to ${ens.ensPayment.name || 'seller'}`,
      hash: short(ens.ensPayment.txHash),
      url: tx(ens.ensPayment),
      link: 'Etherscan',
    });
  }
  rows.push({ label: 'ENS name: payguard.eth', hash: 'payguard.eth', url: 'https://sepolia.app.ens.domains/payguard.eth', link: 'ENS app' });
  rows.push({ label: 'ENS name: north-studio.eth', hash: 'north-studio.eth', url: 'https://sepolia.app.ens.domains/north-studio.eth', link: 'ENS app' });

  for (const r of rows) {
    const tr = document.createElement('tr');
    const name = document.createElement('td');
    name.textContent = r.label;
    const hash = document.createElement('td');
    hash.className = 'hash';
    hash.textContent = r.hash;
    const link = document.createElement('td');
    const a = document.createElement('a');
    a.href = r.url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = r.link;
    link.appendChild(a);
    tr.append(name, hash, link);
    body.appendChild(tr);
  }
}
