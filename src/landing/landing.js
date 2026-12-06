import sepolia from '../../deployments/sepolia.json';
import ens from '../../deployments/ens-sepolia.json';

const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
const short = (h) => (typeof h === 'string' && h.length > 12 ? `${h.slice(0, 6)}…${h.slice(-4)}` : h);
const tx = (entry) => (entry && typeof entry.explorerUrl === 'string' ? entry.explorerUrl : null);

/* ---------- scroll reveals ---------- */
const revealIO = new IntersectionObserver((entries) => {
  for (const e of entries) if (e.isIntersecting) { e.target.classList.add('in'); revealIO.unobserve(e.target); }
}, { threshold: 0.12 });
document.querySelectorAll('.reveal').forEach((el, i) => {
  if (reduced) { el.classList.add('in'); return; }
  el.style.transitionDelay = `${Math.min(i % 6, 5) * 70}ms`;
  revealIO.observe(el);
});

/* ---------- card tilt + cursor glow ---------- */
if (!reduced && window.matchMedia('(pointer: fine)').matches) {
  document.querySelectorAll('[data-tilt]').forEach((card) => {
    card.addEventListener('pointermove', (ev) => {
      const r = card.getBoundingClientRect();
      const x = (ev.clientX - r.left) / r.width;
      const y = (ev.clientY - r.top) / r.height;
      card.style.setProperty('--mx', `${x * 100}%`);
      card.style.setProperty('--my', `${y * 100}%`);
      card.style.transform = `perspective(900px) rotateX(${((0.5 - y) * 5).toFixed(2)}deg) rotateY(${((x - 0.5) * 5).toFixed(2)}deg)`;
    });
    card.addEventListener('pointerleave', () => { card.style.transform = ''; });
  });
}

/* ---------- hero gate pulses ---------- */
{
  const svg = document.getElementById('gate-scene');
  const group = document.getElementById('pulses');
  const lanes = [
    ['lane-in', '#6A6BF5', 0.22],
    ['lane-pay', '#3EC5A8', 0.3],
    ['lane-ask', '#F5A03C', 0.24],
    ['lane-block', '#F2622A', 0.24],
  ].map(([id, color, speed]) => ({ path: svg.querySelector(`#${id}`), color, speed, len: 0, t: Math.random() }));
  if (!reduced && svg && group) {
    for (const l of lanes) l.len = l.path.getTotalLength();
    const dots = lanes.map((l) => {
      const c = document.createElementNS('http://www.w3.org/2000/svg', 'circle');
      c.setAttribute('r', '4.5');
      c.setAttribute('fill', l.color);
      c.setAttribute('opacity', '0.95');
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
  if (reduced) {
    nameEl.textContent = full;
    resolved.classList.add('show');
  } else {
    let i = 0;
    const tick = () => {
      if (i <= full.length) {
        nameEl.textContent = full.slice(0, i);
        i += 1;
        setTimeout(tick, 90);
      } else {
        resolved.classList.add('show');
        setTimeout(() => { i = 0; resolved.classList.remove('show'); setTimeout(tick, 500); }, 3400);
      }
    };
    tick();
  }
}

/* ---------- feature: verdict chips cycle ---------- */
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
    }, 1200);
  }
}

/* ---------- use-case scenes ---------- */
const sellerTx = sepolia?.demo?.seller;
const approvals = sepolia?.demo?.onchainApprovals || {};
const ensTx = ens?.transactions || {};
const scenes = [
  {
    title: 'Small invoice auto-paid to an ENS seller',
    caption: 'Invoice for 1 USDC to north-studio.eth resolves on-chain, matches the seller record, and the vault relay pays it at once.',
    link: tx(ens?.ensPayment),
    dur: 8000,
    rows: [
      { t: 300, html: 'invoice #1041 · 1 USDC → north-studio.eth', cls: 'hl' },
      { t: 1600, html: 'ENS resolves → 0xcF17…3650' },
      { t: 3200, html: 'payee matches seller record ✓', cls: 'good' },
      { t: 4400, html: '<span class="tag pay">PAY</span> under policy limit', cls: 'good' },
      { t: 5800, html: 'relay broadcast → confirmed on Sepolia ✓', cls: 'good' },
    ],
  },
  {
    title: 'Large invoice → ASK → human approves on-chain',
    caption: 'A 25 USDC invoice exceeds the auto-pay limit, so the agent request waits in the vault until a human approves request #11.',
    link: tx(approvals.relayApprove11),
    dur: 9000,
    rows: [
      { t: 300, html: 'invoice #1042 · 25 USDC → north-studio.eth', cls: 'hl' },
      { t: 1600, html: 'records match — but over the auto-pay limit', cls: 'warn' },
      { t: 3000, html: '<span class="tag ask">ASK</span> time-locked request #11 created', cls: 'warn' },
      { t: 4800, html: 'human reviews amount + recipient…' },
      { t: 6400, html: 'Approve clicked → executed on-chain ✓', cls: 'good' },
    ],
  },
  {
    title: 'Phishing invoice blocked',
    caption: 'The invoice names north-studio.eth but the payee address is not the recorded one. Nothing is signed, nothing is sent.',
    link: null,
    dur: 8000,
    rows: [
      { t: 300, html: 'invoice claims: pay north-studio.eth', cls: 'hl' },
      { t: 1600, html: 'payee ≠ ENS record 0xcF17…3650', cls: 'bad' },
      { t: 3200, html: 'mismatch highlighted — possible impersonation', cls: 'bad' },
      { t: 4400, html: '<span class="tag block">BLOCK</span> rejected before signing', cls: 'bad' },
      { t: 5800, html: 'no transaction · funds stay in the vault', cls: 'hl' },
    ],
  },
  {
    title: 'Compromised agent tries to move WETH',
    caption: 'The agent signs a transfer the vault never allowlisted. The Bloxchain guard reverts it on-chain — the vault keeps the funds.',
    link: tx(sepolia?.demo?.offPolicyRejected),
    dur: 8000,
    rows: [
      { t: 300, html: 'agent signs WETH transfer…', cls: 'hl' },
      { t: 1800, html: 'vault guard checks the allowlist…', cls: 'warn' },
      { t: 3400, html: 'TargetNotWhitelisted — reverted on-chain', cls: 'bad' },
      { t: 5000, html: '<span class="tag block">BLOCK</span> nothing left the vault ✓', cls: 'good' },
    ],
  },
  {
    title: 'Agent ENS profile resolving',
    caption: 'payguard.eth publishes its agent endpoint on-chain so other agents and apps can discover this firewall.',
    link: tx(ensTx.updateAgentEndpoint),
    dur: 7000,
    rows: [
      { t: 300, html: 'lookup payguard.eth…', cls: 'hl' },
      { t: 1600, html: 'agent-endpoint[web] → payguard-demo-steel.vercel.app' },
      { t: 3200, html: 'agent-context → payment firewall for AI agents' },
      { t: 4600, html: 'records live on ENSv2 (Sepolia) ✓', cls: 'good' },
    ],
  },
];

