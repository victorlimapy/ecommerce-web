const express = require('express');
const db = require('../config/database');
const createProductRoutes = require('./productRoutes');
const createCategoryRoutes = require('./categoryRoutes');
const createStockRoutes = require('./stockRoutes');
const createExtensions = require('./extensions');

const createRoutes = (auth, { provisionalAuth = null, integrated = false } = {}) => {
  const router = express.Router();

  router.get('/health', async (req, res) => {
    await db.query('SELECT 1');
    res.json({ status: 'ok', database: 'up' });
  });

  router.use('/products', createProductRoutes(auth));
  router.use('/categories', createCategoryRoutes(auth));
  router.use('/stock', createStockRoutes(auth));

  for (const extension of createExtensions({ auth, provisionalAuth, integrated })) {
    router.use(extension.path, extension.router);
  }

  return router;
};

module.exports = createRoutes;
