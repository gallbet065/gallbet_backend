const axios = require('axios');
const cron = require('node-cron');
const { Match } = require('../../models');
const { generateMatchOdds } = require('../../utils/matchGenerator.util');
const { toMarketArray } = require('../../utils/marketArray.util');

const API_BASE_URL = 'https://api.5dollarfootballapi.com/v1';
const API_MATCH_SOURCE = 'FOOTBALL_API';
const FIXTURE_SYNC_INTERVAL_MS = 15 * 60 * 1000;
const FIXTURE_RETRY_INTERVAL_MS = 2 * 60 * 1000;
const FIXTURE_LOOKAHEAD_DAYS = 7;
const LIVE_SYNC_CRON = '*/30 * * * * *';
const LIVE_CACHE_TTL_MS = 15 * 1000;
const FIXTURE_STATUS_RECHECK_INTERVAL_MS = 30 * 1000;
const MAX_FIXTURE_STATUS_CHECKS_PER_SYNC = 20;
const FIXTURE_ODDS_CACHE_TTL_MS = 10 * 60 * 1000;

let scheduledSyncInProgress = false;
let liveSyncInProgress = false;
let nextFixtureSyncAt = 0;
let lastScheduledSyncHadFixtures = false;
let socketServer = null;
let cachedLiveFixtures = null;
let cachedLiveFixturesAt = 0;
let liveFixturesRequest = null;
let fixtureOddsIncludeAvailable = null;
const fixtureOddsCache = new Map();
const fixtureOddsRequests = new Map();
const fixtureStatusCheckTimes = new Map();

const formatKickoff = (fixture) => {
  const rawKickoff = fixture.kickoff_utc || fixture.date;
  const kickoff = rawKickoff
    ? new Date(rawKickoff)
    : fixture.timestamp
      ? new Date(Number(fixture.timestamp) * 1000)
      : null;

  if (!kickoff || Number.isNaN(kickoff.getTime())) {
    throw new Error(`Fixture ${fixture.id} has an invalid kickoff timestamp`);
  }

  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: process.env.FOOTBALL_API_TIME_ZONE || 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23'
  }).formatToParts(kickoff);
  const value = Object.fromEntries(parts.map(({ type, value }) => [type, value]));

  return {
    date: `${value.year}-${value.month}-${value.day}`,
    time: `${value.hour}:${value.minute}`
  };
};

const getScore = (fixture) => {
  const fullTime = fixture.score?.fulltime || fixture.score?.fullTime || {};
  const home = fixture.goals?.home ?? fullTime.home ?? fullTime.homeScore;
  const away = fixture.goals?.away ?? fullTime.away ?? fullTime.awayScore;
  const hasResult = home !== null && home !== undefined && away !== null && away !== undefined;

  return {
    hasResult,
    score: {
      home: hasResult ? Number(home) : 0,
      away: hasResult ? Number(away) : 0
    }
  };
};

const mapFixtureStatus = (fixtureStatus, hasResult) => {
  const rawStatus = typeof fixtureStatus === 'string'
    ? fixtureStatus
    : fixtureStatus?.short || fixtureStatus?.long || '';
  const status = rawStatus.toLowerCase();

  if (status === 'scheduled' || ['ns', 'tbd'].includes(status)) return 'UPCOMING';
  if (status === 'in_play' || status === 'live' || ['1h', '2h', 'ht', 'et', 'bt', 'p'].includes(status)) return 'LIVE';
  if (status === 'finished' || ['ft', 'aet', 'pen'].includes(status)) return hasResult ? 'FINISHED' : 'UNKNOWN';
  if (status === 'unknown') return 'UNKNOWN';
  return 'UNKNOWN';
};

