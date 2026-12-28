// Hakee NHL-, Liiga- ja uutisdatan ja tallentaa sen tiedostoon data/data.json.
// Ajetaan GitHub Actionsissa muutaman kerran päivässä. Ei riippuvuuksia (Node 20+).
//
// Jos jokin osio epäonnistuu (esim. rajapinta on hetkellisesti alhaalla),
// edellisen ajon data säilytetään sille osiolle, jotta sivu ei tyhjene.

import { readFile, writeFile, mkdir } from 'node:fs/promises';

// ---- Asetukset -------------------------------------------------------------
const CONFIG = {
  // Oletussuosikit. Jokainen käyttäjä voi valita omansa sovelluksen ⚙️-asetuksista;
  // nämä näytetään vain, jos käyttäjä ei ole valinnut mitään.
  nhlFavorites: ['CAR', 'FLA'],        // Carolina Hurricanes, Florida Panthers
  liigaFavorite: 'Kärpät',
  newsFeeds: [
    { name: 'Yle Urheilu', url: 'https://yle.fi/rss/urheilu', filter: true },
    { name: 'Google Uutiset', url: 'https://news.google.com/rss/search?q=j%C3%A4%C3%A4kiekko+OR+NHL+OR+Liiga+when:3d&hl=fi&gl=FI&ceid=FI:fi', filter: false },
  ],
  newsKeywords: ['jääkiekko', 'kiekko', 'nhl', 'liiga', 'leijon', 'kärpät', 'hurricanes', 'panthers',
    'tappara', 'ilves', 'hifk', 'tps', 'lukko', 'pelicans', 'kalpa', 'jyp', 'hpk', 'saipa', 'ässät',
    'sport', 'jukurit', 'k-espoo', 'kiekko-espoo', 'jokerit', 'maalivah', 'pudotuspel', 'runkosarj'],
};

// U20 MM-kisat (väliaikainen). Haku lopetetaan stopFetchAfter-ajan jälkeen, jotta turhia
// rajapintakutsuja ei tehdä kisojen päätyttyä; hideAfter-ajan jälkeen data poistetaan kokonaan.
const WM20 = {
  tournamentId: 781,
  name: 'U20 MM 2027',
  stopFetchAfter: '2027-01-06T12:00:00+02:00', // finaali 5.1. (Pohjois-Amerikan aikaa), aamun päivitykset ehtivät mukaan
  hideAfter: '2027-01-09T00:00:00+02:00',      // välilehti näkyy 8.1. asti
};
const IIHF = process.env.IIHF_BASE || 'https://game-center-api.iihf.com/game-center';

const NHL_WEB = process.env.NHL_WEB_BASE || 'https://api-web.nhle.com';
const NHL_STATS = process.env.NHL_STATS_BASE || 'https://api.nhle.com/stats/rest';
const LIIGA = process.env.LIIGA_BASE || 'https://liiga.fi/api/v2';
const OUT = process.env.OUT_FILE || 'data/data.json';
if (process.env.NEWS_FEEDS_JSON) CONFIG.newsFeeds = JSON.parse(process.env.NEWS_FEEDS_JSON); // testikäyttöön

// ---- Apufunktiot -----------------------------------------------------------
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function getJSON(url, tries = 3) {
  let lastErr;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url, {
        headers: { 'User-Agent': 'kiekkokeskus/1.0 (henkilokohtainen harrastesivu)', Accept: 'application/json' },
        redirect: 'follow',
      });
      if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
      return await res.json();
    } catch (e) {
      lastErr = e;
      await sleep(800 * (i + 1));
    }
  }
  throw lastErr;
}

async function getText(url) {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 kiekkokeskus/1.0' }, redirect: 'follow' });
  if (!res.ok) throw new Error(`HTTP ${res.status} ${url}`);
  return res.text();
}

const d = (o) => (o && typeof o === 'object' ? o.default ?? '' : o ?? '');

