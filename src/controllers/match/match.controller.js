// controllers/match/match.controller.js 
const matchService = require('../../services/matche/match.service');

const createMatch = async (req, res) => {
  try {
    const match = await matchService.createMatch(req.body);
    return res.status(201).json({
      success: true,
      message: 'Mechi imeundwa kikamilifu.',
      data: match
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// ============ NEW: BULK CREATE ============
const createMultipleMatches = async (req, res) => {
  try {
    const { matches } = req.body;
    const result = await matchService.createMultipleMatches(matches);
    
    return res.status(201).json({
      success: true,
      message: `${result.successCount} mechi zimeundwa kikamilifu.`,
      data: result
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// ============ NEW: UPLOAD FILE ============
const uploadMatchesFile = async (req, res) => {
  try {
    // Hii inategemea library ya file parsing (csv-parser, xlsx)
    // Kwa sasa tunadhani file imeparswa na middleware
    const fileData = req.fileData || [];
    const result = await matchService.uploadMatchesFromFile(fileData);
    
    return res.status(201).json({
      success: true,
      message: `${result.successCount} mechi zimeundwa kikamilifu kutoka kwenye file.`,
      data: result
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

const getUpcomingMatches = async (req, res) => {
  try {
    const matches = await matchService.getUpcomingMatches();
    return res.status(200).json({
      success: true,
      data: matches
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

const getAdminMatches = async (req, res) => {
  try {
    const { status, search, source, limit, offset } = req.query;
    const result = await matchService.getAdminMatches({
      status,
      search,
      source,
      limit,
      offset
    });
    return res.status(200).json({
      success: true,
      data: result.matches,
      total: result.total
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

const getLiveMatches = async (req, res) => {
  try {
    const matches = await matchService.getLiveMatches();
    return res.status(200).json({
      success: true,
      data: matches
    });
  } catch (error) {
    return res.status(500).json({
      success: false,
      message: error.message
    });
  }
};

const getFootballApiLiveMatches = async (req, res) => {
  try {
    const matches = await matchService.getFootballApiLiveMatches();
    return res.status(200).json({
      success: true,
      data: matches
    });
  } catch (error) {
    const providerMessage = error.response?.data?.error?.message
      || error.response?.data?.message
      || error.message;
    console.error(
      `[MATCH CONTROLLER] Football API live fixtures failed (${error.response?.status || 'unknown'}):`,
      providerMessage
    );
    return res.status(502).json({
      success: false,
      message: 'Imeshindikana kupata live matches kutoka Football API.'
    });
  }
};

const getFootballApiMarkets = async (req, res) => {
  try {
    const { externalId } = req.params;
    const status = req.query.status === 'LIVE' ? 'LIVE' : 'UPCOMING';
    const markets = await matchService.getFootballApiMarkets(externalId, status);
    return res.status(200).json({
      success: true,
      data: markets
    });
  } catch (error) {
    const providerMessage = error.response?.data?.error?.message
      || error.response?.data?.message
      || error.message;
    console.error(
      `[MATCH CONTROLLER] Football API fixture odds failed (${error.response?.status || 'unknown'}):`,
      providerMessage
    );
    return res.status(502).json({
      success: false,
      message: 'Unable to load markets.'
    });
  }
};

const getMatchDetails = async (req, res) => {
  try {
    const { id } = req.params;
    const match = await matchService.getMatchDetails(id);
    return res.status(200).json({
      success: true,
      data: match
    });
  } catch (error) {
    return res.status(404).json({
      success: false,
      message: error.message
    });
  }
};

const updateMatchOdds = async (req, res) => {
  try {
    const { id } = req.params;
    const { odds } = req.body;
    const updatedMatch = await matchService.updateMatchOdds(id, odds);
    
    return res.status(200).json({
      success: true,
      message: 'Odds zimeboreshwa kikamilifu.',
      data: updatedMatch
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

// ============ NEW: AUTO-GENERATE RANDOM MATCHES ============
const generateMatches = async (req, res) => {
  try {
    const { count, league, daysFrom, daysTo, day, startNow } = req.body || {};
    const result = await matchService.generateRandomMatches({
      count,
      league,
      daysFrom,
      daysTo,
      day,
      startNow
    });

    return res.status(201).json({
      success: true,
      message: `${result.total} mechi zimezalishwa kikamilifu (${result.league}).`,
      data: result
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

const updateMatch = async (req, res) => {
  try {
    const { id } = req.params;
    const updatedMatch = await matchService.updateMatch(id, req.body);

    return res.status(200).json({
      success: true,
      message: 'Mechi imesasishwa kikamilifu.',
      data: updatedMatch
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

const deleteMatch = async (req, res) => {
  try {
    const { id } = req.params;
    const deleted = await matchService.deleteMatch(id);

    return res.status(200).json({
      success: true,
      message: 'Mechi imefutwa kikamilifu.',
      data: deleted
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

const updateMatchStatus = async (req, res) => {
  try {
    const { id } = req.params;
    const { status } = req.body;
    const updatedMatch = await matchService.updateMatchStatus(id, status);

    return res.status(200).json({
      success: true,
      message: 'Status ya mechi imebadilishwa kikamilifu.',
      data: updatedMatch
    });
  } catch (error) {
    return res.status(400).json({
      success: false,
      message: error.message
    });
  }
};

module.exports = {
  createMatch,
  getUpcomingMatches,
  getAdminMatches,
  uploadMatchesFile,
  getLiveMatches,
  getFootballApiLiveMatches,
  getFootballApiMarkets,
  getMatchDetails,
  updateMatch,
  deleteMatch,
  updateMatchOdds,
  createMultipleMatches,
  updateMatchStatus,
  generateMatches
};