// Provider inatumia `status_code` kama dakika ya live (mf. "46") au "half"
// wakati wa mapumziko. Tunaitumia badala ya kukokotoa dakika kwa saa, ili
// dakika isiongezeke wakati wa halftime.
const getLiveClock = (fixture, status) => {
  if (status === 'FINISHED') return { minute: null, phase: 'FT' };
  if (status !== 'LIVE') return { minute: null, phase: null };

  const raw = fixture.status_code ?? fixture.statusCode;
  const code = String(raw ?? '').trim().toLowerCase();
  if (!code) return { minute: null, phase: null };

  if (['half', 'ht', 'halftime', 'half_time', 'half-time'].includes(code)) {
    return { minute: '45', phase: 'HT' };
  }

  const match = code.match(/^(\d{1,3})(?:\s*\+\s*(\d{1,2}))?$/);
  if (!match) return { minute: null, phase: null };

  const base = Number(match[1]);
  const minute = match[2] ? `${base}+${match[2]}` : String(base);
  const phase = base <= 45 ? '1H' : '2H';
  return { minute, phase };
};

const normalizeFixture = (fixture) => {
  const externalId = fixture.id ?? fixture.fixture?.id;
  const homeTeam = fixture.teams?.home?.name || fixture.home_team || fixture.homeTeam;
  const awayTeam = fixture.teams?.away?.name || fixture.away_team || fixture.awayTeam;

  if (externalId === null || externalId === undefined || !homeTeam || !awayTeam) {
    throw new Error('Fixture is missing its id or team names');
  }

  const { date, time } = formatKickoff(fixture);
  const { hasResult, score } = getScore(fixture);
  const status = mapFixtureStatus(fixture.status, hasResult);
  const liveClock = getLiveClock(fixture, status);
  const finalScore = status === 'FINISHED'
    ? { homeScore: score.home, awayScore: score.away }
    : null;
  const bookmakerOdds = fixture.odds?.bookmakers
    ? (fixture.odds.bookmakers.find((bookmaker) => bookmaker.slug === 'bet365')
      || fixture.odds.bookmakers[0])?.odds
    : fixture.odds?.bet365?.odds || fixture.odds?.bet365 || fixture.odds;
  const referenceOdds = normalizeApiMarkets(bookmakerOdds, status);
  const odds = generateMatchOdds(referenceOdds['1X2'], referenceOdds, {
    oddsSeed: String(externalId)
  });

  return {
    match_code: `API-${externalId}`,
    source: API_MATCH_SOURCE,
    external_id: String(externalId),
    home_team: homeTeam,
    away_team: awayTeam,
    league: fixture.league?.name || fixture.league_name || 'Football',
    date,
    time,
    status,
    odds,
    markets: toMarketArray(odds, homeTeam, awayTeam),
    predetermined_script: finalScore ? { final_ft: finalScore } : null,
    current_score: score,
    live_minute: liveClock.minute,
    live_status: liveClock.phase
  };
};

const getOddsSnapshot = (market, status, priceKeys) => {
  if (!market || typeof market !== 'object') return null;

  const snapshots = status === 'LIVE'
    ? [market.inplay, market.closing, market.opening, market]
    : [market.closing, market.opening, market.inplay, market];

  return snapshots.find((snapshot) =>
    snapshot && typeof snapshot === 'object'
    && priceKeys.some((key) => Number(snapshot[key]) > 0)
  ) || null;
};

const formatLine = (line) => {
  const value = Number(line);
  if (!Number.isFinite(value)) return null;
  return Number.isInteger(value) ? String(value) : String(value);
};

const addOverUnderMarket = (markets, marketKey, source, status, lineFromItem = false) => {
  if (!source || typeof source !== 'object') return;

  const snapshot = getOddsSnapshot(source, status, ['over', 'under']);
  if (!snapshot) return;
  const line = formatLine(lineFromItem ? source.line : snapshot.line);
  if (line === null) return;

  const options = {};
  if (Number(snapshot.over) > 0) options[`OVER_${line}`] = Number(snapshot.over);
  if (Number(snapshot.under) > 0) options[`UNDER_${line}`] = Number(snapshot.under);
  if (Object.keys(options).length) markets[marketKey] = options;
};

