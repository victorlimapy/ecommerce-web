const path = require('path');
const express = require('express');

const MOUNTS = [
  { urlPath: '/storefront', directory: 'storefront' },
  { urlPath: '/admin-panel', directory: 'admin-panel' },
  { urlPath: '/shared', directory: 'shared' },
];

const createStaticFrontend = (root) => {
  const router = express.Router();

  router.get('/', (req, res) => res.redirect('/storefront/'));
  router.get('/admin', (req, res) => res.redirect('/admin-panel/'));

  for (const { urlPath, directory } of MOUNTS) {
    router.use(urlPath, express.static(path.join(root, directory), { dotfiles: 'ignore' }));
  }

  return router;
};

module.exports = createStaticFrontend;
