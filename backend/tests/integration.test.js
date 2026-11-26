const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { db, resetDatabase } = require('./helpers');
const createApp = require('../app');

const SECRET = 'segredo-de-teste-com-mais-de-16-caracteres';
const ADMIN = { email: 'admin@loja.com', password: 'Admin@123' };
const CLIENT = { email: 'cliente@loja.com', password: 'Cliente@123' };

const listen = (app) =>
  new Promise((resolve) => {
    const server = app.listen(0, () => {
      resolve({
        baseUrl: `http://127.0.0.1:${server.address().port}`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });

const request = async (baseUrl, method, url, { token, body, headers = {} } = {}) => {
  const finalHeaders = { ...headers };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  if (body !== undefined) finalHeaders['Content-Type'] = 'application/json';
  const response = await fetch(`${baseUrl}${url}`, {
    method,
    headers: finalHeaders,
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'manual',
  });
  const text = await response.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch (error) {
    json = null;
  }
  return { status: response.status, headers: response.headers, text, body: json };
};

let provisional;
let external;
let restricted;
let noFrontend;

before(async () => {
  await resetDatabase();
  provisional = await listen(
    createApp({ authMode: 'provisional', authConfig: { secret: SECRET, tokenTtl: '1h' } }),
  );
  external = await listen(createApp({ authMode: 'external', corsOrigins: ['*'] }));
  restricted = await listen(createApp({ authMode: 'external', corsOrigins: ['http://localhost:5500'] }));
  noFrontend = await listen(createApp({ authMode: 'external', serveFrontend: false }));
});

after(async () => {
  await Promise.all([provisional.close(), external.close(), restricted.close(), noFrontend.close()]);
  await db.pool.end();
});

describe('Login provisório (AUTH_MODE=provisional)', () => {
  it('administrador recebe token e dados públicos do usuário', async () => {
    const res = await request(provisional.baseUrl, 'POST', '/api/auth/login', { body: ADMIN });
    assert.equal(res.status, 200);
    assert.equal(typeof res.body.token, 'string');
    assert.deepEqual(Object.keys(res.body.user).sort(), ['email', 'id', 'name', 'role']);
    assert.equal(res.body.user.role, 'admin');
    assert.ok(!res.text.includes('password_hash'));
  });

  it('e-mail é aceito sem diferenciar maiúsculas', async () => {
    const res = await request(provisional.baseUrl, 'POST', '/api/auth/login', {
      body: { email: '  ADMIN@Loja.com ', password: ADMIN.password },
    });
    assert.equal(res.status, 200);
  });

  it('senha errada e e-mail inexistente respondem 401 com a mesma mensagem', async () => {
    const wrongPassword = await request(provisional.baseUrl, 'POST', '/api/auth/login', {
      body: { email: ADMIN.email, password: 'errada' },
    });
    const unknownUser = await request(provisional.baseUrl, 'POST', '/api/auth/login', {
      body: { email: 'ninguem@loja.com', password: 'qualquer' },
    });
    assert.equal(wrongPassword.status, 401);
    assert.equal(unknownUser.status, 401);
    assert.equal(wrongPassword.body.message, unknownUser.body.message);
  });

  it('corpo inválido responde 400 com detalhes por campo', async () => {
    const res = await request(provisional.baseUrl, 'POST', '/api/auth/login', {
      body: { email: '', password: 123 },
    });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.errors.map((item) => item.field).sort(), ['email', 'password']);
  });

  it('token do administrador libera rotas administrativas', async () => {
    const login = await request(provisional.baseUrl, 'POST', '/api/auth/login', { body: ADMIN });
    const summary = await request(provisional.baseUrl, 'GET', '/api/stock/summary', { token: login.body.token });
    const inactive = await request(provisional.baseUrl, 'GET', '/api/products?include_inactive=true', {
      token: login.body.token,
    });
    assert.equal(summary.status, 200);
    assert.equal(inactive.status, 200);
  });

  it('token de cliente recebe 403 nas rotas administrativas', async () => {
    const login = await request(provisional.baseUrl, 'POST', '/api/auth/login', { body: CLIENT });
    assert.equal(login.status, 200);
    const res = await request(provisional.baseUrl, 'GET', '/api/stock/summary', { token: login.body.token });
    assert.equal(res.status, 403);
  });

  it('sem token, com token adulterado, expirado ou assinado por outro segredo: 401', async () => {
    const login = await request(provisional.baseUrl, 'POST', '/api/auth/login', { body: ADMIN });
    const tampered = `${login.body.token.slice(0, -2)}xx`;
    const expired = jwt.sign({ role: 'admin' }, SECRET, { subject: String(login.body.user.id), expiresIn: -10 });
    const foreign = jwt.sign({ role: 'admin' }, 'outro-segredo-qualquer-123', { subject: String(login.body.user.id) });
    const none = jwt.sign({ role: 'admin' }, SECRET, { algorithm: 'HS256', subject: '999999' });

    for (const token of [undefined, tampered, expired, foreign, none]) {
      const res = await request(provisional.baseUrl, 'GET', '/api/stock/summary', { token });
      assert.equal(res.status, 401);
    }
  });

  it('o papel vem do banco, não do token: token com role admin de um cliente continua 403', async () => {
    const login = await request(provisional.baseUrl, 'POST', '/api/auth/login', { body: CLIENT });
    const forged = jwt.sign({ role: 'admin' }, SECRET, { subject: String(login.body.user.id) });
    const res = await request(provisional.baseUrl, 'GET', '/api/stock/summary', { token: forged });
    assert.equal(res.status, 403);
  });

  it('GET /api/auth/me devolve o usuário do token', async () => {
    const login = await request(provisional.baseUrl, 'POST', '/api/auth/login', { body: ADMIN });
    const res = await request(provisional.baseUrl, 'GET', '/api/auth/me', { token: login.body.token });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.email, ADMIN.email);
  });

  it('consultas públicas continuam funcionando sem token', async () => {
    const res = await request(provisional.baseUrl, 'GET', '/api/products');
    assert.equal(res.status, 200);
    assert.ok(Array.isArray(res.body));
  });
});

describe('Modo externo (AUTH_MODE=external)', () => {
  it('não expõe /api/auth e mantém o 401 provisório da Pessoa 2', async () => {
    const login = await request(external.baseUrl, 'POST', '/api/auth/login', { body: ADMIN });
    assert.equal(login.status, 404);
    const admin = await request(external.baseUrl, 'GET', '/api/stock/summary');
    assert.equal(admin.status, 401);
  });
});

describe('CORS', () => {
  it('com lista de origens, a origem permitida recebe os cabeçalhos no preflight', async () => {
    const res = await request(restricted.baseUrl, 'OPTIONS', '/api/stock/summary', {
      headers: {
        Origin: 'http://localhost:5500',
        'Access-Control-Request-Method': 'GET',
        'Access-Control-Request-Headers': 'authorization,content-type',
      },
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), 'http://localhost:5500');
    assert.match(res.headers.get('access-control-allow-headers'), /Authorization/i);
    assert.match(res.headers.get('access-control-allow-methods'), /PUT/);
  });

  it('origem fora da lista não recebe Access-Control-Allow-Origin', async () => {
    const res = await request(restricted.baseUrl, 'GET', '/api/products', {
      headers: { Origin: 'http://site-malicioso.example' },
    });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), null);
  });

  it('com CORS_ORIGIN=*, qualquer origem é aceita', async () => {
    const res = await request(external.baseUrl, 'GET', '/api/products', {
      headers: { Origin: 'http://localhost:5500' },
    });
    assert.equal(res.headers.get('access-control-allow-origin'), 'http://localhost:5500');
  });
});