{
  const host = document.getElementById('scenes');
  const states = scenes.map((s, si) => {
    const card = document.createElement('article');
    card.className = 'scene reveal';
    const linkHtml = s.link
      ? `<a href="${s.link}" target="_blank" rel="noopener">View on Etherscan ↗</a>` : '';
    card.innerHTML = `<div class="screen"><div class="screen-bar"><i></i><i></i><i></i>`
      + `<span>scene ${si + 1} · ${s.title.toLowerCase()}</span></div>`
      + `<span class="livebadge">● LIVE SCENE</span><div class="stage"></div><div class="progress"></div></div>`
      + `<div class="scene-body"><h3>${s.title}</h3><p>${s.caption}</p>${linkHtml}</div>`;
    host.appendChild(card);
    const stage = card.querySelector('.stage');
    const bar = card.querySelector('.progress');
    const rowEls = s.rows.map((r) => {
      const d = document.createElement('div');
      d.className = `row${r.cls ? ` ${r.cls}` : ''}`;
      d.innerHTML = r.html;
      stage.appendChild(d);
      return d;
    });
    const st = { scene: s, rows: rowEls, bar, visible: false, start: 0, last: 0 };
    if (reduced) {
      rowEls.forEach((d) => d.classList.add('show'));
      bar.style.width = '100%';
    }
    return st;
  });

  document.querySelectorAll('#scenes .reveal').forEach((el) => {
    if (reduced) { el.classList.add('in'); return; }
    revealIO.observe(el);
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

/* ---------- proof grid from deployment files ---------- */
{
  const grid = document.getElementById('proof-grid');
  const cards = [];
  if (sepolia?.vault) {
    cards.push({
      k: 'Governed vault · Sepolia',
      v: short(sepolia.vault),
      url: `https://sepolia.etherscan.io/address/${sepolia.vault}`,
      go: 'View vault on Etherscan ↗',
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
      cards.push({ k: label, v: short(entry.txHash), url: tx(entry), go: 'View tx on Etherscan ↗' });
    }
  }
  const named = [
    ['On-chain approval requested · #', approvals.relayRequest11],
    ['On-chain approval executed · #', approvals.relayApprove11],
    ['On-chain approval cancelled · #', approvals.relayCancel12],
  ];
  for (const [label, entry] of named) {
    if (entry?.txHash && tx(entry)) {
      const id = entry.txId != null ? `${label}${entry.txId}` : label.replace(/ · #$/, '');
      cards.push({ k: id, v: short(entry.txHash), url: tx(entry), go: 'View tx on Etherscan ↗' });
    }
  }
  const ensNamed = [
    ['ENS registered · payguard.eth', ensTx['register:payguard']],
    ['ENS registered · north-studio.eth', ensTx['register:north-studio']],
    ['Seller records published (multicall)', ensTx.publishRecords],
    ['Agent endpoint updated · payguard.eth', ensTx.updateAgentEndpoint],
  ];
  for (const [label, entry] of ensNamed) {
    if (entry?.txHash && tx(entry)) {
      cards.push({ k: label, v: short(entry.txHash), url: tx(entry), go: 'View tx on Etherscan ↗' });
    }
  }
  if (ens?.ensPayment?.txHash && tx(ens.ensPayment)) {
    cards.push({
      k: `ENS-resolved vault payment → ${ens.ensPayment.name || 'seller'}`,
      v: short(ens.ensPayment.txHash),
      url: tx(ens.ensPayment),
      go: 'View tx on Etherscan ↗',
    });
  }
  cards.push({ k: 'ENS app · payguard.eth', v: 'payguard.eth', url: 'https://sepolia.app.ens.domains/payguard.eth', go: 'Open in ENS app ↗' });
  cards.push({ k: 'ENS app · north-studio.eth', v: 'north-studio.eth', url: 'https://sepolia.app.ens.domains/north-studio.eth', go: 'Open in ENS app ↗' });

  for (const c of cards) {
    const a = document.createElement('a');
    a.className = 'proof reveal';
    a.href = c.url;
    a.target = '_blank';
    a.rel = 'noopener';
    const k = document.createElement('p');
    k.className = 'mono';
    k.textContent = c.k;
    const h = document.createElement('p');
    h.className = 'hash';
    h.textContent = c.v;
    const g = document.createElement('p');
    g.className = 'go';
    g.textContent = c.go;
    a.append(k, h, g);
    grid.appendChild(a);
    if (reduced) a.classList.add('in'); else revealIO.observe(a);
  }
}