/** Päivämäärä (YYYY-MM-DD) annetussa aikavyöhykkeessä, siirrettynä offsetDays päivällä. */
function dateIn(tz, offsetDays = 0) {
  const t = new Date(Date.now() + offsetDays * 86400000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(t);
}

/** Kausi: heinäkuusta eteenpäin uusi kausi. NHL: 20262027, Liiga: 2027. */
function seasons() {
  const now = new Date();
  const y = now.getUTCMonth() >= 6 ? now.getUTCFullYear() : now.getUTCFullYear() - 1;
  return { nhl: `${y}${y + 1}`, liiga: y + 1 };
}

// ---- NHL -------------------------------------------------------------------
function slimNhlGame(g) {
  const per = g.periodDescriptor?.periodType || g.gameOutcome?.lastPeriodType || 'REG';
  return {
    id: g.id,
    date: g.gameDate,
    start: g.startTimeUTC,
    state: g.gameState, // FUT, PRE, LIVE, CRIT, FINAL, OFF
    final: g.gameState === 'OFF' || g.gameState === 'FINAL' || g.gameState === 'OVER',
    live: g.gameState === 'LIVE' || g.gameState === 'CRIT',
    endType: g.gameOutcome?.lastPeriodType || (['OFF', 'FINAL', 'OVER'].includes(g.gameState) ? per : null), // REG, OT, SO
    period: g.periodDescriptor?.number ?? g.period ?? null,
    clock: g.clock?.timeRemaining ?? null,
    home: { abbrev: g.homeTeam?.abbrev, name: d(g.homeTeam?.name) || d(g.homeTeam?.commonName), score: g.homeTeam?.score ?? null, logo: g.homeTeam?.logo, sog: g.homeTeam?.sog ?? null },
    away: { abbrev: g.awayTeam?.abbrev, name: d(g.awayTeam?.name) || d(g.awayTeam?.commonName), score: g.awayTeam?.score ?? null, logo: g.awayTeam?.logo, sog: g.awayTeam?.sog ?? null },
    goals: (g.goals || []).map((x) => ({
      period: x.period ?? x.periodDescriptor?.number,
      ptype: x.periodDescriptor?.periodType || 'REG',
      time: x.timeInPeriod,
      team: x.teamAbbrev?.default ?? x.teamAbbrev,
      playerId: x.playerId,
      name: `${d(x.firstName)} ${d(x.lastName)}`.trim() || d(x.name),
      assists: (x.assists || []).map((a) => d(a.name)),
      score: `${x.homeScore ?? ''}–${x.awayScore ?? ''}`,
      strength: x.strength,
    })),
  };
}

async function fetchNhl(prev) {
  const season = seasons().nhl;
  const out = {};
  const errors = [];

  // 1) Tulokset: kolme viimeisintä päivää + huominen (USA:n itärannikon aikaa)
  try {
    const dates = [dateIn('America/New_York', 0), dateIn('America/New_York', -1), dateIn('America/New_York', -2)];
    const tomorrow = dateIn('America/New_York', 1);
    const byDate = {};
    for (const dt of [tomorrow, ...dates]) {
      try {
        const s = await getJSON(`${NHL_WEB}/v1/score/${dt}`);
        byDate[dt] = (s.games || []).map(slimNhlGame);
      } catch (e) {
        if (dt !== tomorrow) throw e; // huomisen puuttuminen ei estä muuta
        byDate[dt] = [];
      }
    }
    const finishedDates = dates.filter((dt) => byDate[dt].some((g) => g.final));
    const latest = finishedDates[0];
    // Kahden viimeisimmän pelipäivän päättyneet pelit + käynnissä olevat (sovellus ryhmittelee päivittäin)
    const twoDays = finishedDates.slice(0, 2);
    out.results = latest
      ? { date: latest, games: dates.flatMap((dt) => byDate[dt].filter((g) => (g.final && twoDays.includes(dt)) || g.live)) }
      : { date: null, games: [] };
    out.recentFinals = twoDays.flatMap((dt) => byDate[dt].filter((g) => g.final));
    // Tulevat: kesken olevat ja pelaamattomat pelit tältä päivältä ja huomiselta
    out.upcoming = [...dates, tomorrow]
      .flatMap((dt) => byDate[dt])
      .filter((g) => !g.final)
      .sort((a, b) => a.start.localeCompare(b.start));
  } catch (e) {
    errors.push('nhl.results: ' + e.message);
    Object.assign(out, { results: prev?.results, recentFinals: prev?.recentFinals || [], upcoming: prev?.upcoming });
  }

  // 2) Suomalaisten kausitilastot (kenttäpelaajat + maalivahdit)
  let finnIds = new Set();
  try {
    const exp = encodeURIComponent(`gameTypeId=2 and seasonId=${season} and nationalityCode="FIN"`);
    const sort = encodeURIComponent('[{"property":"points","direction":"DESC"},{"property":"goals","direction":"DESC"}]');
    const sk = await getJSON(`${NHL_STATS}/en/skater/summary?limit=-1&sort=${sort}&cayenneExp=${exp}`);
    const gsort = encodeURIComponent('[{"property":"wins","direction":"DESC"}]');
    const gk = await getJSON(`${NHL_STATS}/en/goalie/summary?limit=-1&sort=${gsort}&cayenneExp=${exp}`);
    out.finnsSeason = {
      skaters: (sk.data || []).map((p) => ({
        id: p.playerId, name: p.skaterFullName, team: lastTeam(p.teamAbbrevs), pos: p.positionCode,
        gp: p.gamesPlayed, g: p.goals, a: p.assists, p: p.points, pm: p.plusMinus, pim: p.penaltyMinutes,
        ppg: p.ppGoals, toi: p.timeOnIcePerGame,
      })),
      goalies: (gk.data || []).map((p) => ({
        id: p.playerId, name: p.goalieFullName, team: lastTeam(p.teamAbbrevs),
        gp: p.gamesPlayed, w: p.wins, l: p.losses, otl: p.otLosses, svp: p.savePct, gaa: p.goalsAgainstAverage, so: p.shutouts,
      })),
    };
    for (const p of [...out.finnsSeason.skaters, ...out.finnsSeason.goalies]) finnIds.add(p.id);
  } catch (e) {
    errors.push('nhl.finnsSeason: ' + e.message);
    out.finnsSeason = prev?.finnsSeason;
    for (const p of [...(prev?.finnsSeason?.skaters || []), ...(prev?.finnsSeason?.goalies || [])]) finnIds.add(p.id);
  }

  // 3) Suomalaiset viimeisimmissä peleissä (boxscoreista)
  try {
    const finals = out.recentFinals || [];
    const latestByPlayer = new Map();
    for (const g of finals) {
      const bs = await getJSON(`${NHL_WEB}/v1/gamecenter/${g.id}/boxscore`);
      const pbg = bs.playerByGameStats || {};
      for (const side of ['awayTeam', 'homeTeam']) {
        const team = side === 'awayTeam' ? g.away : g.home;
        const opp = side === 'awayTeam' ? g.home : g.away;
        const t = pbg[side] || {};
        const won = (team.score ?? 0) > (opp.score ?? 0);
        const base = { gameId: g.id, date: g.date, team: team.abbrev, opp: opp.abbrev, home: side === 'homeTeam', score: `${team.score}–${opp.score}`, won, endType: g.endType };
        for (const p of [...(t.forwards || []), ...(t.defense || [])]) {
          if (!finnIds.has(p.playerId)) continue;
          setLatest(latestByPlayer, p.playerId, { ...base, id: p.playerId, name: fullNameFromSeason(out.finnsSeason, p.playerId) || d(p.name), pos: p.position, g: p.goals ?? 0, a: p.assists ?? 0, p: p.points ?? 0, pm: p.plusMinus ?? 0, sog: p.sog ?? 0, toi: p.toi, goalie: false });
        }
        for (const p of t.goalies || []) {
          if (!finnIds.has(p.playerId) || !p.toi || p.toi === '00:00') continue;
          setLatest(latestByPlayer, p.playerId, { ...base, id: p.playerId, name: fullNameFromSeason(out.finnsSeason, p.playerId) || d(p.name), pos: 'G', saves: p.saves, sa: p.shotsAgainst, svp: p.savePctg, ga: p.goalsAgainst, decision: p.decision || null, toi: p.toi, goalie: true });
        }
      }
      await sleep(150);
    }
    out.finnsLastGames = [...latestByPlayer.values()].sort((a, b) =>
      (b.date || '').localeCompare(a.date || '') || (a.goalie - b.goalie) || (b.p ?? 0) - (a.p ?? 0) || (b.g ?? 0) - (a.g ?? 0));
  } catch (e) {
    errors.push('nhl.finnsLastGames: ' + e.message);
    out.finnsLastGames = prev?.finnsLastGames;
  }

  // 4) Sarjataulukko
  try {
    const st = await getJSON(`${NHL_WEB}/v1/standings/now`);
    out.standings = (st.standings || []).map((t) => ({
      abbrev: d(t.teamAbbrev), name: d(t.teamName), short: d(t.teamCommonName) || d(t.teamName), logo: t.teamLogo,
      conf: t.conferenceName, div: t.divisionName,
      gp: t.gamesPlayed, w: t.wins, l: t.losses, otl: t.otLosses, pts: t.points, gf: t.goalFor, ga: t.goalAgainst,
      leagueSeq: t.leagueSequence, confSeq: t.conferenceSequence, divSeq: t.divisionSequence,
      streak: t.streakCode ? `${t.streakCode}${t.streakCount}` : null,
      l10: t.l10Wins != null ? `${t.l10Wins}-${t.l10Losses}-${t.l10OtLosses}` : null,
    }));
  } catch (e) {
    errors.push('nhl.standings: ' + e.message);
    out.standings = prev?.standings;
  }

  // 5) Kaikkien pelaajien ja maalivahtien kausitilastot (sovellus lajittelee ja hakee itse)
  try {
    const exp = encodeURIComponent(`gameTypeId=2 and seasonId=${season}`);
    const srt = (prop) => encodeURIComponent(`[{"property":"${prop}","direction":"DESC"},{"property":"playerId","direction":"ASC"}]`);
    const [sk, gk] = await Promise.all([
      getJSON(`${NHL_STATS}/en/skater/summary?limit=-1&sort=${srt('points')}&cayenneExp=${exp}`),
      getJSON(`${NHL_STATS}/en/goalie/summary?limit=-1&sort=${srt('wins')}&cayenneExp=${exp}`),
    ]);
    out.skaters = (sk.data || []).filter((p) => p.gamesPlayed > 0).map((p) => ({
      id: p.playerId, name: p.skaterFullName, team: lastTeam(p.teamAbbrevs), pos: p.positionCode,
      gp: p.gamesPlayed, g: p.goals ?? 0, a: p.assists ?? 0, p: p.points ?? 0, pm: p.plusMinus ?? 0, pim: p.penaltyMinutes ?? 0,
      fin: finnIds.has(p.playerId) || undefined,
    }));
    const goalies = (gk.data || []).filter((p) => p.gamesPlayed > 0);
    // Liigan keskimääräinen torjuntaprosentti → GSAA (torjunnat yli keskitason) = torjunnat − laukaukset × keskitaso
    const totSa = goalies.reduce((a, p) => a + (p.shotsAgainst || 0), 0);
    const totSv = goalies.reduce((a, p) => a + (p.saves || 0), 0);
    const lgSv = totSa ? totSv / totSa : 0.9;
    out.goalies = goalies.map((p) => ({
      id: p.playerId, name: p.goalieFullName, team: lastTeam(p.teamAbbrevs),
      gp: p.gamesPlayed, gs: p.gamesStarted, w: p.wins ?? 0, l: p.losses ?? 0, otl: p.otLosses ?? 0,
      svp: p.savePct, gaa: p.goalsAgainstAverage, ga: p.goalsAgainst ?? 0, sa: p.shotsAgainst ?? 0, sv: p.saves ?? 0, so: p.shutouts ?? 0,
      gsaa: p.shotsAgainst != null && p.saves != null ? Math.round((p.saves - p.shotsAgainst * lgSv) * 10) / 10 : null,
      fin: finnIds.has(p.playerId) || undefined,
    }));
    out.leagueSvp = Math.round(lgSv * 10000) / 10000;
  } catch (e) {
    errors.push('nhl.skaters: ' + e.message);
    out.skaters = prev?.skaters;
    out.goalies = prev?.goalies;
    out.leagueSvp = prev?.leagueSvp;
  }

  // 6) Jokaisen joukkueen edellinen ja seuraava peli (käyttäjä voi valita minkä tahansa suosikiksi)
  try {
    out.teams = {};
    const abbrevs = (out.standings || prev?.standings || []).map((t) => t.abbrev).filter(Boolean);
    for (const ab of abbrevs.length ? abbrevs : CONFIG.nhlFavorites) {
      const s = await getJSON(`${NHL_WEB}/v1/club-schedule-season/${ab}/now`);
      const games = (s.games || []).filter((g) => g.gameType === 2 || g.gameType === 3 || g.gameType == null);
      const isDone = (g) => ['OFF', 'FINAL', 'OVER'].includes(g.gameState);
      const done = games.filter(isDone);
      const next = games.find((g) => !isDone(g) && g.gameState !== 'PPD');
      const last5 = done.slice(-5).map((g) => {
        const home = g.homeTeam?.abbrev === ab;
        const me = home ? g.homeTeam : g.awayTeam, op = home ? g.awayTeam : g.homeTeam;
        return { date: g.gameDate, opp: op?.abbrev, home, us: me?.score, them: op?.score, won: (me?.score ?? 0) > (op?.score ?? 0), endType: g.gameOutcome?.lastPeriodType || 'REG' };
      });
      out.teams[ab] = {
        last: last5[last5.length - 1] || null,
        form: last5,
        next: next ? { date: next.gameDate, start: next.startTimeUTC, home: next.homeTeam?.abbrev === ab, opp: next.homeTeam?.abbrev === ab ? next.awayTeam?.abbrev : next.homeTeam?.abbrev, live: next.gameState === 'LIVE' || next.gameState === 'CRIT' } : null,
      };
      await sleep(120);
    }
  } catch (e) {
    errors.push('nhl.teams: ' + e.message);
    out.teams = prev?.teams || prev?.favorites;
  }

  out.season = season;
  return { data: out, errors };
}

function lastTeam(abbrevs) {
  if (!abbrevs) return '';
  const parts = String(abbrevs).split(',').map((s) => s.trim()).filter(Boolean);
  return parts[parts.length - 1] || '';
}
function setLatest(map, id, row) {
  const cur = map.get(id);
  if (!cur || (row.date || '') > (cur.date || '')) map.set(id, row);
}
function fullNameFromSeason(fs, id) {
  if (!fs) return null;
  const p = [...(fs.skaters || []), ...(fs.goalies || [])].find((x) => x.id === id);
  return p?.name || null;
}

// ---- Liiga -----------------------------------------------------------------
const LIIGA_ENDTYPE = {
  ENDED_DURING_REGULAR_GAME_TIME: 'REG',
  ENDED_DURING_EXTENDED_GAME_TIME: 'OT',
  ENDED_DURING_WINNING_SHOT_COMPETITION: 'SO',
};

function slimLiigaGame(g) {
  const team = (t) => ({
    name: t?.teamName || t?.teamPlaceholder || '?',
    goals: t?.goals ?? null,
    logo: t?.logos?.darkBg || t?.logos?.lightBg || null,
    xg: t?.expectedGoals ?? null,        // maaliodottama
    pp: t?.powerplayInstances ?? null,   // ylivoimat
    ppg: t?.powerplayGoals ?? null,      // ylivoimamaalit
    events: (t?.goalEvents || [])
      .filter((e) => e)
      .map((e) => ({
        period: e.period, time: e.gameTime,
        name: e.scorerPlayer ? `${e.scorerPlayer.firstName} ${e.scorerPlayer.lastName}` : '',
        assists: (e.assistantPlayers || []).map((a) => `${a.firstName} ${a.lastName}`),
        score: `${e.homeTeamScore}–${e.awayTeamScore}`,
        types: e.goalTypes || [],
      })),
  });
  return {
    id: g.id,
    start: g.start,
    started: !!g.started,
    ended: !!g.ended,
    live: !!g.started && !g.ended,
    endType: LIIGA_ENDTYPE[g.finishedType] || (g.ended ? 'REG' : null),
    serie: g.serie,
    home: team(g.homeTeam),
    away: team(g.awayTeam),
    spectators: g.spectators ?? null,
    rink: g.iceRink?.name ?? null,
  };
}

async function fetchLiiga(prev) {
  const season = seasons().liiga;
  const out = { season };
  const errors = [];

  // 1) Ottelut (runkosarja + mahdolliset pudotuspelit)
  try {
    let games = [];
    for (const tournament of ['runkosarja', 'playoffs']) {
      try {
        const arr = await getJSON(`${LIIGA}/games?tournament=${tournament}&season=${season}`);
        if (Array.isArray(arr)) games = games.concat(arr);
      } catch (e) {
        if (tournament === 'runkosarja') throw e; // pudotuspelien puuttuminen on normaalia syksyllä
      }
    }
    const all = games.map(slimLiigaGame).filter((g) => g.start).sort((a, b) => a.start.localeCompare(b.start));
    const ended = all.filter((g) => g.ended);
    const notEnded = all.filter((g) => !g.ended);
    // Viimeisimmät tulokset: kolme viimeisintä pelipäivää
    const days = [...new Set(ended.map((g) => helsinkiDate(g.start)))].slice(-3);
    out.results = ended.filter((g) => days.includes(helsinkiDate(g.start))).reverse();
    out.upcoming = notEnded.slice(0, 14);
    // Jokaisen joukkueen viisi viimeisintä, edellinen ja seuraava peli
    out.teams = {};
    const names = [...new Set(all.flatMap((g) => [g.home.name, g.away.name]))].filter((n) => n && n !== '?');
    for (const name of names) {
      const tg = all.filter((g) => g.home.name === name || g.away.name === name);
      const done = tg.filter((g) => g.ended);
      out.teams[name] = {
        name,
        form: done.slice(-5).map((g) => {
          const home = g.home.name === name;
          const me = home ? g.home : g.away, op = home ? g.away : g.home;
          return { start: g.start, opp: op.name, home, us: me.goals, them: op.goals, won: me.goals > op.goals, endType: g.endType };
        }),
        lastGame: done[done.length - 1] || null,
        next: tg.find((g) => !g.ended) || null,
      };
    }
  } catch (e) {
    errors.push('liiga.games: ' + e.message);
    Object.assign(out, { results: prev?.results, upcoming: prev?.upcoming, teams: prev?.teams });
  }

  // 2) Sarjataulukko
  try {
    const st = await getJSON(`${LIIGA}/standings/?season=${season}`);
    const table = (st.season && st.season.length ? st.season : st.valmistavat_ottelut) || [];
    out.standings = table.map((t) => ({
      name: t.teamName, logo: t.teamLogos?.darkBg || t.teamLogos?.lightBg || null,
      rank: t.ranking, gp: t.games, w: t.wins, otw: t.overtimeWins, l: t.losses, otl: t.overtimeLosses, ties: t.ties,
      pts: t.points, gf: t.goals, ga: t.goalsAgainst, ppg: t.pointsPerGame,
    })).sort((a, b) => (a.rank ?? 99) - (b.rank ?? 99));
    out.playoffLines = st.playoffsLines || [];
  } catch (e) {
    errors.push('liiga.standings: ' + e.message);
    out.standings = prev?.standings;
    out.playoffLines = prev?.playoffLines || [];
  }

  // 3) Kaikkien pelaajien kausitilastot
  try {
    const arr = await getJSON(`${LIIGA}/players/stats/summed/${season}/${season}/runkosarja/true?dataType=basicStats`);
    out.players = (Array.isArray(arr) ? arr : [])
      .filter((p) => !p.removed && !p.goalkeeper && (p.games ?? p.playedGames ?? 0) > 0)
      .map((p) => ({
        id: p.playerId, name: `${p.firstName} ${p.lastName}`, team: p.teamName, role: p.role, nat: p.nationality,
        gp: p.playedGames ?? p.games, g: p.goals ?? 0, a: p.assists ?? 0, p: p.points ?? 0, pm: p.plusMinus ?? 0,
        pim: p.penaltyMinutes ?? 0, ppg: p.powerplayGoals ?? 0, u20: !!p.isU20, rookie: !!p.rookie, jersey: p.jersey,
      }))
      .sort((a, b) => b.p - a.p || b.g - a.g || a.gp - b.gp);
  } catch (e) {
    errors.push('liiga.players: ' + e.message);
    out.players = prev?.players;
  }

  return { data: out, errors };
}

function helsinkiDate(iso) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Helsinki', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(iso));
}