const addHandicapMarket = (markets, marketKey, source, status) => {
  const snapshot = getOddsSnapshot(source, status, ['home', 'away']);
  if (!snapshot) return;
  const line = Number(snapshot.line);
  if (!Number.isFinite(line)) return;

  const options = {};
  if (Number(snapshot.home) > 0) {
    options[`Home_${line > 0 ? '+' : ''}${formatLine(line)}`] = Number(snapshot.home);
  }
  if (Number(snapshot.away) > 0) {
    const awayLine = -line;
    options[`Away_${awayLine > 0 ? '+' : ''}${formatLine(awayLine)}`] = Number(snapshot.away);
  }
  if (Object.keys(options).length) markets[marketKey] = options;
};

const normalizeApiMarkets = (apiOdds, status = 'UPCOMING') => {
  const markets = {};
  const oneXTwo = getOddsSnapshot(apiOdds?.['1x2'] || apiOdds?.['1X2'], status, ['home', 'draw', 'away']);
  if (oneXTwo) {
    const options = {};
    if (Number(oneXTwo.home) > 0) options['1'] = Number(oneXTwo.home);
    if (Number(oneXTwo.draw) > 0) options.X = Number(oneXTwo.draw);
    if (Number(oneXTwo.away) > 0) options['2'] = Number(oneXTwo.away);
    if (Object.keys(options).length) markets['1X2'] = options;
  }

  const btts = getOddsSnapshot(apiOdds?.btts, status, ['yes', 'no']);
  if (btts) {
    const options = {};
    if (Number(btts.yes) > 0) options.Yes = Number(btts.yes);
    if (Number(btts.no) > 0) options.No = Number(btts.no);
    if (Object.keys(options).length) markets.BTTS = options;
  }

  addOverUnderMarket(markets, 'Over_Under', apiOdds?.goal_line ?? apiOdds?.goalline, status);
  addHandicapMarket(markets, 'Asian_Handicap', apiOdds?.asian_handicap ?? apiOdds?.asian, status);
  addOverUnderMarket(markets, 'Corner_Line', apiOdds?.corner_line ?? apiOdds?.corner, status);
  addHandicapMarket(markets, 'Corner_Asian', apiOdds?.corner_asian, status);
  addOverUnderMarket(markets, 'Card_Line', apiOdds?.card_line ?? apiOdds?.cards, status);
  addHandicapMarket(markets, 'Card_Asian', apiOdds?.card_asian ?? apiOdds?.cards_asian, status);
  addHandicapMarket(markets, 'Asian_Handicap_Half', apiOdds?.asian_handicap_half ?? apiOdds?.asian_half, status);
  addOverUnderMarket(markets, 'Goal_Line_Half', apiOdds?.goal_line_half ?? apiOdds?.goalline_half, status);
  addOverUnderMarket(markets, 'Corner_Line_Half', apiOdds?.corner_line_half ?? apiOdds?.corner_half, status);

  const fixedGoalLines = apiOdds?.goal_line_fixed || apiOdds?.goalline_fixed;
  if (Array.isArray(fixedGoalLines)) {
    const options = {};
    for (const item of fixedGoalLines) {
      const snapshot = getOddsSnapshot(item, status, ['over', 'under']);
      const line = formatLine(item.line);
      if (!snapshot || line === null) continue;
      if (Number(snapshot.over) > 0) options[`OVER_${line}`] = Number(snapshot.over);
      if (Number(snapshot.under) > 0) options[`UNDER_${line}`] = Number(snapshot.under);
    }
    if (Object.keys(options).length) markets.Goal_Line_Fixed = options;
  }

  return markets;
};

const getFixturesPage = async (params) => {
  const response = await axios.get(`${API_BASE_URL}/fixtures`, {
    params,
    headers: { 'X-API-Key': process.env.FOOTBALL_API_KEY },
    timeout: 15000
  });
  const payload = response.data;

  if (!payload || payload.success !== 1 || !Array.isArray(payload.data)) {
    const message = payload?.error?.message || 'Football API returned an invalid fixtures response';
    throw new Error(message);
  }

  return payload;
};

