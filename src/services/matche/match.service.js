
// services/matche/match.service.js 
const matchRepository = require('../../repositories/match/match.repository');
const footballApiService = require('../footballApi/footballApi.service');
const {
  generatePredeterminedScript,
  generateMatchOdds,
  normalizeBaseOdds
} = require('../../utils/matchGenerator.util');
const { toMarketArray } = require('../../utils/marketArray.util');
const { getCurrentMatchMarkets } = require('../../utils/matchPricing.util');
const {
  generateFixturesTeams,
  generateFixtureScheduleOnDay,
  pickRandomLeague
} = require('../../utils/fixtureGenerator.util');

let socketServer = null;

const setSocketServer = (io) => {
  socketServer = io;
};

const emitMatchEvent = (event, payload) => {
  if (socketServer) {
    socketServer.emit(event, payload);
  }
};

const getNowInApiTimezone = () => {
  const tz = process.env.FOOTBALL_API_TIME_ZONE || 'Africa/Nairobi';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(new Date());
  const v = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return new Date(`${v.year}-${v.month}-${v.day}T${v.hour}:${v.minute}:${v.second}`);
};

const isStaleFootballApiUpcoming = (match, nowInTz) => {
  if (match.source !== 'FOOTBALL_API') return false;
  if (!match.date || !match.time) return false;
  const kickoff = new Date(`${match.date}T${match.time}:00`);
  if (Number.isNaN(kickoff.getTime())) return false;
  // Exclude API upcoming matches whose scheduled kickoff passed more than 15 minutes ago
  return (nowInTz.getTime() - kickoff.getTime()) > 15 * 60 * 1000;
};

// ============ NEW: AUTO-GENERATE RANDOM MATCHES ============
// `day` follows JS convention: 0 = Sunday, 1 = Monday ... 6 = Saturday.
// When `day` is null the schedule falls back to a random day.
const generateRandomMatches = async ({ count = 5, league = null, daysFrom = 1, daysTo = 7, day = null, startNow = false } = {}) => {
  const num = Math.max(1, Math.min(50, parseInt(count) || 5));
  const leagueName = (league && String(league).trim()) || pickRandomLeague();
  const from = Math.max(0, parseInt(daysFrom) || 1);
  const to = Math.max(from, parseInt(daysTo) || 7);
  const startImmediately = startNow === true || startNow === 'true' || startNow === 1 || startNow === '1';

  const teams = generateFixturesTeams(num);
  const createdMatches = [];

  for (let i = 0; i < num; i++) {
    const pair = teams[i];
    if (!pair) continue;

    const { home_team, away_team } = pair;
    const autoScript = generatePredeterminedScript(home_team, away_team);
    const referenceOdds = { '1X2': { '1': 2.4, X: 3.2, '2': 2.8 } };
    const matchCode = `AUTO-${Date.now()}-${i + 1}`;
    const fullMarkets = generateMatchOdds(referenceOdds['1X2'], referenceOdds, { oddsSeed: matchCode });

    let schedule;
    let initialStatus = 'UPCOMING';
    let initialScore = {
      home: autoScript.final_ft.homeScore,
      away: autoScript.final_ft.awayScore
    };

    if (startImmediately) {
      // Anza LIVE papo hapo. Match engine itaendelea na timeline/settlement.
      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      schedule = {
        date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
        time: `${pad(now.getHours())}:${pad(now.getMinutes())}`
      };
      initialStatus = 'LIVE';
      initialScore = { home: 0, away: 0 };
    } else {
      schedule = generateFixtureScheduleOnDay(day, from, to);
    }

    const matchData = {
      match_code: matchCode,
      home_team,
      away_team,
      league: leagueName,
      date: schedule.date,
      time: schedule.time,
      status: initialStatus,
      odds: fullMarkets,
      markets: toMarketArray(fullMarkets, home_team, away_team),
      predetermined_script: autoScript,
      current_score: initialScore
    };

    const match = await matchRepository.createMatch(matchData);
    createdMatches.push(match);
  }

  if (createdMatches.length > 0) {
    emitMatchEvent('matches_updated', { source: 'ADMIN' });
  }

  return {
    created: createdMatches,
    total: createdMatches.length,
    league: leagueName,
    day: day === null || day === undefined ? null : parseInt(day, 10)
  };
};

