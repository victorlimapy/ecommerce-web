const express = require('express');
const cors = require('cors');
const helmet = require('helmet');
const morgan = require('morgan');
const env = require('./config/env');
const defaultAuth = require('./middleware/auth');
const createRoutes = require('./routes');
const { notFound, errorHandler } = require('./middleware/errorHandler');

const createApp = ({ auth = defaultAuth } = {}) => {
  const app = express();

  app.use(helmet());
  app.use(cors({ origin: env.corsOrigins.includes('*') ? true : env.corsOrigins }));
  if (env.nodeEnv !== 'test') {
    app.use(morgan('dev'));
  }
  app.use(express.json({ limit: '100kb' }));

  app.use('/api', createRoutes(auth));

  app.use(notFound);
  app.use(errorHandler);

  return app;
};

module.exports = createApp;
