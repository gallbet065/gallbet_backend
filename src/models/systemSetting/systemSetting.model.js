const { DataTypes } = require('sequelize');
const sequelize = require('../../config/database');

const SystemSetting = sequelize.define(
  'SystemSetting',
  {
    id: {
      type: DataTypes.UUID,
      defaultValue: DataTypes.UUIDV4,
      primaryKey: true,
      allowNull: false,
    },
    key: {
      type: DataTypes.STRING(100),
      allowNull: false,
      unique: true,
    },
    value: {
      type: DataTypes.TEXT,
      allowNull: true,
    },
  },
  {
    tableName: 'system_settings',
    timestamps: true,
    indexes: [{ unique: true, fields: ['key'] }],
  }
);

module.exports = SystemSetting;
