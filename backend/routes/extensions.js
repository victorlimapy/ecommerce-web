const createProvisionalAuthRoutes = require('./provisionalAuthRoutes');
const createAuthRoutes = require('./authRoutes');
const { createOrderRoutes, createAdminOrderRoutes } = require('./orderRoutes');

const createExtensions = ({ auth, provisionalAuth, integrated = false }) => {
  const extensions = [];

  if (provisionalAuth) {
    extensions.push({ path: '/auth', router: createProvisionalAuthRoutes(provisionalAuth) });
    return extensions;
  }

  if (integrated) {
    extensions.push({ path: '/auth', router: createAuthRoutes(auth) });
    extensions.push({ path: '/orders', router: createOrderRoutes(auth) });
    extensions.push({ path: '/admin/orders', router: createAdminOrderRoutes(auth) });
  }

  return extensions;
};

module.exports = createExtensions;