const createMatch = async (inputData) => {
  const { match_id, home_team, away_team, date, time, league, odds } = inputData;
  const base1X2 = normalizeBaseOdds(odds?.['1X2'] || {});

  if (!home_team || !away_team || !date || !time
    || Object.values(base1X2).some((value) => !value || value <= 1)) {
    throw new Error('Tafadhali weka Home Team, Away Team, Date, Time na Odds za 1X2.');
  }

  // 1. Zaa kiotomatiki Predetermined Script (FT, HT, Stats & Full Timeline)
  const autoScript = generatePredeterminedScript(home_team, away_team);
  const matchCode = match_id || `MCH-${Date.now()}`;
  const status = inputData.status || 'UPCOMING';

  const referenceOdds = {
    ...odds,
    '1X2': base1X2
  };
  const fullMarkets = generateMatchOdds(referenceOdds['1X2'], referenceOdds, { oddsSeed: matchCode });

  // 3. Andaa Data tayari kuingia kwenye Database
  const finalMatchData = {
    match_code: matchCode,
    home_team: String(home_team).trim(),
    away_team: String(away_team).trim(),
    league: (league && String(league).trim()) || 'General League',
    date,
    time,
    status,
    odds: fullMarkets,
    markets: toMarketArray(fullMarkets, home_team, away_team),
    predetermined_script: autoScript,
    current_score: status === 'FINISHED'
      ? { home: autoScript.final_ft.homeScore, away: autoScript.final_ft.awayScore }
      : { home: 0, away: 0 }
  };

  const created = await matchRepository.createMatch(finalMatchData);
  const normalized = normalizeMatchForList(created);
  emitMatchEvent('match_created', normalized);
  return normalized;
};


// ============ NEW: BULK CREATE MATCHES ============
const createMultipleMatches = async (matchesData) => {
  if (!matchesData || !Array.isArray(matchesData) || matchesData.length === 0) {
    throw new Error('Tafadhali toa angalau mechi moja.');
  }

  const createdMatches = [];
  const errors = [];

  for (let i = 0; i < matchesData.length; i++) {
    const data = matchesData[i];
    try {
      if (!data.home_team || !data.away_team || !data.date || !data.time) {
        errors.push(`Match #${i + 1}: Home Team, Away Team, Date na Time zinahitajika.`);
        continue;
      }

      const autoScript = generatePredeterminedScript(data.home_team, data.away_team);
      const sourceOdds = data.odds || {};
      const base1X2 = normalizeBaseOdds(sourceOdds['1X2'] || {});
      if (Object.values(base1X2).some((value) => !value || value <= 1)) {
        errors.push(`Match #${i + 1}: Odds zote za 1X2 zinahitajika.`);
        continue;
      }
      const referenceOdds = {
        ...sourceOdds,
        '1X2': base1X2
      };
      const matchCode = data.match_id || `MCH-${Date.now()}-${i}`;
      const status = data.status || 'UPCOMING';
      const fullMarkets = generateMatchOdds(referenceOdds['1X2'], referenceOdds, { oddsSeed: matchCode });

      const matchData = {
        match_code: matchCode,
        home_team: String(data.home_team).trim(),
        away_team: String(data.away_team).trim(),
        league: (data.league && String(data.league).trim()) || 'General League',
        date: data.date,
        time: data.time,
        status,
        odds: fullMarkets,
        markets: toMarketArray(fullMarkets, data.home_team, data.away_team),
        predetermined_script: autoScript,
        current_score: status === 'FINISHED'
          ? { home: autoScript.final_ft.homeScore, away: autoScript.final_ft.awayScore }
          : { home: 0, away: 0 }
      };

      const match = await matchRepository.createMatch(matchData);
      createdMatches.push(normalizeMatchForList(match));
    } catch (error) {
      errors.push(`Match #${i + 1}: ${error.message}`);
    }
  }

  if (createdMatches.length === 0 && errors.length > 0) {
    throw new Error(`Hakuna mechi iliyoundwa. Makosa: ${errors.join('; ')}`);
  }

  if (createdMatches.length > 0) {
    emitMatchEvent('matches_updated', { source: 'ADMIN' });
  }

  return {
    created: createdMatches,
    errors: errors,
    total: matchesData.length,
    successCount: createdMatches.length,
    errorCount: errors.length
  };
};

