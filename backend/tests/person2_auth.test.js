const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const jwt = require('jsonwebtoken');
const { startServer, db, resetDatabase, createBearerClient, loginAs, DEMO } = require('./authClient');
const env = require('../config/env');

let server;
let api;

before(async () => {
  await resetDatabase();
  server = await startServer();
  api = createBearerClient(server.baseUrl);
});

after(async () => {
  await server.close();
  await db.pool.end();
});

const b64 = (object) => Buffer.from(JSON.stringify(object)).toString('base64url');

describe('POST /api/auth/login', () => {
  it('admin e cliente de demonstração entram e recebem token e usuário sem hash', async () => {
    for (const role of ['admin', 'client']) {
      const res = await api('POST', '/api/auth/login', { body: DEMO[role] });
      assert.equal(res.status, 200);
      assert.equal(typeof res.body.token, 'string');
      assert.equal(res.body.user.role, role);
      assert.equal(res.body.user.email, DEMO[role].email);
      assert.equal('password_hash' in res.body.user, false);
      assert.equal('password' in res.body.user, false);
    }
  });

  it('e-mail não diferencia maiúsculas de minúsculas', async () => {
    const res = await api('POST', '/api/auth/login', {
      body: { email: '  ADMIN@Loja.com ', password: DEMO.admin.password },
    });
    assert.equal(res.status, 200);
  });

  it('senha errada e e-mail inexistente dão a mesma resposta 401', async () => {
    const wrongPassword = await api('POST', '/api/auth/login', {
      body: { email: DEMO.admin.email, password: 'errada123' },
    });
    const unknownEmail = await api('POST', '/api/auth/login', {
      body: { email: 'ninguem@loja.com', password: 'qualquer123' },
    });
    assert.equal(wrongPassword.status, 401);
    assert.equal(unknownEmail.status, 401);
    assert.deepEqual(wrongPassword.body, unknownEmail.body);
  });

  it('campos ausentes retornam 400 com detalhes por campo', async () => {
    const res = await api('POST', '/api/auth/login', { body: {} });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.errors.map((e) => e.field).sort(), ['email', 'password']);
  });

  it('JSON inválido retorna 400', async () => {
    const res = await api('POST', '/api/auth/login', { body: '{quebrado' });
    assert.equal(res.status, 400);
  });

  it('o token carrega o id do usuário e expira', async () => {
    const res = await api('POST', '/api/auth/login', { body: DEMO.client });
    const payload = jwt.verify(res.body.token, env.jwt.secret);
    assert.equal(payload.sub, String(res.body.user.id));
    assert.ok(payload.exp > payload.iat);
  });
});

