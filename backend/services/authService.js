const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const db = require('../config/database');
const env = require('../config/env');
const AppError = require('../utils/AppError');

const BCRYPT_COST = 10;
const PUBLIC_COLUMNS = 'id, name, email, role, created_at';

const DUMMY_HASH = bcrypt.hashSync('senha-inexistente', BCRYPT_COST);

const signToken = (user) =>
  jwt.sign({ role: user.role }, env.jwt.secret, {
    algorithm: 'HS256',
    subject: String(user.id),
    expiresIn: env.jwt.expiresIn,
  });

async function register({ name, email, password }) {
  const passwordHash = await bcrypt.hash(password, BCRYPT_COST);
  const { rows } = await db.query(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ($1, $2, $3, 'client')
     RETURNING ${PUBLIC_COLUMNS}`,
    [name, email, passwordHash],
  );
  const user = rows[0];
  return { token: signToken(user), user };
}

async function login({ email, password }) {
  const { rows } = await db.query(
    'SELECT id, name, email, role, created_at, password_hash FROM users WHERE lower(email) = $1',
    [email],
  );
  const found = rows[0];
  const matches = await bcrypt.compare(password, found ? found.password_hash : DUMMY_HASH);
  if (!found || !matches) {
    throw new AppError(401, 'E-mail ou senha inválidos.');
  }

  const { password_hash: _omit, ...user } = found;
  return { token: signToken(user), user };
}

module.exports = { register, login };
