// Lit la consommation Netlify (jeton dans le secret NETLIFY_TOKEN) et écrit usage.json,
// lu par le widget d'écran d'accueil. Aucun jeton n'est écrit dans le fichier.
import { writeFileSync, readFileSync, existsSync } from 'node:fs';

const API = 'https://api.netlify.com/api/v1';
const token = process.env.NETLIFY_TOKEN;
if (!token) throw new Error('Secret NETLIFY_TOKEN absent');

const get = async (path) => {
  const r = await fetch(API + path, { headers: { Authorization: `Bearer ${token}` } });
  if (!r.ok) throw new Error(`${path.replace(/accounts\/[^/]+/, 'accounts/…')} → HTTP ${r.status}`);
  return r.json();
};

const [acc] = await get('/accounts');
if (!acc) throw new Error('Aucun compte');
const plan = +acc.plan_credits || 300;
const start = acc.current_usage_period_start || acc.current_billing_period_start || null;
const end = acc.next_usage_period_start || acc.next_billing_period_start || null;
const opMode = acc.in_operational_mode === true;
const opSince = acc.grace_topup_granted_at || null;

// Visites : bande passante de la période, 20 crédits par Go.
let bwBytes = null;
try {
  const bw = await get(`/accounts/${acc.slug}/bandwidth`);
  if (bw && bw.used != null && isFinite(+bw.used)) bwBytes = +bw.used;
} catch {}
const visitCredits = bwBytes == null ? 0 : (bwBytes / 1e9) * 20;

// Déploiements en production réussis de la période, 15 crédits chacun.
let deploys = 0;
const since = start ? new Date(start) : null;
for (const site of await get('/sites?filter=all&per_page=100')) {
  for (let page = 1; page <= 5; page++) {
    const ds = await get(`/sites/${site.id}/deploys?per_page=100&page=${page}`);
    let older = false;
    for (const d of ds) {
      if (since && new Date(d.created_at) < since) { older = true; continue; }
      if (d.context === 'production' && d.state === 'ready') deploys++;
    }
    if (older || ds.length < 100) break;
  }
}

const round = (n) => Math.round(n * 100) / 100;
const out = {
  plan,
  used: opMode ? plan : round(Math.min(deploys * 15 + visitCredits, plan)),
  opMode,
  opSince,
  reserveTotal: 30,
  reserveLeft: opMode ? round(Math.max(30 - visitCredits, 0)) : null,
  visitsMB: bwBytes == null ? null : round(bwBytes / 1e6),
  visitCredits: round(visitCredits),
  deploys,
  start,
  end,
};
const next = JSON.stringify(out, null, 2) + '\n';
const prev = existsSync('usage.json') ? readFileSync('usage.json', 'utf8') : '';
if (next !== prev) writeFileSync('usage.json', next);
console.log(next);