describe('POST /api/auth/register', () => {
  it('cria cliente, devolve token e permite entrar em seguida', async () => {
    const res = await api('POST', '/api/auth/register', {
      body: { name: '  Maria Souza ', email: 'Maria@Exemplo.com', password: 'senhaForte1' },
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.user.role, 'client');
    assert.equal(res.body.user.name, 'Maria Souza');
    assert.equal(res.body.user.email, 'maria@exemplo.com');
    assert.equal('password_hash' in res.body.user, false);

    const login = await api('POST', '/api/auth/login', {
      body: { email: 'maria@exemplo.com', password: 'senhaForte1' },
    });
    assert.equal(login.status, 200);
  });

  it('guarda apenas o hash bcrypt da senha', async () => {
    await api('POST', '/api/auth/register', {
      body: { name: 'Hash Teste', email: 'hash@exemplo.com', password: 'senhaForte1' },
    });
    const { rows } = await db.query("SELECT password_hash FROM users WHERE email = 'hash@exemplo.com'");
    assert.match(rows[0].password_hash, /^\$2[aby]\$10\$/);
    assert.notEqual(rows[0].password_hash, 'senhaForte1');
  });

  it('ignora tentativa de se cadastrar como administrador', async () => {
    const res = await api('POST', '/api/auth/register', {
      body: { name: 'Espertinho', email: 'esperto@exemplo.com', password: 'senhaForte1', role: 'admin' },
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.user.role, 'client');
    const forbidden = await api('GET', '/api/stock/summary', { token: res.body.token });
    assert.equal(forbidden.status, 403);
  });

  it('e-mail duplicado (mesmo com outra caixa) retorna 409', async () => {
    const res = await api('POST', '/api/auth/register', {
      body: { name: 'Outro', email: 'CLIENTE@loja.com', password: 'senhaForte1' },
    });
    assert.equal(res.status, 409);
    assert.equal(res.body.message, 'Já existe um usuário com este e-mail.');
  });

  it('valida nome, e-mail e senha', async () => {
    const res = await api('POST', '/api/auth/register', {
      body: { name: '   ', email: 'sem-arroba', password: 'curta' },
    });
    assert.equal(res.status, 400);
    assert.deepEqual(res.body.errors.map((e) => e.field).sort(), ['email', 'name', 'password']);
  });

  it('rejeita senha maior que 72 bytes (limite do bcrypt)', async () => {
    const res = await api('POST', '/api/auth/register', {
      body: { name: 'Longa', email: 'longa@exemplo.com', password: 'a'.repeat(73) },
    });
    assert.equal(res.status, 400);
  });

  it('corpo que não é objeto retorna 400', async () => {
    const res = await api('POST', '/api/auth/register', { body: '[]' });
    assert.equal(res.status, 400);
  });
});

describe('GET /api/auth/me e verificação do token', () => {
  it('com token válido devolve o usuário', async () => {
    const token = await loginAs(api, 'client');
    const res = await api('GET', '/api/auth/me', { token });
    assert.equal(res.status, 200);
    assert.equal(res.body.user.email, DEMO.client.email);
    assert.equal('password_hash' in res.body.user, false);
  });

  it('sem token, token malformado e esquema errado retornam 401', async () => {
    assert.equal((await api('GET', '/api/auth/me')).status, 401);
    assert.equal((await api('GET', '/api/auth/me', { token: 'lixo' })).status, 401);
    const token = await loginAs(api, 'client');
    const basic = await api('GET', '/api/auth/me', { headers: { Authorization: `Basic ${token}` } });
    assert.equal(basic.status, 401);
  });

  it('token expirado retorna 401 com mensagem de sessão expirada', async () => {
    const expired = jwt.sign({ role: 'admin' }, env.jwt.secret, { subject: '1', expiresIn: -10 });
    const res = await api('GET', '/api/auth/me', { token: expired });
    assert.equal(res.status, 401);
    assert.match(res.body.message, /expirada/i);
  });

  it('token assinado com outro segredo retorna 401', async () => {
    const forged = jwt.sign({ role: 'admin' }, 'outro-segredo', { subject: '1' });
    assert.equal((await api('GET', '/api/auth/me', { token: forged })).status, 401);
  });

  it('token com algoritmo "none" retorna 401', async () => {
    const unsigned = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ sub: '1', role: 'admin' })}.`;
    assert.equal((await api('GET', '/api/auth/me', { token: unsigned })).status, 401);
  });

  it('o perfil vale o que está no banco, não o que o token afirma', async () => {
    const forged = jwt.sign({ role: 'admin' }, env.jwt.secret, { subject: String(await clientId()) });
    const res = await api('GET', '/api/stock/summary', { token: forged });
    assert.equal(res.status, 403);
  });

  it('usuário removido perde o acesso imediatamente', async () => {
    const created = await api('POST', '/api/auth/register', {
      body: { name: 'Temporário', email: 'temp@exemplo.com', password: 'senhaForte1' },
    });
    assert.equal((await api('GET', '/api/auth/me', { token: created.body.token })).status, 200);
    await db.query("DELETE FROM users WHERE email = 'temp@exemplo.com'");
    assert.equal((await api('GET', '/api/auth/me', { token: created.body.token })).status, 401);
  });
});

async function clientId() {
  const { rows } = await db.query("SELECT id FROM users WHERE email = 'cliente@loja.com'");
  return rows[0].id;
}

describe('Autorização nas rotas administrativas da Pessoa 1 (JWT real)', () => {
  it('sem token: 401; cliente: 403; admin: acesso liberado', async () => {
    const admin = await loginAs(api, 'admin');
    const client = await loginAs(api, 'client');

    assert.equal((await api('GET', '/api/stock/summary')).status, 401);
    assert.equal((await api('GET', '/api/stock/summary', { token: client })).status, 403);
    assert.equal((await api('GET', '/api/stock/summary', { token: admin })).status, 200);
  });

  it('include_inactive=true exige admin; consulta pública segue livre', async () => {
    const admin = await loginAs(api, 'admin');
    const client = await loginAs(api, 'client');

    assert.equal((await api('GET', '/api/products')).status, 200);
    assert.equal((await api('GET', '/api/products?include_inactive=true')).status, 401);
    assert.equal((await api('GET', '/api/products?include_inactive=true', { token: client })).status, 403);
    assert.equal((await api('GET', '/api/products?include_inactive=true', { token: admin })).status, 200);
  });

  it('admin consegue cadastrar produto e a movimentação registra o usuário responsável', async () => {
    const admin = await loginAs(api, 'admin');
    const res = await api('POST', '/api/products', {
      token: admin,
      body: { code: 'AUTH001', name: 'Produto via JWT', category_id: 1, price: 10, stock: 3 },
    });
    assert.equal(res.status, 201);
    const { rows } = await db.query(
      'SELECT user_id FROM stock_movements WHERE product_id = $1',
      [res.body.id],
    );
    assert.equal(rows.length, 1);
    assert.ok(rows[0].user_id);
  });
});