// ============ NEW: UPLOAD MATCHES FROM FILE ============
const uploadMatchesFromFile = async (fileData) => {
  // fileData inaweza kuwa CSV au Excel parsed data
  // Hii itatekeleza kwa kutumia library kama csv-parser au xlsx
  
  if (!fileData || !Array.isArray(fileData) || fileData.length === 0) {
    throw new Error('File haina data yoyote.');
  }

  const matches = fileData.map((row, index) => {
    // Map CSV/Excel columns to match data
    return {
      home_team: row.home_team || row.HomeTeam || row['Home Team'] || row.home,
      away_team: row.away_team || row.AwayTeam || row['Away Team'] || row.away,
      date: row.date || row.Date || row.match_date,
      time: row.time || row.Time || row.match_time,
      league: row.league || row.League || row.league_name || 'General League',
      odds: {
        '1X2': {
          home: parseFloat(row.odds_home || row.oddsHome || row['Odds Home'] || 2.0),
          draw: parseFloat(row.odds_draw || row.oddsDraw || row['Odds Draw'] || 3.0),
          away: parseFloat(row.odds_away || row.oddsAway || row['Odds Away'] || 2.5)
        }
      },
      status: row.status || row.Status || 'UPCOMING'
    };
  });

  return await createMultipleMatches(matches);
};

// Normalization ya list: TUMIA memory tu, BILA DB writes kwa kila match.
// (normalizeStoredMatch hufanya match.update() kwa kila match, jambo ambalo
// hufanya list ya matche 300+ kuchukua muda mrefu na kusababisha timeout.)
const normalizeMatchForList = (match) => {
  const data = match.get ? match.get({ plain: true }) : match;
  try {
    return { ...data, markets: getCurrentMatchMarkets(data) };
  } catch (error) {
    console.error(`[MATCH LIST] normalize failed for ${data.id}:`, error.message);
    return data;
  }
};

const getUpcomingMatches = async () => {
  const matches = await matchRepository.findUpcomingMatches();
  const nowInTz = getNowInApiTimezone();
  return matches
    .map(normalizeMatchForList)
    .filter((match) => !isStaleFootballApiUpcoming(match, nowInTz));
};
const getLiveMatches = async () => {
  const matches = await matchRepository.findLiveMatches();
  return matches.map(normalizeMatchForList);
};
const getAdminMatches = async (filters = {}) => {
  const { rows, count } = await matchRepository.findAllMatchesAdmin(filters);
  return {
    matches: rows.map(normalizeMatchForList),
    total: count
  };
};
const getFootballApiLiveMatches = async () => {
  return await footballApiService.getLiveFixturesForClient();
};
const getFootballApiMarkets = async (externalId, status) => {
  return await footballApiService.getFixtureMarkets(externalId, status);
};
const getMatchDetails = async (matchId) => {
  const match = await matchRepository.findMatchById(matchId);
  if (!match) {
    throw new Error('Mechi haijapatikana.');
  }
  return normalizeStoredMatch(match);
};

const updateMatch = async (matchId, inputData) => {
  const match = await matchRepository.findMatchById(matchId);
  if (!match) {
    throw new Error('Mechi haijapatikana.');
  }

  const updateFields = {};
  if (inputData.home_team !== undefined) updateFields.home_team = String(inputData.home_team).trim();
  if (inputData.away_team !== undefined) updateFields.away_team = String(inputData.away_team).trim();
  if (inputData.league !== undefined) updateFields.league = (inputData.league && String(inputData.league).trim()) || 'General League';
  if (inputData.date !== undefined) updateFields.date = inputData.date;
  if (inputData.time !== undefined) updateFields.time = inputData.time;
  if (inputData.status !== undefined) {
    const allowedStatuses = ['UPCOMING', 'LIVE', 'FINISHED', 'CANCELLED'];
    if (!allowedStatuses.includes(inputData.status)) {
      throw new Error('Status ya mechi si sahihi.');
    }
    updateFields.status = inputData.status;
  }

  const homeTeam = updateFields.home_team || match.home_team;
  const awayTeam = updateFields.away_team || match.away_team;

  if (inputData.odds?.['1X2']) {
    const base1X2 = normalizeBaseOdds(inputData.odds['1X2']);
    if (Object.values(base1X2).some((value) => !value || value <= 1)) {
      throw new Error('Odds zote za 1X2 zinahitajika (> 1.00).');
    }
    const referenceOdds = {
      ...inputData.odds,
      '1X2': base1X2
    };
    const odds = generateMatchOdds(referenceOdds['1X2'], referenceOdds, { oddsSeed: match.match_code });
    updateFields.odds = odds;
    updateFields.markets = toMarketArray(odds, homeTeam, awayTeam);
  } else if (updateFields.home_team || updateFields.away_team) {
    updateFields.markets = toMarketArray(match.odds, homeTeam, awayTeam);
  }

  await match.update(updateFields);
  const normalized = normalizeMatchForList(match);
  emitMatchEvent('matches_updated', { source: match.source || 'ADMIN', match_id: match.id });
  return normalized;
};

