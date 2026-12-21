// controllers/settings/systemSetting.controller.js
const systemSettingService = require('../../services/settings/systemSetting.service');

// GET /api/settings/min-deposit (public)
async function getMinimumDeposit(req, res, next) {
  try {
    const result = await systemSettingService.getPublicSettings();
    return res.status(result.status).json(result);
  } catch (err) {
    next(err);
  }
}

// PUT /api/settings/min-deposit (admin)  body: { minimum_deposit }
async function updateMinimumDeposit(req, res, next) {
  try {
    const { minimum_deposit } = req.body;
    const result = await systemSettingService.updateMinimumDeposit(minimum_deposit);
    return res.status(result.status).json(result);
  } catch (err) {
    next(err);
  }
}

module.exports = {
  getMinimumDeposit,
  updateMinimumDeposit,
};
