const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const env = require('./config/env');
const integratedAuth = require('./middleware/auth');
const disabledAuth = require('./middleware/disabledAuth');
const createProvisionalAuth = require('./middleware/provisionalAuth');
const createStaticFrontend = require('./middleware/staticFrontend');
const createRoutes = require('./routes');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const createCors = (origins) =>
  cors({
    origin: origins.includes('*') ? true : origins,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
    maxAge: 600,
  });

const createHelmet = () =>
  helmet({
    contentSecurityPolicy: {
      useDefaults: true,
      directives: {
        'img-src': ["'self'", 'data:', 'https:'],
        'upgrade-insecure-requests': null,
      },
    },
  });

const createApp = ({
  auth,
  authMode = 'integrated',
  authConfig = env.auth,
  corsOrigins = env.corsOrigins,
  serveFrontend = env.frontend.serve,
  frontendRoot = env.frontend.root,
} = {}) => {
  const app = express();
  const provisionalAuth = authMode === 'provisional' ? createProvisionalAuth(authConfig) : null;
  const activeAuth = auth || provisionalAuth || (authMode === 'external' ? disabledAuth : integratedAuth);

  app.use(createHelmet());
  app.use(createCors(corsOrigins));
  if (env.nodeEnv !== 'test') {
    app.use(morgan('dev'));
  }
  app.use(express.json({ limit: '100kb' }));

  app.use(
    '/api',
    createRoutes(activeAuth, {
      provisionalAuth,
      integrated: authMode === 'integrated',
    }),
  );

  if (serveFrontend) {
    app.use(createStaticFrontend(frontendRoot));
  }

  app.use(notFound);
  app.use(errorHandler);

  return app;
};

module.exports = createApp;
