const express = require('express');
const controller = require('../controllers/authController');

const createAuthRoutes = (auth) => {
  const router = express.Router();

  router.post('/register', controller.register);
  router.post('/login', controller.login);
  router.get('/me', auth.authenticate, controller.me);

  return router;
};

module.exports = createAuthRoutes;
