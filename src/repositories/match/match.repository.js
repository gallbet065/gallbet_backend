// repositories/match/match.repository.js 

const { Op } = require('sequelize');
const { Match } = require('../../models');

const getTodayDateString = () => {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: process.env.FOOTBALL_API_TIME_ZONE || 'Africa/Nairobi',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit'
  }).formatToParts(new Date());
  const value = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  return `${value.year}-${value.month}-${value.day}`;
};

const createMatch = async (matchData, transaction = null) => {
  return await Match.create(matchData, { transaction });
};
// ============ NEW: BULK CREATE ============
const bulkCreateMatches = async (matchesData, transaction = null) => {
  return await Match.bulkCreate(matchesData, { transaction });
};

const findMatchById = async (id) => {
  return await Match.findByPk(id);
};

const findMatchesByIds = async (ids) => {
  return await Match.findAll({
    where: { id: ids }
  });
};

const findMatchByCode = async (matchCode) => {
  return await Match.findOne({
    where: { match_code: matchCode }
  });
};

const findUpcomingMatches = async () => {
  const today = getTodayDateString();
  return await Match.findAll({
    where: {
      status: 'UPCOMING',
      date: { [Op.gte]: today }
    },
    // `predetermined_script` ni kubwa sana; list ya upcoming haihitaji.
    // Detail page (/match/:id) inaileta ikiwa needed.
    attributes: { exclude: ['predetermined_script'] },
    order: [['date', 'ASC'], ['time', 'ASC']]
  });
};

const findLiveMatches = async () => {
  return await Match.findAll({
    where: { status: 'LIVE' },
    order: [['date', 'ASC'], ['time', 'ASC']]
  });
};

const findAllMatchesAdmin = async ({ status, search, source, limit = 200, offset = 0 } = {}) => {
  const where = {};
  if (status) where.status = status;
  if (source) where.source = source;
  if (search && String(search).trim()) {
    const q = `%${String(search).trim()}%`;
    where[Op.or] = [
      { home_team: { [Op.like]: q } },
      { away_team: { [Op.like]: q } },
      { league: { [Op.like]: q } },
      { match_code: { [Op.like]: q } }
    ];
  }

  return await Match.findAndCountAll({
    where,
    attributes: { exclude: ['predetermined_script'] },
    order: [['createdAt', 'DESC'], ['date', 'ASC'], ['time', 'ASC']],
    limit: Math.min(500, Math.max(1, parseInt(limit, 10) || 200)),
    offset: Math.max(0, parseInt(offset, 10) || 0)
  });
};

const updateMatch = async (id, updateData, transaction = null) => {
  const match = await Match.findByPk(id, { transaction });
  if (!match) return null;
  await match.update(updateData, { transaction });
  return match;
};

const deleteMatch = async (id, transaction = null) => {
  const match = await Match.findByPk(id, { transaction });
  if (!match) return null;
  await match.destroy({ transaction });
  return match;
};

const updateMatchStatus = async (id, status, transaction = null) => {
  const match = await Match.findByPk(id, { transaction });
  if (!match) return null;
  await match.update({ status }, { transaction });
  return match;
};

const updateMatchCurrentScore = async (id, currentScore, transaction = null) => {
  const [updatedRows] = await Match.update(
    { current_score: currentScore },
    { where: { id }, transaction }
  );
  return updatedRows > 0;
};

module.exports = {
  createMatch,
  bulkCreateMatches,
  findMatchById,
  findMatchesByIds,
  findMatchByCode,
  findUpcomingMatches,
  findLiveMatches,
  findAllMatchesAdmin,
  updateMatch,
  deleteMatch,
  updateMatchStatus,
  updateMatchCurrentScore
};