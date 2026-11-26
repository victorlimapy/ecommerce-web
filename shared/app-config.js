(function (global) {
  const BACKEND_ORIGIN = 'http://localhost:3000';

  const backend = new URL(BACKEND_ORIGIN);
  const servedByBackend =
    global.location.protocol === backend.protocol && global.location.port === backend.port;

  global.APP_CONFIG = Object.freeze({
    backendOrigin: BACKEND_ORIGIN,
    apiUrl: (servedByBackend ? '' : BACKEND_ORIGIN) + '/api',
    timezone: 'America/Sao_Paulo',
    session: Object.freeze({
      tokenKey: 'ecommerce_token',
      userKey: 'ecommerce_user',
    }),
    cartKey: 'novastore_carrinho',
  });
})(window);
