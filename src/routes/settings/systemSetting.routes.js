// routes/settings/systemSetting.routes.js
const express = require('express');
const router = express.Router();
const { authenticate, authorize } = require('../../middleware/auth.middleware');
const systemSettingController = require('../../controllers/settings/systemSetting.controller');

// Public - deposit page inasoma minimum deposit ya sasa
router.get('/min-deposit', systemSettingController.getMinimumDeposit);

// Admin pekee - kubadilisha minimum deposit ya system
router.put('/min-deposit', authenticate, authorize(['ADMIN']), systemSettingController.updateMinimumDeposit);
router.post('/min-deposit', authenticate, authorize(['ADMIN']), systemSettingController.updateMinimumDeposit);

module.exports = router;