const fetchFixtures = async (params) => {
  const fixtures = [];
  let page = 1;
  let hasMore = true;
  const includeOdds = params.include?.split(',').includes('odds');
  const perPage = includeOdds ? 50 : params.status === 'live' ? 500 : 100;

  while (hasMore) {
    const payload = await getFixturesPage({ ...params, page, per_page: perPage });
    fixtures.push(...payload.data);
    hasMore = Boolean(payload.pagination?.has_more);
    page += 1;
  }

  return fixtures;
};

const fetchFixturesWithOdds = async (params) => {
  if (fixtureOddsIncludeAvailable === false) return fetchFixtures(params);

  try {
    const fixtures = await fetchFixtures({ ...params, include: 'odds' });
    fixtureOddsIncludeAvailable = true;
    return fixtures;
  } catch (error) {
    if (error.response?.status !== 403 || error.response?.data?.error?.code !== 'insufficient_plan') {
      throw error;
    }

    fixtureOddsIncludeAvailable = false;
    console.warn('[FOOTBALL API] This plan does not include fixture-list odds; fixtures will be synced without odds');
    return fetchFixtures(params);
  }
};

const saveMatch = async (matchData) => {
  const existing = await Match.findOne({
    where: {
      source: API_MATCH_SOURCE,
      external_id: matchData.external_id
    }
  });

  if (existing) {
    const updateData = Array.isArray(matchData.markets) && matchData.markets.length > 0
      ? matchData
      : {
        ...matchData,
        odds: existing.odds,
        markets: existing.markets
      };
    const prevStatus = existing.status;
    const prevScore = JSON.stringify(existing.current_score || {});
    const prevMinute = existing.live_minute;
    const prevLiveStatus = existing.live_status;

    await existing.update(updateData);

    const newScore = JSON.stringify(updateData.current_score || {});
    const scoreOrClockChanged = (
      prevScore !== newScore
      || prevMinute !== updateData.live_minute
      || prevLiveStatus !== updateData.live_status
    );

    if (socketServer) {
      if (prevStatus !== 'LIVE' && matchData.status === 'LIVE') {
        socketServer.emit('match_status_change', {
          match_id: existing.id,
          status: 'LIVE',
          match_data: existing.get({ plain: true })
        });
      }

      if (matchData.status === 'LIVE' && scoreOrClockChanged) {
        socketServer.emit('match_score_update', {
          match_id: existing.id,
          current_score: updateData.current_score,
          elapsed_minute: updateData.live_status === 'HT' ? null : updateData.live_minute,
          live_minute: updateData.live_minute,
          live_status: updateData.live_status,
          markets: updateData.markets
        });
      }

      if (prevStatus !== 'FINISHED' && matchData.status === 'FINISHED') {
        const score = matchData.current_score || existing.current_score || {};
        socketServer.emit('match_finished', {
          match_id: existing.id,
          final_score: {
            homeScore: Number(score.home ?? score.homeScore ?? 0),
            awayScore: Number(score.away ?? score.awayScore ?? 0)
          }
        });
      }
    }

    return { created: false, updated: true, statusChanged: prevStatus !== matchData.status };
  }

  const created = await Match.create(matchData);
  if (socketServer && (matchData.status === 'UPCOMING' || matchData.status === 'LIVE')) {
    socketServer.emit('match_created', created.get({ plain: true }));
  }
  return { created: true, updated: false, statusChanged: true };
};

const saveFixtures = async (fixtures) => {
  let saved = 0;
  let changed = 0;

  for (const fixture of fixtures) {
    try {
      const result = await saveMatch(normalizeFixture(fixture));
      saved += 1;
      if (result.created || result.statusChanged) changed += 1;
    } catch (error) {
      console.error(`[FOOTBALL API] Could not store fixture ${fixture?.id ?? 'unknown'}: ${error.message}`);
    }
  }

  return { saved, changed };
};

