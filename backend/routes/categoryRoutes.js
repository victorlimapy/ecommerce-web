const express = require('express');
const controller = require('../controllers/categoryController');
const adminWhenRequested = require('../middleware/adminWhenRequested');

const createCategoryRoutes = (auth) => {
  const router = express.Router();
  const adminOnly = [auth.authenticate, auth.requireAdmin];

  router.get('/', adminWhenRequested(auth), controller.list);
  router.get('/:id', adminWhenRequested(auth), controller.getById);
  router.post('/', ...adminOnly, controller.create);
  router.put('/:id', ...adminOnly, controller.update);
  router.delete('/:id', ...adminOnly, controller.remove);

  return router;
};

module.exports = createCategoryRoutes;