// ---- U20 MM-kisat (IIHF Game Center) ----------------------------------------
const titleCase = (s) => String(s || '').toLowerCase().replace(/(^|[\s-])\S/g, (m) => m.toUpperCase());

async function fetchWm20(prev) {
  const now = Date.now();
  if (now >= Date.parse(WM20.hideAfter)) return { data: null, errors: [] };        // kisat ohi → ei dataa, ei hakuja
  if (now >= Date.parse(WM20.stopFetchAfter)) return { data: prev || null, errors: [] }; // lopputilanne talteen, ei hakuja
  const T = `${IIHF}/tournaments/${WM20.tournamentId}`;
  const errors = [];
  const out = { name: WM20.name, hideAfter: WM20.hideAfter, stopFetchAfter: WM20.stopFetchAfter };

  // Sarjataulukko
  try {
    const st = await getJSON(`${T}/standings`);
    out.groups = (st.groups || []).map((g) => ({
      key: g.key, name: g.name,
      rows: (g.rows || []).map((r) => ({
        rank: r.rank, team: r.teamCode, gp: r.gamesPlayed, w: r.wins, otw: r.overtimeWins, otl: r.overtimeLosses, l: r.losses,
        gf: r.goalsFor, ga: r.goalsAgainst, pts: r.points,
      })),
    }));
  } catch (e) { errors.push('wm20.standings: ' + e.message); out.groups = prev?.groups; }

  // Kokoonpanot (sisältävät kisatilastot) → pelaajat ja maalivahdit
  const names = new Map();
  try {
    const teams = [...new Set((out.groups || []).flatMap((g) => g.rows.map((r) => r.team)))];
    const skaters = [], goalies = [];
    for (const team of teams) {
      try {
        const ro = await getJSON(`${T}/teams/${team}/roster`);
        const list = Array.isArray(ro) ? ro : ro.players || ro.roster || [];
        for (const p of list) {
          const name = `${p.givenName || ''} ${titleCase(p.familyName)}`.trim();
          names.set(String(p.id), name);
          const st = p.stats || {};
          if (!st.gamesPlayed) continue;
          const isGk = st.goalkeeping || ['G', 'GK', 'GOALIE', 'GOALKEEPER'].includes(String(p.position || '').toUpperCase());
          if (isGk && st.goalkeeping) {
            const gk = st.goalkeeping;
            // Peliaika tulee muodossa "60:00" → minuutteina; pelkkänä varamaalivahtina olleet jätetään pois
            const mp = typeof gk.minutesPlayed === 'string' ? (([m, sec]) => (+m || 0) + (+sec || 0) / 60)(gk.minutesPlayed.split(':')) : (gk.minutesPlayed ?? null);
            if (mp === 0) continue;
            goalies.push({ id: p.id, name, team, gp: st.gamesPlayed, sv: gk.saves ?? 0, ga: gk.goalsAgainst ?? 0, gaa: gk.goalsAgainstAverage ?? null,
              svp: gk.savePct ?? null, so: gk.shutouts ?? 0, min: mp == null ? null : Math.round(mp) });
          } else if (!isGk) {
            skaters.push({ id: p.id, name, team, pos: p.position, gp: st.gamesPlayed, g: st.goals ?? 0, a: st.assists ?? 0, p: st.points ?? 0,
              pm: st.plusMinus ?? 0, pim: st.penaltyMinutes ?? 0, sog: st.shots ?? 0 });
          }
        }
        await sleep(100);
      } catch (e) { errors.push(`wm20.roster.${team}: ${e.message}`); }
    }
    if (skaters.length || goalies.length) {
      out.skaters = skaters.sort((a, b) => b.p - a.p || b.g - a.g || a.gp - b.gp);
      out.goalies = goalies;
    } else { out.skaters = prev?.skaters; out.goalies = prev?.goalies; }
  } catch (e) { errors.push('wm20.rosters: ' + e.message); out.skaters = prev?.skaters; out.goalies = prev?.goalies; }

  // Otteluohjelma ja tulokset; maalintekijät haetaan vain uusista pelatuista peleistä
  try {
    const sc = await getJSON(`${T}/schedule`);
    const prevGames = new Map((prev?.games || []).map((g) => [g.number, g]));
    out.games = [];
    for (const g of sc.games || []) {
      const game = {
        number: g.number, start: g.dateTime ? new Date(g.dateTime).toISOString() : null, tbd: !!g.dateToBeDecided,
        stage: g.stage, group: g.group, venue: g.venue, home: g.homeTeamCode, away: g.guestTeamCode,
        hs: g.homeScore ?? null, as: g.guestScore ?? null, status: g.status, ot: !!g.overtime, so: !!g.shootout,
      };
      const old = prevGames.get(g.number);
      if (game.status === 'completed') {
        if (old?.status === 'completed' && Array.isArray(old.goals)) game.goals = old.goals; // valmis peli ei muutu
        else {
          try {
            const ev = await getJSON(`${T}/games/${g.number}/events`);
            const seen = new Set();
            game.goals = (ev.events || []).filter((e) => e.type === 'goal' && !seen.has(e.id) && seen.add(e.id)).map((e) => ({
              period: e.period, time: e.time, team: e.teamCode,
              name: names.get(String(e.playerId)) || '',
              assists: (e.assistIds || []).map((id) => names.get(String(id)) || '').filter(Boolean),
              score: `${e.homeScore}–${e.guestScore}`, pp: e.situation === 'PP1' || e.situation === 'PP2' || e.situation === 'PP',
            }));
            await sleep(100);
          } catch (e) { errors.push(`wm20.events.${g.number}: ${e.message}`); game.goals = old?.goals; }
        }
      }
      out.games.push(game);
    }
  } catch (e) { errors.push('wm20.schedule: ' + e.message); out.games = prev?.games; }

  return { data: out, errors };
}

