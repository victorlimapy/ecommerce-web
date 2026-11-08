const express = require('express');
const controller = require('../controllers/stockController');

const createStockRoutes = (auth) => {
  const router = express.Router();

  router.use(auth.authenticate, auth.requireAdmin);

  router.get('/', controller.listBalances);
  router.get('/summary', controller.getSummary);
  router.get('/movements', controller.listMovements);
  router.post('/entries', controller.createEntry);
  router.post('/exits', controller.createExit);
  router.post('/adjustments', controller.createAdjustment);

  return router;
};

module.exports = createStockRoutes;
