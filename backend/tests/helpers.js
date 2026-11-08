const fs = require('fs');
const path = require('path');
const dotenv = require('dotenv');
const { Client } = require('pg');

dotenv.config({ path: path.join(__dirname, '..', '.env') });

const baseName = process.env.DB_NAME || 'ecommerce';
const testDbName = process.env.TEST_DB_NAME || `${baseName}_test`;

if (!/^[a-z0-9_]+$/.test(testDbName)) {
  throw new Error('TEST_DB_NAME deve conter apenas letras minúsculas, números e underscore.');
}

process.env.NODE_ENV = 'test';
process.env.DB_NAME = testDbName;
process.env.APP_TIMEZONE = 'America/Sao_Paulo';

const env = require('../config/env');
const db = require('../config/database');
const createApp = require('../app');
const AppError = require('../utils/AppError');
const realAuth = require('../middleware/auth');

const ensureTestDatabase = async () => {
  const admin = new Client({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    database: 'postgres',
  });
  await admin.connect();
  try {
    const exists = await admin.query('SELECT 1 FROM pg_database WHERE datname = $1', [testDbName]);
    if (exists.rows.length === 0) {
      await admin.query(`CREATE DATABASE ${testDbName}`);
    }
  } finally {
    await admin.end();
  }
};

const resetDatabase = async () => {
  await ensureTestDatabase();
  const root = path.join(__dirname, '..', '..', 'database');
  const schema = fs.readFileSync(path.join(root, 'schema.sql'), 'utf8');
  const seed = fs.readFileSync(path.join(root, 'seed.sql'), 'utf8');
  await db.pool.query(schema);
  await db.pool.query(seed);
};

const loadUserIds = async () => {
  const { rows } = await db.query('SELECT id, role FROM users');
  const ids = {};
  for (const row of rows) ids[row.role] = row.id;
  return ids;
};

const createAuthStub = (userIds) => ({
  authenticate(req, res, next) {
    const role = req.get('x-test-role');
    if (!role) return next(new AppError(401, 'Autenticação necessária.'));
    req.user = { id: userIds[role], role };
    return next();
  },
  requireAdmin: realAuth.requireAdmin,
});

const startServer = (auth) =>
  new Promise((resolve) => {
    const server = createApp(auth ? { auth } : {}).listen(0, () => {
      const { port } = server.address();
      resolve({
        baseUrl: `http://127.0.0.1:${port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });

const createClient = (baseUrl) => async (method, url, { role, body } = {}) => {
  const headers = {};
  if (role) headers['x-test-role'] = role;
  if (body !== undefined) headers['Content-Type'] = 'application/json';

  const response = await fetch(`${baseUrl}${url}`, {
    method,
    headers,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
};

const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const waitForLockWaiters = async (count, timeoutMs = 5000) => {
  const deadline = Date.now() + timeoutMs;
  let waiting = 0;
  while (Date.now() < deadline) {
    const { rows } = await db.query(
      `SELECT COUNT(*)::int AS waiting
       FROM pg_stat_activity
       WHERE datname = current_database() AND wait_event_type = 'Lock'`,
    );
    waiting = rows[0].waiting;
    if (waiting >= count) return;
    await pause(20);
  }
  throw new Error(`Esperava ${count} transação(ões) aguardando bloqueio, mas há ${waiting}.`);
};

module.exports = {
  db,
  resetDatabase,
  loadUserIds,
  createAuthStub,
  startServer,
  createClient,
  waitForLockWaiters,
  pause,
};
