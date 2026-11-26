const jwt = require('jsonwebtoken');
const AppError = require('../utils/AppError');
const db = require('../config/database');
const { requireAdmin } = require('./auth');

const ALGORITHM = 'HS256';

const readBearerToken = (req) => {
  const header = req.get('authorization') || '';
  const [scheme, token] = header.split(' ');
  return scheme && scheme.toLowerCase() === 'bearer' && token ? token : null;
};

const createProvisionalAuth = ({ secret, tokenTtl }) => {
  const issueToken = (user) =>
    jwt.sign({ name: user.name, email: user.email, role: user.role }, secret, {
      algorithm: ALGORITHM,
      expiresIn: tokenTtl,
      subject: String(user.id),
    });

  const authenticate = async (req, res, next) => {
    const token = readBearerToken(req);
    if (!token) return next(new AppError(401, 'Autenticação necessária.'));

    let payload;
    try {
      payload = jwt.verify(token, secret, { algorithms: [ALGORITHM] });
    } catch (error) {
      const message = error.name === 'TokenExpiredError' ? 'Sessão expirada.' : 'Token inválido.';
      return next(new AppError(401, message));
    }

    const { rows } = await db.query('SELECT id, name, email, role FROM users WHERE id = $1', [
      Number(payload.sub),
    ]);
    if (rows.length === 0) return next(new AppError(401, 'Usuário não encontrado.'));

    req.user = rows[0];
    return next();
  };

  return { authenticate, requireAdmin, issueToken };
};

module.exports = createProvisionalAuth;
