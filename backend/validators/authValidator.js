const { requireBody, createCollector, readString } = require('../utils/validation');

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const MIN_PASSWORD = 8;
const MAX_PASSWORD = 72;

const readEmail = (collector, body) => {
  const email = readString(collector, body, 'email', { required: true, max: 255 });
  if (email === undefined) return undefined;
  if (!EMAIL_PATTERN.test(email)) {
    collector.add('email', 'E-mail inválido.');
    return undefined;
  }
  return email.toLowerCase();
};

const validateRegister = (body) => {
  requireBody(body);
  const collector = createCollector();
  const name = readString(collector, body, 'name', { required: true, max: 120 });
  const email = readEmail(collector, body);

  let password;
  if (body.password === undefined || body.password === null) {
    collector.add('password', 'Campo obrigatório.');
  } else if (typeof body.password !== 'string') {
    collector.add('password', 'Deve ser um texto.');
  } else if (body.password.length < MIN_PASSWORD) {
    collector.add('password', `Deve ter no mínimo ${MIN_PASSWORD} caracteres.`);
  } else if (Buffer.byteLength(body.password, 'utf8') > MAX_PASSWORD) {
    collector.add('password', `Deve ter no máximo ${MAX_PASSWORD} bytes.`);
  } else {
    password = body.password;
  }

  collector.finish();
  return { name, email, password };
};

const validateLogin = (body) => {
  requireBody(body);
  const collector = createCollector();
  const email = readString(collector, body, 'email', { required: true, max: 255 });

  let password;
  if (typeof body.password !== 'string' || body.password.length === 0) {
    collector.add('password', 'Campo obrigatório.');
  } else {
    password = body.password;
  }

  collector.finish();
  return { email: email && email.toLowerCase(), password };
};

module.exports = { validateRegister, validateLogin };
