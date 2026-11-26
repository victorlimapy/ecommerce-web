const path = require('path');
const crypto = require('crypto');
const dotenv = require('dotenv');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const AUTH_MODES = ['integrated', 'external', 'provisional'];
const MIN_SECRET_LENGTH = 16;

const toInteger = (value, fallback) => {
  const parsed = Number.parseInt(value, 10);
  return Number.isInteger(parsed) ? parsed : fallback;
};

const toNumber = (value, fallback) => {
  const parsed = Number(value);
  return value !== undefined && value !== '' && Number.isFinite(parsed) ? parsed : fallback;
};

const toBoolean = (value, fallback) => {
  if (value === undefined || value === '') return fallback;
  return !['false', '0', 'no', 'off'].includes(String(value).trim().toLowerCase());
};

const nodeEnv = process.env.NODE_ENV || 'development';
const authMode = (process.env.AUTH_MODE || 'integrated').trim().toLowerCase();
const configuredSecret = (process.env.JWT_SECRET || process.env.AUTH_TOKEN_SECRET || '').trim();

const problems = [];
if (!AUTH_MODES.includes(authMode)) {
  problems.push(`AUTH_MODE inválido: "${authMode}". Use ${AUTH_MODES.join(' ou ')}.`);
}
if (authMode === 'provisional' && nodeEnv === 'production') {
  problems.push('AUTH_MODE=provisional não pode ser usado com NODE_ENV=production.');
}
if (configuredSecret && configuredSecret.length < MIN_SECRET_LENGTH) {
  const variable = process.env.JWT_SECRET ? 'JWT_SECRET' : 'AUTH_TOKEN_SECRET';
  problems.push(`${variable} deve ter pelo menos ${MIN_SECRET_LENGTH} caracteres.`);
}
if (nodeEnv === 'production' && !configuredSecret) {
  problems.push('JWT_SECRET é obrigatório em produção.');
}

const env = {
  nodeEnv,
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
  discount: {
    minSubtotal: toNumber(process.env.DISCOUNT_MIN_SUBTOTAL, 300),
    percent: toNumber(process.env.DISCOUNT_PERCENT, 10),
  },
  auth: {
    mode: authMode,
    secret: configuredSecret || crypto.randomBytes(32).toString('hex'),
    secretGenerated: !configuredSecret,
    tokenTtl: (process.env.JWT_EXPIRES_IN || process.env.AUTH_TOKEN_TTL || '8h').trim(),
  },
  jwt: {
    secret: configuredSecret || undefined,
    expiresIn: (process.env.JWT_EXPIRES_IN || process.env.AUTH_TOKEN_TTL || '8h').trim(),
  },
  frontend: {
    serve: toBoolean(process.env.SERVE_FRONTEND, true),
    root: path.resolve(__dirname, '..', '..'),
  },
  problems,
};

env.jwt.secret = env.auth.secret;

module.exports = env;