const getLiveFixtures = async ({ forceRefresh = false } = {}) => {
  if (!process.env.FOOTBALL_API_KEY) {
    throw new Error('FOOTBALL_API_KEY is not configured');
  }
  if (!forceRefresh && cachedLiveFixtures && Date.now() - cachedLiveFixturesAt < LIVE_CACHE_TTL_MS) {
    return cachedLiveFixtures;
  }
  if (liveFixturesRequest) return liveFixturesRequest;

  liveFixturesRequest = fetchFixturesWithOdds({ status: 'live' })
    .then((fixtures) => fixtures
      .map(normalizeFixture)
      .filter((match) => match.status === 'LIVE')
      .map((match) => ({ ...match, id: `football-api-${match.external_id}` })))
    .then((fixtures) => {
      return saveNormalizedFixtures(fixtures).then(() => {
        cachedLiveFixtures = fixtures;
        cachedLiveFixturesAt = Date.now();
        return fixtures;
      });
    })
    .catch((error) => {
      // Provider akishindwa (mfano 429 rate limit), tumia cache ya mwisho
      // badala ya kuangusha live matches.
      if (cachedLiveFixtures) {
        console.warn(`[FOOTBALL API] Live fetch failed (${error.message}); using cached live fixtures`);
        return cachedLiveFixtures;
      }
      throw error;
    })
    .finally(() => {
      liveFixturesRequest = null;
    });

  return liveFixturesRequest;
};

const getLiveFixturesForClient = async () => {
  let fixtures;
  try {
    fixtures = await getLiveFixtures();
  } catch (error) {
    // Provider haipatikani (mfano rate limit). Tumia live matches zilizohifadhiwa DB
    // ili frontend isikose live kabisa.
    console.warn(`[FOOTBALL API] Live fixtures unavailable (${error.message}); using stored live matches`);
    const storedLiveMatches = await Match.findAll({
      where: { source: API_MATCH_SOURCE, status: 'LIVE' }
    });
    return storedLiveMatches.map((match) => {
      const json = match.toJSON();
      const liveMinute = json.live_minute ?? null;
      return {
        ...json,
        live_minute: liveMinute,
        live_status: json.live_status ?? null,
        elapsed_minute: json.live_status === 'HT' ? null : liveMinute
      };
    });
  }
  if (!fixtures.length) return [];

  const storedMatches = await Match.findAll({
    where: {
      source: API_MATCH_SOURCE,
      external_id: fixtures.map((fixture) => fixture.external_id)
    }
  });
  const storedByExternalId = new Map(
    storedMatches.map((match) => [String(match.external_id), match.toJSON()])
  );

  return fixtures.map((fixture) => {
    const storedMatch = storedByExternalId.get(fixture.external_id);
    const merged = storedMatch
      ? { ...storedMatch, ...fixture, id: storedMatch.id }
      : { ...fixture };
    const liveMinute = merged.live_minute ?? null;
    return {
      ...merged,
      live_minute: liveMinute,
      live_status: merged.live_status ?? null,
      // Frontend hutumia `elapsed_minute` ku-display; hakuna kuhesabu saa.
      elapsed_minute: merged.live_status === 'HT' ? null : liveMinute
    };
  });
};

