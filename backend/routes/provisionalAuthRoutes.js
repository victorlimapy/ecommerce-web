const crypto = require('crypto');
const express = require('express');
const bcrypt = require('bcryptjs');
const db = require('../config/database');
const AppError = require('../utils/AppError');
const { requireBody, createCollector, readString } = require('../utils/validation');

const INVALID_CREDENTIALS = 'E-mail ou senha incorretos.';
const DUMMY_HASH = bcrypt.hashSync(crypto.randomUUID(), 10);

const validateLogin = (body) => {
  const data = requireBody(body);
  const collector = createCollector();
  const email = readString(collector, data, 'email', { required: true, max: 255 });
  if (typeof data.password !== 'string' || data.password === '') {
    collector.add('password', 'Campo obrigatório.');
  } else if (data.password.length > 200) {
    collector.add('password', 'Deve ter no máximo 200 caracteres.');
  }
  collector.finish();
  return { email: email.toLowerCase(), password: data.password };
};

const publicUser = (user) => ({ id: user.id, name: user.name, email: user.email, role: user.role });

const createProvisionalAuthRoutes = (auth) => {
  const router = express.Router();

  router.post('/login', async (req, res) => {
    const { email, password } = validateLogin(req.body);
    const { rows } = await db.query(
      'SELECT id, name, email, role, password_hash FROM users WHERE lower(email) = $1',
      [email],
    );
    const user = rows[0];
    const matches = await bcrypt.compare(password, user ? user.password_hash : DUMMY_HASH);
    if (!user || !matches) throw new AppError(401, INVALID_CREDENTIALS);

    res.json({ token: auth.issueToken(user), user: publicUser(user) });
  });

  router.get('/me', auth.authenticate, (req, res) => {
    res.json({ user: publicUser(req.user) });
  });

  return router;
};

module.exports = createProvisionalAuthRoutes;
