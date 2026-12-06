// Kiekkokeskus – Cloudflare Worker
//
// Tekee kaksi asiaa:
// 1) GET /live  – palauttaa käynnissä olevien / tämän päivän otteluiden tilanteen (NHL + Liiga)
//    tiiviinä JSONina. Vastaus pidetään välimuistissa 20 s, joten NHL:n ja Liigan palvelimia
//    kuormitetaan yhtä vähän riippumatta siitä, montako käyttäjää sivulla on.
// 2) Ajastus – käynnistää GitHubin päivitystyön täsmälleen Suomen aikaa UPDATE_TIMES-listan aikoina
//    (kesä- ja talviaika huomioidaan automaattisesti). Pidä samoina kuin asetukset.js:n paivitysajat.
// Lisäksi: GET /status (Workerin kello ja päivitysajat), GET /check (asetusten ja tokenin tarkistus).
//
// Tarvittavat asetukset Cloudflaren hallintapaneelissa:
//   - Secret  GITHUB_TOKEN   = GitHubin fine-grained token (vain tämä repo, Actions: Read and write)
//   - Variable GITHUB_REPO   = esim. villehui/kiekko
//   - Cron Trigger: */5 * * * *

const UPDATE_TIMES = ['06:35', '07:45', '08:30', '09:20', '16:10', '21:55']; // Suomen aikaa (7.45 ja 8.30: myöhäiset NHL-pelit)
const WORKFLOW_FILE = 'paivita.yml';
const CACHE_SECONDS = 20;
const UA = 'kiekkokeskus-live/1.0 (harrasteprojekti)';
const MEMO = new Map(); // muistivälimuisti: avain -> { t, body }

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (request.method === 'OPTIONS') return new Response(null, { headers: cors() });

    if (url.pathname === '/live') return handleLive(request, url, ctx);

    if (url.pathname === '/' || url.pathname === '/status') {
      return json({ ok: true, updateTimes: UPDATE_TIMES, timezone: 'Europe/Helsinki', now: helsinkiHHMM() });
    }
    return json({ error: 'not found' }, 404);
  },

  async scheduled(event, env, ctx) {
    const now = helsinkiHHMM(new Date(event.scheduledTime));
    if (!UPDATE_TIMES.includes(now)) return;
    ctx.waitUntil(triggerWorkflow(env, now));
  },
};

// ---------------------------------------------------------------------------
// Live-data

async function handleLive(request, url, ctx) {
  // Liigan ottelutunnisteet tulevat sovellukselta (?liiga=123,456). Sallitaan vain numerot, max 10 kpl.
  const liigaIds = (url.searchParams.get('liiga') || '')
    .split(',').map((s) => s.trim()).filter((s) => /^\d{5,9}$/.test(s)).slice(0, 10).sort();
  const season = /^\d{4}$/.test(url.searchParams.get('season') || '') ? url.searchParams.get('season') : liigaSeason();

  // Välimuistiavain ei riipu käyttäjästä, vain kysytyistä peleistä.
  // Kaksi tasoa: muisti (toimii aina) + Cloudflaren Cache API (toimii omalla verkkotunnuksella; workers.dev-osoitteessa ohitetaan).
  const key = `l=${liigaIds.join(',')}&s=${season}`;
  const mem = MEMO.get(key);
  if (mem && Date.now() - mem.t < CACHE_SECONDS * 1000) return withCors(new Response(mem.body, { headers: { 'content-type': 'application/json; charset=utf-8' } }));
  const cacheKey = new Request(`https://cache.kiekko/live?${key}`);
  const cache = caches.default;
  const hit = await cache.match(cacheKey).catch(() => null);
  if (hit) return withCors(hit);

  const [nhl, liiga] = await Promise.all([
    fetchNhlLive().catch((e) => ({ error: String(e.message || e) })),
    Promise.all(liigaIds.map((id) => fetchLiigaGame(season, id).catch(() => null))),
  ]);

  const body = {
    fetched: new Date().toISOString(),
    nhl: Array.isArray(nhl) ? nhl : [],
    liiga: liiga.filter(Boolean),
    errors: nhl && nhl.error ? ['nhl: ' + nhl.error] : [],
  };
  const text = JSON.stringify(body);
  MEMO.set(key, { t: Date.now(), body: text });
  if (MEMO.size > 50) MEMO.delete(MEMO.keys().next().value);
  const res = new Response(text, {
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': `public, max-age=${CACHE_SECONDS}` },
  });
  ctx.waitUntil(cache.put(cacheKey, res.clone()).catch(() => {}));
  return withCors(res);
}

