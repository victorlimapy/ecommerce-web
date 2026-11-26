const AppError = require('../utils/AppError');

const authenticate = (req, res, next) => {
  next(new AppError(401, 'Autenticação ainda não integrada. Aguardando a implementação da Pessoa 2.'));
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
