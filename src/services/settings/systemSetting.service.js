// services/settings/systemSetting.service.js
// System-wide settings zinazohifadhiwa kwenye table ya 'system_settings'
// (key/value). Admin anaziweka kwenye admin panel na zinatumika mara moja.
const { SystemSetting } = require('../../models');
const CustomExceptions = require('../../middleware/CustomExceptions');
const responseBuilder = require('../../utils/response.builder');

const MINIMUM_DEPOSIT_KEY = 'minimum_deposit';
const DEFAULT_MINIMUM_DEPOSIT = 78000;

const formatMoney = (n) =>
  new Intl.NumberFormat('en-TZ', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(n || 0);

const readSetting = async (key) => {
  try {
    const row = await SystemSetting.findOne({ where: { key } });
    return row ? row.value : null;
  } catch (e) {
    console.warn(`[SETTINGS] read "${key}" failed:`, e.message);
    return null;
  }
};

const writeSetting = async (key, value) => {
  const [row] = await SystemSetting.findOrCreate({
    where: { key },
    defaults: { key, value: String(value) },
  });
  row.value = String(value);
  await row.save();
  return row;
};

// Minimum deposit ya sasa (TSh). Inarudi default kama haijawekwa bado.
const getMinimumDeposit = async () => {
  const raw = await readSetting(MINIMUM_DEPOSIT_KEY);
  const parsed = Number(raw);
  if (raw !== null && raw !== '' && Number.isFinite(parsed) && parsed > 0) {
    return parsed;
  }
  return DEFAULT_MINIMUM_DEPOSIT;
};

// Hutupa 400 kama kiasi ni chini ya minimum deposit ya sasa.
const assertMinimumDeposit = async (amount) => {
  const min = await getMinimumDeposit();
  if (Number(amount) < min) {
    throw new CustomExceptions(
      `Minimum deposit is TSh ${formatMoney(min)}`,
      400
    );
  }
  return min;
};

// Public: kurudisha minimum deposit kwa ajili ya deposit page.
const getPublicSettings = async () => {
  const minimum_deposit = await getMinimumDeposit();
  return responseBuilder.success({
    status: 200,
    message: 'System settings retrieved',
    data: { minimum_deposit },
  });
};

// Admin: kuweka minimum deposit mpya.
const updateMinimumDeposit = async (value) => {
  const num = Number(value);
  if (value === undefined || value === null || value === '' || !Number.isFinite(num) || num <= 0) {
    throw new CustomExceptions('Minimum deposit must be a number greater than 0', 400);
  }
  if (num > 100000000) {
    throw new CustomExceptions('Minimum deposit is too large', 400);
  }
  const rounded = Math.round(num * 100) / 100;
  await writeSetting(MINIMUM_DEPOSIT_KEY, rounded);
  return responseBuilder.success({
    status: 200,
    message: `Minimum deposit imewekwa kuwa TSh ${formatMoney(rounded)}`,
    data: { minimum_deposit: rounded },
  });
};

module.exports = {
  MINIMUM_DEPOSIT_KEY,
  DEFAULT_MINIMUM_DEPOSIT,
  getMinimumDeposit,
  assertMinimumDeposit,
  getPublicSettings,
  updateMinimumDeposit,
};