const getFixtureMarkets = async (externalId, status = 'UPCOMING') => {
  const fixtureId = String(externalId || '');
  if (!/^\d+$/.test(fixtureId)) {
    throw new Error('Fixture id is invalid');
  }
  const fixtureStatus = status === 'LIVE' ? 'LIVE' : 'UPCOMING';
  if (!process.env.FOOTBALL_API_KEY) {
    throw new Error('FOOTBALL_API_KEY is not configured');
  }

  const cacheKey = `${fixtureId}:${fixtureStatus}`;
  const cached = fixtureOddsCache.get(cacheKey);
  if (cached && Date.now() - cached.cachedAt < FIXTURE_ODDS_CACHE_TTL_MS) {
    return cached.markets;
  }
  if (fixtureOddsRequests.has(cacheKey)) {
    return fixtureOddsRequests.get(cacheKey);
  }

  const request = axios.get(`${API_BASE_URL}/fixtures/${fixtureId}/odds`, {
    headers: { 'X-API-Key': process.env.FOOTBALL_API_KEY },
    timeout: 15000
  }).then(async (response) => {
    const payload = response.data;
    if (payload?.success !== 1 || !payload.data) {
      throw new Error(payload?.error?.message || 'Football API returned invalid fixture odds');
    }

    const bookmakers = payload.data.bookmakers || [];
    const bookmaker = bookmakers.find((item) => item.slug === 'bet365') || bookmakers[0];
    if (!bookmaker?.odds) {
      throw new Error('Football API returned no bookmaker odds for this fixture');
    }

    const referenceOdds = normalizeApiMarkets(bookmaker.odds, fixtureStatus);
    const odds = generateMatchOdds(referenceOdds['1X2'], referenceOdds, {
      oddsSeed: String(fixtureId)
    });
    const match = await Match.findOne({
      where: { source: API_MATCH_SOURCE, external_id: String(fixtureId) }
    });
    const homeTeam = match?.home_team || payload.data.home_team || 'Home';
    const awayTeam = match?.away_team || payload.data.away_team || 'Away';
    const markets = toMarketArray(odds, homeTeam, awayTeam);
    if (match) await match.update({ odds, markets });

    const fixtureOdds = {
      ...payload.data,
      raw_markets: referenceOdds,
      markets
    };
    fixtureOddsCache.set(cacheKey, { markets: fixtureOdds, cachedAt: Date.now() });
    return fixtureOdds;
  }).finally(() => {
    fixtureOddsRequests.delete(cacheKey);
  });

  fixtureOddsRequests.set(cacheKey, request);
  return request;
};

const saveNormalizedFixtures = async (matches) => {
  let saved = 0;

  for (const match of matches) {
    try {
      const { id, ...matchData } = match;
      await saveMatch(matchData);
      saved += 1;
    } catch (error) {
      console.error(`[FOOTBALL API] Could not store fixture ${match.external_id}: ${error.message}`);
    }
  }

  return saved;
};

const syncScheduledFixtures = async () => {
  const utcToday = new Date();
  utcToday.setUTCHours(0, 0, 0, 0);
  let succeeded = true;
  let savedFixtures = 0;

  // Sync today (0) and tomorrow (1) first for immediate display, then yesterday (-1) to
  // reconcile finished matches, then the remaining lookahead days.
  const dayOffsets = [0, 1, -1];
  for (let d = 2; d < FIXTURE_LOOKAHEAD_DAYS; d += 1) {
    dayOffsets.push(d);
  }

  for (const day of dayOffsets) {
    const startTime = Math.floor((utcToday.getTime() + day * 24 * 60 * 60 * 1000) / 1000);

    try {
      const fixtures = await fetchFixturesWithOdds({
        start_time: startTime,
        end_time: startTime + 24 * 60 * 60,
        status: 'all'
      });
      const { saved, changed } = await saveFixtures(fixtures);
      savedFixtures += saved;
      console.log(`[FOOTBALL API] Synced ${saved} fixtures for UTC offset ${day}`);

      if (changed > 0 && socketServer) {
        socketServer.emit('matches_updated', { source: API_MATCH_SOURCE });
      }
    } catch (error) {
      succeeded = false;
      console.error(`[FOOTBALL API] Fixture sync failed for UTC offset ${day}: ${error.message}`);
    }
  }

  return { succeeded, saved: savedFixtures };
};