describe('Frontends servidos pelo backend', () => {
  it('/ redireciona para a loja e /admin para o painel', async () => {
    const root = await request(external.baseUrl, 'GET', '/');
    const admin = await request(external.baseUrl, 'GET', '/admin');
    assert.equal(root.status, 302);
    assert.equal(root.headers.get('location'), '/storefront/');
    assert.equal(admin.status, 302);
    assert.equal(admin.headers.get('location'), '/admin-panel/');
  });

  it('serve loja, painel e configuração compartilhada', async () => {
    const paths = [
      ['/storefront/', /NovaStore/i],
      ['/storefront/script.js', /APP_CONFIG/],
      ['/admin-panel/', /Painel administrativo/],
      ['/admin-panel/css/admin.css', /./],
      ['/admin-panel/js/api.js', /ApiClient/],
      ['/shared/app-config.js', /apiUrl/],
    ];
    for (const [url, pattern] of paths) {
      const res = await request(external.baseUrl, 'GET', url);
      assert.equal(res.status, 200, url);
      assert.match(res.text, pattern, url);
    }
  });

  it('não expõe backend, banco, docs nem arquivos de ambiente', async () => {
    const blocked = [
      '/backend/.env',
      '/backend/package.json',
      '/database/seed.sql',
      '/docs/CREDENCIAIS_DEMO.md',
      '/.git/config',
      '/storefront/../backend/.env',
      '/storefront/%2e%2e/backend/.env',
    ];
    for (const url of blocked) {
      const res = await request(external.baseUrl, 'GET', url);
      assert.equal(res.status, 404, url);
    }
  });

  it('a política de segurança permite imagens https e remove upgrade-insecure-requests', async () => {
    const res = await request(external.baseUrl, 'GET', '/storefront/');
    const csp = res.headers.get('content-security-policy');
    assert.match(csp, /img-src 'self' data: https:/);
    assert.ok(!csp.includes('upgrade-insecure-requests'));
  });

  it('com SERVE_FRONTEND=false, as páginas respondem 404 e a API segue ativa', async () => {
    const page = await request(noFrontend.baseUrl, 'GET', '/storefront/');
    const api = await request(noFrontend.baseUrl, 'GET', '/api/health');
    assert.equal(page.status, 404);
    assert.equal(api.status, 200);
  });

  it('rota de API inexistente continua em JSON', async () => {
    const res = await request(external.baseUrl, 'GET', '/api/nao-existe');
    assert.equal(res.status, 404);
    assert.ok(res.body.message);
  });
});