const deleteMatch = async (matchId) => {
  const deleted = await matchRepository.deleteMatch(matchId);
  if (!deleted) {
    throw new Error('Mechi haijapatikana.');
  }
  emitMatchEvent('match_deleted', { match_id: matchId });
  return { id: matchId };
};

const updateMatchOdds = async (matchId, newOdds) => {
  const match = await matchRepository.findMatchById(matchId);
  if (!match) {
    throw new Error('Mechi haijapatikana.');
  }
  const base1X2 = normalizeBaseOdds(newOdds?.['1X2'] || newOdds || {});
  if (Object.values(base1X2).some((value) => !value || value <= 1)) {
    throw new Error('Odds zote za 1X2 zinahitajika.');
  }
  const referenceOdds = {
    ...(newOdds || {}),
    '1X2': base1X2
  };
  const odds = generateMatchOdds(referenceOdds['1X2'], referenceOdds, { oddsSeed: match.match_code });
  const markets = toMarketArray(odds, match.home_team, match.away_team);
  await match.update({ odds, markets });
  const normalized = normalizeMatchForList(match);
  emitMatchEvent('match_odds_update', { match_id: match.id, markets: normalized.markets });
  return normalized;
};

const normalizeStoredMatch = async (match) => {
  const data = match.get({ plain: true });
  if (Array.isArray(data.markets) && data.markets.length > 0) {
    return { ...data, markets: getCurrentMatchMarkets(data) };
  }

  const storedOdds = data.odds && typeof data.odds === 'object' ? data.odds : {};
  const referenceOdds = data.source === 'FOOTBALL_API'
    ? storedOdds
    : { '1X2': storedOdds['1X2'] || {} };
  const odds = generateMatchOdds(
    normalizeBaseOdds(storedOdds['1X2'] || {}),
    referenceOdds,
    { oddsSeed: data.match_code || data.id }
  );
  const markets = toMarketArray(odds, data.home_team, data.away_team);

  await match.update({ odds, markets });
  const normalized = { ...data, odds, markets };
  return { ...normalized, markets: getCurrentMatchMarkets(normalized) };
};

const normalizeMatchResults = async (matches) => Promise.all(
  matches.map((match) => normalizeStoredMatch(match))
);

const updateMatchStatus = async (matchId, status) => {
  const allowedStatuses = ['UPCOMING', 'LIVE', 'FINISHED', 'CANCELLED'];
  if (!allowedStatuses.includes(status)) {
    throw new Error('Status ya mechi si sahihi.');
  }
  const updated = await matchRepository.updateMatchStatus(matchId, status);
  if (!updated) {
    throw new Error('Mechi haijapatikana.');
  }
  const normalized = normalizeMatchForList(updated);
  emitMatchEvent('match_status_change', {
    match_id: updated.id,
    status,
    match_data: normalized
  });
  return normalized;
};

module.exports = {
  setSocketServer,
  createMatch,
  getUpcomingMatches,
  getAdminMatches,
  getMatchDetails,
  getLiveMatches,
  getFootballApiLiveMatches,
  getFootballApiMarkets,
  updateMatch,
  deleteMatch,
  updateMatchOdds,
  updateMatchStatus,
  uploadMatchesFromFile,
  createMultipleMatches,
  generateRandomMatches

};