const syncLiveFixtures = async () => {
  const fixtures = await getLiveFixtures({ forceRefresh: true });
  const liveIds = new Set(fixtures.map((fixture) => String(fixture.external_id)));
  const storedLiveFixtures = await Match.findAll({
    where: { source: API_MATCH_SOURCE, status: 'LIVE' },
    attributes: ['id', 'external_id']
  });
  for (const fixture of storedLiveFixtures) {
    const externalId = String(fixture.external_id);
    if (liveIds.has(externalId)) {
      fixtureStatusCheckTimes.delete(externalId);
    }
  }

  const fixturesToVerify = storedLiveFixtures
    .filter((fixture) => !liveIds.has(String(fixture.external_id)))
    .sort((first, second) => (
      (fixtureStatusCheckTimes.get(String(first.external_id)) || 0)
      - (fixtureStatusCheckTimes.get(String(second.external_id)) || 0)
    ));
  let resolved = 0;
  let checked = 0;

  for (const fixture of fixturesToVerify) {
    const externalId = String(fixture.external_id);
    const lastCheckedAt = fixtureStatusCheckTimes.get(externalId) || 0;
    if (checked >= MAX_FIXTURE_STATUS_CHECKS_PER_SYNC
      || Date.now() - lastCheckedAt < FIXTURE_STATUS_RECHECK_INTERVAL_MS) {
      continue;
    }

    fixtureStatusCheckTimes.set(externalId, Date.now());
    checked += 1;

    try {
      const response = await axios.get(`${API_BASE_URL}/fixtures/${encodeURIComponent(externalId)}`, {
        headers: { 'X-API-Key': process.env.FOOTBALL_API_KEY },
        timeout: 15000
      });
      const payload = response.data;
      if (payload?.success !== 1 || !payload.data) {
        throw new Error(payload?.error?.message || 'Football API returned an invalid fixture response');
      }

      const match = normalizeFixture(payload.data);
      if (match.status === 'LIVE') continue;

      await saveMatch(match);
      fixtureStatusCheckTimes.delete(externalId);
      resolved += 1;
    } catch (error) {
      console.error(`[FOOTBALL API] Could not verify fixture ${externalId} final status: ${error.message}`);
    }
  }

  if (resolved > 0 && socketServer) {
    socketServer.emit('matches_updated', { source: API_MATCH_SOURCE });
  }

  console.log(`[FOOTBALL API] Synced ${fixtures.length} live fixtures; resolved ${resolved} non-live fixtures`);
};

const syncScheduledFixturesIfDue = async () => {
  if (scheduledSyncInProgress) return;
  scheduledSyncInProgress = true;

  try {
    const storedFixtureCount = await Match.count({
      where: { source: API_MATCH_SOURCE }
    });
    const fixturesWereDeleted = lastScheduledSyncHadFixtures && storedFixtureCount === 0;

    if (Date.now() >= nextFixtureSyncAt || fixturesWereDeleted) {
      if (fixturesWereDeleted) {
        console.warn('[FOOTBALL API] Stored fixtures are missing; refreshing scheduled fixtures');
      }

      const { succeeded, saved } = await syncScheduledFixtures();
      lastScheduledSyncHadFixtures = saved > 0;
      nextFixtureSyncAt = Date.now() + (
        succeeded && saved > 0 ? FIXTURE_SYNC_INTERVAL_MS : FIXTURE_RETRY_INTERVAL_MS
      );
    }
  } catch (error) {
    console.error(`[FOOTBALL API] Scheduled fixture sync failed: ${error.message}`);
  } finally {
    scheduledSyncInProgress = false;
  }
};

const syncLiveFixturesSafe = async () => {
  if (liveSyncInProgress) return;
  liveSyncInProgress = true;

  try {
    await syncLiveFixtures();
  } catch (error) {
    console.error(`[FOOTBALL API] Live fixture sync failed: ${error.message}`);
  } finally {
    liveSyncInProgress = false;
  }
};

const startFootballApiSync = (io = null) => {
  socketServer = io;

  if (!process.env.FOOTBALL_API_KEY) {
    console.warn('[FOOTBALL API] FOOTBALL_API_KEY is not configured; external fixture sync is disabled');
    return;
  }

  cron.schedule(LIVE_SYNC_CRON, () => {
    void syncLiveFixturesSafe();
    void syncScheduledFixturesIfDue();
  });
  void syncLiveFixturesSafe();
  void syncScheduledFixturesIfDue();
};

module.exports = {
  startFootballApiSync,
  normalizeFixture,
  normalizeApiMarkets,
  getLiveFixtures,
  getLiveFixturesForClient,
  getFixtureMarkets
};
