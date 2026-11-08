const AppError = require('../utils/AppError');

const UNIQUE_MESSAGES = {
  uq_products_code: 'Já existe um produto com este código.',
  uq_categories_name: 'Já existe uma categoria com este nome.',
  uq_users_email: 'Já existe um usuário com este e-mail.',
  uq_order_items_order_product: 'Este produto já foi incluído neste pedido.',
};

const CONNECTION_CODES = new Set(['ECONNREFUSED', 'ENOTFOUND', 'ETIMEDOUT', 'ECONNRESET']);
const CONNECTION_SQLSTATES = new Set([
  '08000',
  '08001',
  '08003',
  '08004',
  '08006',
  '08007',
  '57P01',
  '57P02',
  '57P03',
]);

const notFound = (req, res, next) => {
  next(new AppError(404, `Rota não encontrada: ${req.method} ${req.originalUrl}`));
};

const translateError = (error) => {
  if (error instanceof AppError) return error;

  if (error.type === 'entity.parse.failed') {
    return new AppError(400, 'JSON inválido no corpo da requisição.');
  }
  if (error.type === 'entity.too.large') {
    return new AppError(413, 'Corpo da requisição grande demais.');
  }

  if (error.code === '23505') {
    return new AppError(409, UNIQUE_MESSAGES[error.constraint] || 'Registro duplicado.');
  }
  if (error.code === '23503') {
    return new AppError(409, 'Operação viola um relacionamento com outro registro.');
  }
  if (error.code === '23514' || error.code === '23502') {
    return new AppError(422, 'Os dados violam uma regra de integridade do banco.');
  }
  if (error.code === '22P02' || error.code === '22003') {
    return new AppError(400, 'Valor inválido para o tipo de dado esperado.');
  }

  const connectionFailure =
    CONNECTION_CODES.has(error.code) ||
    CONNECTION_SQLSTATES.has(error.code) ||
    (error.errors && error.errors.some((inner) => CONNECTION_CODES.has(inner.code)));
  if (connectionFailure) {
    return new AppError(503, 'Banco de dados indisponível. Tente novamente em instantes.');
  }

  return null;
};

const errorHandler = (error, req, res, next) => {
  if (res.headersSent) return next(error);

  const translated = translateError(error);
  if (!translated) {
    console.error('Erro não tratado:', error);
    return res.status(500).json({ message: 'Erro interno do servidor.' });
  }

  const body = { message: translated.message };
  if (translated.details) body.errors = translated.details;
  return res.status(translated.statusCode).json(body);
};

module.exports = { notFound, errorHandler };