// ---- Uutiset (RSS) ---------------------------------------------------------
function decodeEntities(s) {
  return s
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, '$1')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}
const stripTags = (s) => s.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
function tag(xml, name) {
  const m = xml.match(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'i'));
  return m ? decodeEntities(m[1]).trim() : '';
}
function tags(xml, name) {
  return [...xml.matchAll(new RegExp(`<${name}(?:\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'gi'))].map((m) => decodeEntities(m[1]).trim());
}

async function fetchNews(prev) {
  const errors = [];
  let items = [];
  for (const feed of CONFIG.newsFeeds) {
    try {
      const xml = await getText(feed.url);
      const raw = xml.split(/<item[\s>]/i).slice(1).map((chunk) => chunk.split(/<\/item>/i)[0]);
      for (const it of raw) {
        let title = stripTags(tag(it, 'title'));
        let source = feed.name;
        // Google Uutiset: otsikko muotoa "Otsikko - Lähde"
        const src = tag(it, 'source');
        if (src) { source = stripTags(src); title = title.replace(new RegExp(`\\s+-\\s+${escapeRe(source)}$`), ''); }
        const desc = stripTags(tag(it, 'description'));
        const cats = tags(it, 'category').map((c) => c.toLowerCase());
        const link = stripTags(tag(it, 'link')) || (it.match(/<link[^>]*href="([^"]+)"/i)?.[1] ?? '');
        const pub = tag(it, 'pubDate');
        const hay = `${title} ${feed.name.startsWith('Google') ? '' : desc} ${cats.join(' ')}`.toLowerCase();
        if (feed.filter && !CONFIG.newsKeywords.some((k) => hay.includes(k))) continue;
        if (!title || !link) continue;
        items.push({
          title, link, source,
          summary: feed.name.startsWith('Google') ? '' : desc.slice(0, 220),
          published: pub ? new Date(pub).toISOString() : null,
          tags: tagNews(hay),
        });
      }
    } catch (e) {
      errors.push(`news.${feed.name}: ${e.message}`);
    }
  }
  // Poista tuplat otsikon perusteella, uusimmat ensin
  const seen = new Set();
  items = items
    .sort((a, b) => (b.published || '').localeCompare(a.published || ''))
    .filter((i) => { const k = i.title.toLowerCase().slice(0, 60); if (seen.has(k)) return false; seen.add(k); return true; })
    .slice(0, 40);
  if (!items.length && prev?.items?.length) return { data: prev, errors };
  return { data: { items }, errors };
}
function escapeRe(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
function tagNews(h) {
  const t = [];
  if (/\bnhl\b|hurricanes|panthers|stanley/.test(h)) t.push('NHL');
  if (/liiga|kärpät|tappara|ilves|hifk|lukko|pelicans|kalpa|jyp|hpk|saipa|ässät|jukurit|kiekko-espoo|jokerit/.test(h)) t.push('Liiga');
  if (/leijon/.test(h)) t.push('Leijonat');
  return t;
}

// ---- Pääohjelma ------------------------------------------------------------
async function main() {
  let prev = {};
  try { prev = JSON.parse(await readFile(OUT, 'utf8')); } catch { /* ensimmäinen ajo */ }

  const [nhl, liiga, news, wm20] = await Promise.all([fetchNhl(prev.nhl), fetchLiiga(prev.liiga), fetchNews(prev.news), fetchWm20(prev.wm20)]);
  const errors = [...nhl.errors, ...liiga.errors, ...news.errors, ...wm20.errors];
  const data = {
    updated: new Date().toISOString(),
    favorites: { nhl: CONFIG.nhlFavorites, liiga: CONFIG.liigaFavorite },
    nhl: nhl.data,
    liiga: liiga.data,
    news: news.data,
    ...(wm20.data ? { wm20: wm20.data } : {}),
    errors,
  };
  await mkdir(OUT.split('/').slice(0, -1).join('/') || '.', { recursive: true });
  await writeFile(OUT, JSON.stringify(data));
  console.log(`Valmis: ${OUT} (${(JSON.stringify(data).length / 1024).toFixed(0)} kt)`);
  if (errors.length) console.warn('Varoitukset:\n - ' + errors.join('\n - '));
  // Epäonnistu vain jos kaikki pääosiot kaatuivat
  if (!data.nhl?.standings && !data.liiga?.standings) process.exit(1);
}

main().catch((e) => { console.error(e); process.exit(1); });
