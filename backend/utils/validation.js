const AppError = require('./AppError');

const MAX_INTEGER = 2147483647;

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);

const requireBody = (body) => {
  if (!isObject(body)) {
    throw new AppError(400, 'O corpo da requisição deve ser um objeto JSON.');
  }
  return body;
};

const parseIdParam = (raw, field = 'id') => {
  const valid = typeof raw === 'string' && /^[1-9]\d{0,9}$/.test(raw) && Number(raw) <= MAX_INTEGER;
  if (!valid) {
    throw new AppError(400, 'Identificador inválido.', [
      { field, message: 'Deve ser um número inteiro positivo.' },
    ]);
  }
  return Number(raw);
};

const createCollector = () => {
  const errors = [];
  return {
    add(field, message) {
      errors.push({ field, message });
    },
    finish() {
      if (errors.length > 0) {
        throw new AppError(400, 'Dados inválidos.', errors);
      }
    },
  };
};

const readString = (collector, source, field, { required = false, max, min = 1 }) => {
  const value = source[field];
  if (value === undefined || value === null) {
    if (required) collector.add(field, 'Campo obrigatório.');
    return undefined;
  }
  if (typeof value !== 'string') {
    collector.add(field, 'Deve ser um texto.');
    return undefined;
  }
  const trimmed = value.trim();
  if (trimmed.length < min) {
    collector.add(field, 'Não pode ser vazio.');
    return undefined;
  }
  if (trimmed.length > max) {
    collector.add(field, `Deve ter no máximo ${max} caracteres.`);
    return undefined;
  }
  return trimmed;
};

const readInteger = (collector, source, field, { required = false, min = 0, max = MAX_INTEGER }) => {
  const value = source[field];
  if (value === undefined || value === null) {
    if (required) collector.add(field, 'Campo obrigatório.');
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isInteger(value)) {
    collector.add(field, 'Deve ser um número inteiro.');
    return undefined;
  }
  if (value < min) {
    collector.add(field, `Deve ser maior ou igual a ${min}.`);
    return undefined;
  }
  if (value > max) {
    collector.add(field, `Deve ser menor ou igual a ${max}.`);
    return undefined;
  }
  return value;
};

const readBoolean = (collector, source, field, { required = false }) => {
  const value = source[field];
  if (value === undefined || value === null) {
    if (required) collector.add(field, 'Campo obrigatório.');
    return undefined;
  }
  if (typeof value !== 'boolean') {
    collector.add(field, 'Deve ser verdadeiro ou falso.');
    return undefined;
  }
  return value;
};

const readMoney = (collector, source, field, { required = false, max = 99999999.99 }) => {
  const value = source[field];
  if (value === undefined || value === null) {
    if (required) collector.add(field, 'Campo obrigatório.');
    return undefined;
  }
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    collector.add(field, 'Deve ser um número.');
    return undefined;
  }
  if (value < 0) {
    collector.add(field, 'Não pode ser negativo.');
    return undefined;
  }
  const cents = Math.round(value * 100);
  if (Math.abs(cents - value * 100) > 1e-6) {
    collector.add(field, 'Deve ter no máximo 2 casas decimais.');
    return undefined;
  }
  if (value > max) {
    collector.add(field, `Deve ser menor ou igual a ${max}.`);
    return undefined;
  }
  return cents / 100;
};

const parseQueryInteger = (collector, raw, field, { min = 1, max = MAX_INTEGER }) => {
  if (raw === undefined || raw === '') return undefined;
  const valid = typeof raw === 'string' && /^\d{1,10}$/.test(raw);
  const value = valid ? Number(raw) : NaN;
  if (!valid || value < min || value > max) {
    collector.add(field, `Deve ser um inteiro entre ${min} e ${max}.`);
    return undefined;
  }
  return value;
};

const parseQueryBoolean = (raw) => raw === 'true';

const escapeLike = (text) => text.replace(/[\\%_]/g, '\\$&');

module.exports = {
  isObject,
  requireBody,
  parseIdParam,
  createCollector,
  readString,
  readInteger,
  readBoolean,
  readMoney,
  parseQueryInteger,
  parseQueryBoolean,
  escapeLike,
};
