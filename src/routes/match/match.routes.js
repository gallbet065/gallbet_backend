// routes/match/match.routes.js 
const express = require('express');
const router = express.Router();
const matchController = require('../../controllers/match/match.controller');

// Public endpoints
router.get('/upcoming', matchController.getUpcomingMatches);
router.get('/live', matchController.getLiveMatches); 
router.get('/football-api/live', matchController.getFootballApiLiveMatches);
router.get('/football-api/:externalId/markets', matchController.getFootballApiMarkets);
router.get('/admin/all', matchController.getAdminMatches);
router.get('/:id', matchController.getMatchDetails);

// Management / Administrative endpoints
router.post('/', matchController.createMatch);
router.post('/bulk', matchController.createMultipleMatches);
router.post('/generate', matchController.generateMatches);
router.post('/upload', matchController.uploadMatchesFile);
router.put('/:id', matchController.updateMatch);
router.patch('/:id', matchController.updateMatch);
router.delete('/:id', matchController.deleteMatch);
router.patch('/:id/odds', matchController.updateMatchOdds);
router.patch('/:id/status', matchController.updateMatchStatus);

module.exports = router;