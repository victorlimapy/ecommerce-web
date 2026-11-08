const path = require('path');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const toInteger = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) ? parsed : fallback;
};

const env = {
  nodeEnv: process.env.NODE_ENV || 'development',
  port: toInteger(process.env.PORT, 3000),
  db: {
    host: process.env.DB_HOST || 'localhost',
    port: toInteger(process.env.DB_PORT, 5432),
    user: process.env.DB_USER || 'postgres',
    password: process.env.DB_PASSWORD || undefined,
    database: process.env.DB_NAME || 'ecommerce',
  },
  lowStockThreshold: toInteger(process.env.LOW_STOCK_THRESHOLD, 5),
  appTimezone: (process.env.APP_TIMEZONE || 'America/Sao_Paulo').trim(),
  corsOrigins: (process.env.CORS_ORIGIN || '*')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean),
};

module.exports = env;