async function fetchNhlLive() {
  // NHL:n "päivä" on USA:n itärannikon aikaa. Haetaan tämä päivä; aamuyöllä (ET) myös eilinen.
  const now = new Date();
  const dates = [etDate(now)];
  const etHour = Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: '2-digit', hour12: false }).format(now));
  if (etHour < 6) dates.unshift(etDate(new Date(now.getTime() - 86400000)));

  const out = [];
  for (const d of dates) {
    const r = await fetch(`https://api-web.nhle.com/v1/score/${d}`, { headers: { 'User-Agent': UA }, cf: { cacheTtl: 15 } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const s = await r.json();
    for (const g of s.games || []) out.push(slimNhl(g));
  }
  return out;
}

const dflt = (o) => (o && typeof o === 'object' ? o.default ?? '' : o ?? '');

function slimNhl(g) {
  const final = g.gameState === 'OFF' || g.gameState === 'FINAL';
  return {
    id: g.id,
    date: g.gameDate,
    start: g.startTimeUTC,
    state: g.gameState,
    final,
    live: g.gameState === 'LIVE' || g.gameState === 'CRIT',
    endType: g.gameOutcome?.lastPeriodType || null,
    period: g.periodDescriptor?.number ?? g.period ?? null,
    ptype: g.periodDescriptor?.periodType || 'REG',
    clock: g.clock?.timeRemaining ?? null,
    intermission: !!g.clock?.inIntermission,
    home: { abbrev: g.homeTeam?.abbrev, name: dflt(g.homeTeam?.name), score: g.homeTeam?.score ?? null, sog: g.homeTeam?.sog ?? null },
    away: { abbrev: g.awayTeam?.abbrev, name: dflt(g.awayTeam?.name), score: g.awayTeam?.score ?? null, sog: g.awayTeam?.sog ?? null },
    goals: (g.goals || []).map((x) => ({
      period: x.period ?? x.periodDescriptor?.number,
      ptype: x.periodDescriptor?.periodType || 'REG',
      time: x.timeInPeriod,
      team: dflt(x.teamAbbrev),
      playerId: x.playerId,
      name: `${dflt(x.firstName)} ${dflt(x.lastName)}`.trim() || dflt(x.name),
      assists: (x.assists || []).map((a) => dflt(a.name)),
      score: `${x.homeScore ?? ''}–${x.awayScore ?? ''}`,
    })),
  };
}

const LIIGA_ENDTYPE = {
  ENDED_DURING_REGULAR_GAME_TIME: 'REG',
  ENDED_DURING_EXTENDED_GAME_TIME: 'OT',
  ENDED_DURING_WINNING_SHOT_COMPETITION: 'SO',
};

async function fetchLiigaGame(season, id) {
  const r = await fetch(`https://liiga.fi/api/v2/games/${season}/${id}`, { headers: { 'User-Agent': UA }, cf: { cacheTtl: 15 } });
  if (!r.ok) return null;
  const data = await r.json();
  const g = data.game || data;
  const team = (t) => ({
    name: t?.teamName || '?',
    goals: t?.goals ?? null,
    logo: t?.logos?.darkBg || t?.logos?.lightBg || null,
    xg: t?.expectedGoals ?? null,
    pp: t?.powerplayInstances ?? null,
    ppg: t?.powerplayGoals ?? null,
    events: (t?.goalEvents || []).map((e) => ({
      period: e.period, time: e.gameTime,
      name: e.scorerPlayer ? `${e.scorerPlayer.firstName} ${e.scorerPlayer.lastName}` : '',
      assists: (e.assistantPlayers || []).map((a) => `${a.firstName} ${a.lastName}`),
      score: `${e.homeTeamScore}–${e.awayTeamScore}`,
    })),
  });
  return {
    id: g.id,
    start: g.start,
    started: !!g.started,
    ended: !!g.ended,
    live: !!g.started && !g.ended,
    endType: LIIGA_ENDTYPE[g.finishedType] || (g.ended ? 'REG' : null),
    gameTime: g.gameTime ?? null,
    period: g.currentPeriod ?? null,
    home: team(g.homeTeam),
    away: team(g.awayTeam),
  };
}

// ---------------------------------------------------------------------------
// GitHub-päivityksen käynnistys

async function triggerWorkflow(env, when) {
  if (!env.GITHUB_TOKEN || !env.GITHUB_REPO) {
    console.log('GITHUB_TOKEN tai GITHUB_REPO puuttuu – päivitystä ei käynnistetty');
    return;
  }
  const r = await fetch(`https://api.github.com/repos/${env.GITHUB_REPO}/actions/workflows/${WORKFLOW_FILE}/dispatches`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: 'application/vnd.github+json',
      'X-GitHub-Api-Version': '2022-11-28',
      'User-Agent': UA,
      'content-type': 'application/json',
    },
    body: JSON.stringify({ ref: 'main' }),
  });
  console.log(`Päivitys klo ${when}: GitHub vastasi ${r.status}`, r.status === 204 ? 'OK' : await r.text());
}

// ---------------------------------------------------------------------------
// Apufunktiot

function helsinkiHHMM(d = new Date()) {
  return new Intl.DateTimeFormat('fi-FI', { timeZone: 'Europe/Helsinki', hour: '2-digit', minute: '2-digit', hour12: false })
    .format(d).replace('.', ':');
}
function etDate(d) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function liigaSeason() {
  const n = new Date();
  return String(n.getUTCMonth() >= 6 ? n.getUTCFullYear() + 1 : n.getUTCFullYear());
}
function cors() {
  return { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Methods': 'GET, OPTIONS', 'Access-Control-Max-Age': '86400' };
}
function withCors(res) {
  const r = new Response(res.body, res);
  for (const [k, v] of Object.entries(cors())) r.headers.set(k, v);
  return r;
}
function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'content-type': 'application/json; charset=utf-8', ...cors() } });
}
