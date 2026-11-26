const express = require('express');
const controller = require('../controllers/orderController');

const createOrderRoutes = (auth) => {
  const router = express.Router();

  router.use(auth.authenticate);

  router.post('/', controller.create);
  router.get('/', controller.listMine);
  router.get('/:id', controller.getById);

  return router;
};

const createAdminOrderRoutes = (auth) => {
  const router = express.Router();

  router.use(auth.authenticate, auth.requireAdmin);

  router.get('/', controller.listAll);
  router.get('/summary', controller.getSummary);
  router.get('/:id', controller.getById);

  return router;
};

module.exports = { createOrderRoutes, createAdminOrderRoutes };
