const jwt = require('jsonwebtoken');
const env = require('../config/env');
const db = require('../config/database');
const AppError = require('../utils/AppError');

const extractToken = (req) => {
  const header = req.get('authorization');
  if (!header) return null;
  const [scheme, token, ...rest] = header.trim().split(/\s+/);
  if (!scheme || scheme.toLowerCase() !== 'bearer' || !token || rest.length > 0) return null;
  return token;
};

const authenticate = async (req, res, next) => {
  try {
    const token = extractToken(req);
    if (!token) {
      return next(new AppError(401, 'Autenticação necessária.'));
    }

    let payload;
    try {
      payload = jwt.verify(token, env.jwt.secret, { algorithms: ['HS256'] });
    } catch (error) {
      const message = error.name === 'TokenExpiredError' ? 'Sessão expirada. Faça login novamente.' : 'Token inválido.';
      return next(new AppError(401, message));
    }

    const userId = Number(payload.sub);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      return next(new AppError(401, 'Token inválido.'));
    }

    const { rows } = await db.query('SELECT id, name, email, role FROM users WHERE id = $1', [userId]);
    if (rows.length === 0) {
      return next(new AppError(401, 'Token inválido.'));
    }

    req.user = rows[0];
    return next();
  } catch (error) {
    return next(error);
  }
};

const requireAdmin = (req, res, next) => {
  if (!req.user) {
    return next(new AppError(401, 'Autenticação necessária.'));
  }
  if (req.user.role !== 'admin') {
    return next(new AppError(403, 'Acesso restrito a administradores.'));
  }
  return next();
};

module.exports = { authenticate, requireAdmin };
