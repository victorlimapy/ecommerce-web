const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const {
  db,
  resetDatabase,
  loadUserIds,
  createAuthStub,
  startServer,
  createClient,
} = require('./helpers');

const PRODUCT_KEYS = ['id', 'code', 'name', 'category_id', 'category_name', 'price', 'stock', 'image_url', 'active'];

let stubServer;
let realServer;
let api;
let apiReal;

const newProduct = (overrides = {}) => ({
  code: 'TST001',
  name: 'Produto de Teste',
  category_id: 1,
  price: 99.9,
  stock: 10,
  image_url: 'https://exemplo.com/teste.jpg',
  ...overrides,
});

before(async () => {
  await resetDatabase();
  const userIds = await loadUserIds();
  stubServer = await startServer(createAuthStub(userIds));
  realServer = await startServer();
  api = createClient(stubServer.baseUrl);
  apiReal = createClient(realServer.baseUrl);
});

after(async () => {
  await stubServer.close();
  await realServer.close();
  await db.pool.end();
});

describe('Saúde e rotas inexistentes', () => {
  it('GET /api/health retorna 200', async () => {
    const res = await api('GET', '/api/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.database, 'up');
  });

  it('rota inexistente retorna 404 em JSON', async () => {
    const res = await api('GET', '/api/nao-existe');
    assert.equal(res.status, 404);
    assert.ok(res.body.message);
  });

  it('JSON malformado retorna 400', async () => {
    const res = await api('POST', '/api/categories', { role: 'admin', body: '{quebrado' });
    assert.equal(res.status, 400);
  });
});

describe('Produtos - consulta pública', () => {
  it('lista apenas produtos ativos, com o contrato esperado', async () => {
    const res = await api('GET', '/api/products');
    assert.equal(res.status, 200);
    assert.ok(res.body.length >= 6);
    for (const product of res.body) {
      assert.deepEqual(Object.keys(product).sort(), [...PRODUCT_KEYS].sort());
      assert.equal(typeof product.price, 'number');
      assert.equal(typeof product.stock, 'number');
      assert.equal(product.active, true);
    }
  });

  it('busca por nome ignora maiúsculas e minúsculas', async () => {
    const res = await api('GET', '/api/products?search=TECLADO');
    assert.equal(res.status, 200);
    assert.equal(res.body.length, 1);
    assert.equal(res.body[0].code, 'PROD001');
  });

  it('busca sem resultados retorna lista vazia', async () => {
    const res = await api('GET', '/api/products?search=inexistente123');
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, []);
  });

  it('tentativa de SQL injection na busca é tratada como texto', async () => {
    const res = await api('GET', `/api/products?search=${encodeURIComponent("' OR 1=1 --")}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, []);
  });

  it('curingas % e _ não são interpretados na busca', async () => {
    const res = await api('GET', `/api/products?search=${encodeURIComponent('%')}`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, []);
  });

  it('filtra por categoria', async () => {
    const res = await api('GET', '/api/products?category_id=2');
    assert.equal(res.status, 200);
    assert.ok(res.body.length > 0);
    assert.ok(res.body.every((product) => product.category_id === 2));
  });

  it('category_id inválido retorna 400', async () => {
    const res = await api('GET', '/api/products?category_id=abc');
    assert.equal(res.status, 400);
  });

  it('busca produto por id', async () => {
    const res = await api('GET', '/api/products/1');
    assert.equal(res.status, 200);
    assert.equal(res.body.code, 'PROD001');
  });

  it('produto inexistente retorna 404', async () => {
    const res = await api('GET', '/api/products/99999');
    assert.equal(res.status, 404);
  });

  it('id inválido retorna 400', async () => {
    const res = await api('GET', '/api/products/abc');
    assert.equal(res.status, 400);
  });

  it('produto sem estoque continua listado com stock 0', async () => {
    const res = await api('GET', '/api/products?search=hub');
    assert.equal(res.body[0].stock, 0);
  });

  it('include_inactive exige administrador', async () => {
    assert.equal((await api('GET', '/api/products?include_inactive=true')).status, 401);
    assert.equal((await api('GET', '/api/products?include_inactive=true', { role: 'client' })).status, 403);
    assert.equal((await api('GET', '/api/products?include_inactive=true', { role: 'admin' })).status, 200);
  });
});

describe('Produtos - escrita e autorização', () => {
  it('sem autenticação (middleware provisório real) retorna 401 em POST, PUT e DELETE', async () => {
    assert.equal((await apiReal('POST', '/api/products', { body: newProduct() })).status, 401);
    assert.equal((await apiReal('PUT', '/api/products/1', { body: { name: 'x' } })).status, 401);
    assert.equal((await apiReal('DELETE', '/api/products/1')).status, 401);
  });

  it('cliente comum recebe 403 ao tentar criar produto', async () => {
    const res = await api('POST', '/api/products', { role: 'client', body: newProduct() });
    assert.equal(res.status, 403);
  });

  it('admin cria produto (201) e o estoque inicial gera movimentação', async () => {
    const res = await api('POST', '/api/products', { role: 'admin', body: newProduct() });
    assert.equal(res.status, 201);
    assert.equal(res.body.code, 'TST001');
    assert.equal(res.body.stock, 10);
    assert.equal(res.body.active, true);

    const movements = await api('GET', `/api/stock/movements?product_id=${res.body.id}`, { role: 'admin' });
    assert.equal(movements.body.length, 1);
    assert.equal(movements.body[0].type, 'entry');
    assert.equal(movements.body[0].quantity, 10);
    assert.equal(movements.body[0].previous_stock, 0);
    assert.equal(movements.body[0].resulting_stock, 10);
    assert.equal(movements.body[0].reason, 'Estoque inicial');
    assert.ok(movements.body[0].user_id);
  });

  it('código em minúsculas é normalizado e duplicidade retorna 409', async () => {
    const res = await api('POST', '/api/products', { role: 'admin', body: newProduct({ code: 'tst001' }) });
    assert.equal(res.status, 409);
  });

  it('campos obrigatórios ausentes retornam 400 com detalhes', async () => {
    const res = await api('POST', '/api/products', { role: 'admin', body: {} });
    assert.equal(res.status, 400);
    const fields = res.body.errors.map((error) => error.field);
    for (const field of ['code', 'name', 'category_id', 'price']) assert.ok(fields.includes(field));
  });

  it('preço negativo retorna 400', async () => {
    const res = await api('POST', '/api/products', { role: 'admin', body: newProduct({ code: 'TST002', price: -5 }) });
    assert.equal(res.status, 400);
  });

  it('preço com mais de 2 casas decimais retorna 400', async () => {
    const res = await api('POST', '/api/products', { role: 'admin', body: newProduct({ code: 'TST002', price: 10.999 }) });
    assert.equal(res.status, 400);
  });

  it('preço enviado como texto retorna 400', async () => {
    const res = await api('POST', '/api/products', { role: 'admin', body: newProduct({ code: 'TST002', price: '10' }) });
    assert.equal(res.status, 400);
  });

  it('estoque negativo ou decimal retorna 400', async () => {
    assert.equal((await api('POST', '/api/products', { role: 'admin', body: newProduct({ code: 'TST002', stock: -1 }) })).status, 400);
    assert.equal((await api('POST', '/api/products', { role: 'admin', body: newProduct({ code: 'TST002', stock: 1.5 }) })).status, 400);
  });

  it('categoria inexistente retorna 422', async () => {
    const res = await api('POST', '/api/products', { role: 'admin', body: newProduct({ code: 'TST002', category_id: 9999 }) });
    assert.equal(res.status, 422);
  });

  it('PUT atualiza campos permitidos', async () => {
    const res = await api('PUT', '/api/products/1', { role: 'admin', body: { name: 'Teclado Atualizado', price: 210.5 } });
    assert.equal(res.status, 200);
    assert.equal(res.body.name, 'Teclado Atualizado');
    assert.equal(res.body.price, 210.5);
    assert.equal(res.body.stock, 15);
  });

  it('PUT não permite alterar o estoque diretamente', async () => {
    const res = await api('PUT', '/api/products/1', { role: 'admin', body: { stock: 999 } });
    assert.equal(res.status, 400);
    const after = await api('GET', '/api/products/1');
    assert.equal(after.body.stock, 15);
  });

  it('PUT com código já usado retorna 409', async () => {
    const res = await api('PUT', '/api/products/1', { role: 'admin', body: { code: 'PROD002' } });
    assert.equal(res.status, 409);
  });

  it('PUT sem campos retorna 400 e produto inexistente retorna 404', async () => {
    assert.equal((await api('PUT', '/api/products/1', { role: 'admin', body: {} })).status, 400);
    assert.equal((await api('PUT', '/api/products/99999', { role: 'admin', body: { name: 'x' } })).status, 404);
  });

  it('DELETE desativa o produto sem apagar o registro', async () => {
    const created = await api('POST', '/api/products', { role: 'admin', body: newProduct({ code: 'TST003', stock: 0 }) });
    const id = created.body.id;

    const res = await api('DELETE', `/api/products/${id}`, { role: 'admin' });
    assert.equal(res.status, 200);
    assert.equal(res.body.active, false);

    assert.equal((await api('GET', `/api/products/${id}`)).status, 404);
    const publicList = await api('GET', '/api/products');
    assert.ok(!publicList.body.some((product) => product.id === id));

    const adminList = await api('GET', '/api/products?include_inactive=true', { role: 'admin' });
    assert.ok(adminList.body.some((product) => product.id === id && product.active === false));

    const adminById = await api('GET', `/api/products/${id}?include_inactive=true`, { role: 'admin' });
    assert.equal(adminById.status, 200);
  });

  it('DELETE de produto inexistente retorna 404', async () => {
    assert.equal((await api('DELETE', '/api/products/99999', { role: 'admin' })).status, 404);
  });
});

describe('Categorias', () => {
  it('lista pública retorna categorias ativas', async () => {
    const res = await api('GET', '/api/categories');
    assert.equal(res.status, 200);
    assert.ok(res.body.length >= 3);
    assert.deepEqual(Object.keys(res.body[0]).sort(), ['active', 'id', 'name']);
  });

  it('busca categoria por id e retorna 404 quando não existe', async () => {
    assert.equal((await api('GET', '/api/categories/1')).status, 200);
    assert.equal((await api('GET', '/api/categories/9999')).status, 404);
  });

  it('escrita exige administrador', async () => {
    assert.equal((await apiReal('POST', '/api/categories', { body: { name: 'Nova' } })).status, 401);
    assert.equal((await api('POST', '/api/categories', { role: 'client', body: { name: 'Nova' } })).status, 403);
  });

  it('admin cria categoria; nome duplicado (sem diferenciar maiúsculas) retorna 409', async () => {
    const created = await api('POST', '/api/categories', { role: 'admin', body: { name: 'Livros' } });
    assert.equal(created.status, 201);
    assert.equal(created.body.active, true);
    const duplicate = await api('POST', '/api/categories', { role: 'admin', body: { name: 'livros' } });
    assert.equal(duplicate.status, 409);
  });

  it('nome vazio ou ausente retorna 400', async () => {
    assert.equal((await api('POST', '/api/categories', { role: 'admin', body: { name: '   ' } })).status, 400);
    assert.equal((await api('POST', '/api/categories', { role: 'admin', body: {} })).status, 400);
  });

  it('PUT renomeia a categoria', async () => {
    const created = await api('POST', '/api/categories', { role: 'admin', body: { name: 'Temporária' } });
    const res = await api('PUT', `/api/categories/${created.body.id}`, { role: 'admin', body: { name: 'Temporária 2' } });
    assert.equal(res.status, 200);
    assert.equal(res.body.name, 'Temporária 2');
  });

  it('não desativa categoria com produtos ativos (409)', async () => {
    assert.equal((await api('DELETE', '/api/categories/1', { role: 'admin' })).status, 409);
  });

  it('desativa categoria vazia e ela some da lista pública', async () => {
    const created = await api('POST', '/api/categories', { role: 'admin', body: { name: 'Descartável' } });
    const id = created.body.id;
    const res = await api('DELETE', `/api/categories/${id}`, { role: 'admin' });
    assert.equal(res.status, 200);
    assert.equal(res.body.active, false);

    assert.equal((await api('GET', `/api/categories/${id}`)).status, 404);
    const publicList = await api('GET', '/api/categories');
    assert.ok(!publicList.body.some((category) => category.id === id));
    const adminList = await api('GET', '/api/categories?include_inactive=true', { role: 'admin' });
    assert.ok(adminList.body.some((category) => category.id === id));
  });

  it('não cria produto em categoria desativada (422)', async () => {
    const created = await api('POST', '/api/categories', { role: 'admin', body: { name: 'Inativa Teste' } });
    await api('DELETE', `/api/categories/${created.body.id}`, { role: 'admin' });
    const res = await api('POST', '/api/products', {
      role: 'admin',
      body: newProduct({ code: 'TST010', category_id: created.body.id }),
    });
    assert.equal(res.status, 422);
  });

  it('DELETE de categoria inexistente retorna 404', async () => {
    assert.equal((await api('DELETE', '/api/categories/9999', { role: 'admin' })).status, 404);
  });
});

describe('Estoque', () => {
  const productId = 2;

  it('todas as rotas exigem administrador', async () => {
    const routes = [
      ['GET', '/api/stock'],
      ['GET', '/api/stock/summary'],
      ['GET', '/api/stock/movements'],
      ['POST', '/api/stock/entries'],
      ['POST', '/api/stock/exits'],
      ['POST', '/api/stock/adjustments'],
    ];
    for (const [method, url] of routes) {
      const body = method === 'POST' ? {} : undefined;
      assert.equal((await apiReal(method, url, { body })).status, 401, `${method} ${url} sem login`);
      assert.equal((await api(method, url, { role: 'client', body })).status, 403, `${method} ${url} como cliente`);
    }
  });

  it('consulta saldos com status ok, low e out', async () => {
    const res = await api('GET', '/api/stock', { role: 'admin' });
    assert.equal(res.status, 200);
    const byCode = Object.fromEntries(res.body.map((row) => [row.code, row]));
    assert.equal(byCode.PROD002.status, 'ok');
    assert.equal(byCode.PROD004.status, 'low');
    assert.equal(byCode.PROD008.status, 'low');
    assert.equal(byCode.PROD007.status, 'out');
    assert.equal(byCode.PROD002.min_stock, 5);
  });

  it('filtra saldos por status e valida o filtro', async () => {
    const low = await api('GET', '/api/stock?status=low', { role: 'admin' });
    assert.ok(low.body.length >= 2);
    assert.ok(low.body.every((row) => row.status === 'low'));
    assert.equal((await api('GET', '/api/stock?status=xyz', { role: 'admin' })).status, 400);
  });

  it('resumo conta estoque baixo e zerado', async () => {
    const res = await api('GET', '/api/stock/summary', { role: 'admin' });
    assert.equal(res.status, 200);
    assert.equal(res.body.low_stock_threshold, 5);
    assert.ok(res.body.low_stock >= 2);
    assert.ok(res.body.out_of_stock >= 1);
    assert.ok(res.body.total_products >= res.body.active_products);
  });

  it('entrada soma ao saldo e registra a movimentação', async () => {
    const before = (await api('GET', `/api/products/${productId}`)).body.stock;
    const res = await api('POST', '/api/stock/entries', { role: 'admin', body: { product_id: productId, quantity: 7, reason: 'Compra do fornecedor' } });
    assert.equal(res.status, 201);
    assert.equal(res.body.type, 'entry');
    assert.equal(res.body.previous_stock, before);
    assert.equal(res.body.resulting_stock, before + 7);
    assert.equal((await api('GET', `/api/products/${productId}`)).body.stock, before + 7);
  });

  it('entrada sem motivo usa motivo padrão', async () => {
    const res = await api('POST', '/api/stock/entries', { role: 'admin', body: { product_id: productId, quantity: 1 } });
    assert.equal(res.status, 201);
    assert.equal(res.body.reason, 'Reposição de estoque');
  });

  it('saída reduz o saldo e exige motivo', async () => {
    const before = (await api('GET', `/api/products/${productId}`)).body.stock;
    const res = await api('POST', '/api/stock/exits', { role: 'admin', body: { product_id: productId, quantity: 3, reason: 'Produto danificado' } });
    assert.equal(res.status, 201);
    assert.equal(res.body.resulting_stock, before - 3);

    const noReason = await api('POST', '/api/stock/exits', { role: 'admin', body: { product_id: productId, quantity: 1 } });
    assert.equal(noReason.status, 400);
  });

  it('saída maior que o saldo retorna 422 e não altera nada', async () => {
    const before = (await api('GET', `/api/products/${productId}`)).body.stock;
    const movementsBefore = (await api('GET', `/api/stock/movements?product_id=${productId}`, { role: 'admin' })).body.length;

    const res = await api('POST', '/api/stock/exits', { role: 'admin', body: { product_id: productId, quantity: before + 1, reason: 'Teste' } });
    assert.equal(res.status, 422);
    assert.equal(res.body.errors[0].available, before);

    assert.equal((await api('GET', `/api/products/${productId}`)).body.stock, before);
    const movementsAfter = (await api('GET', `/api/stock/movements?product_id=${productId}`, { role: 'admin' })).body.length;
    assert.equal(movementsAfter, movementsBefore);
  });

  it('quantidades nulas, zero, negativas, decimais ou em texto retornam 400', async () => {
    for (const quantity of [null, undefined, 0, -3, 1.5, '5']) {
      const res = await api('POST', '/api/stock/entries', { role: 'admin', body: { product_id: productId, quantity } });
      assert.equal(res.status, 400, `quantity=${JSON.stringify(quantity)}`);
    }
  });

  it('movimentação de produto inexistente retorna 404', async () => {
    const res = await api('POST', '/api/stock/entries', { role: 'admin', body: { product_id: 99999, quantity: 1 } });
    assert.equal(res.status, 404);
  });

  it('ajuste define o novo saldo e registra a diferença', async () => {
    const before = (await api('GET', `/api/products/${productId}`)).body.stock;
    const res = await api('POST', '/api/stock/adjustments', { role: 'admin', body: { product_id: productId, new_stock: 12, reason: 'Inventário físico' } });
    assert.equal(res.status, 201);
    assert.equal(res.body.type, 'adjustment');
    assert.equal(res.body.previous_stock, before);
    assert.equal(res.body.resulting_stock, 12);
    assert.equal(res.body.quantity, Math.abs(12 - before));
    assert.equal((await api('GET', `/api/products/${productId}`)).body.stock, 12);
  });

  it('ajuste exige motivo, rejeita saldo negativo e saldo igual ao atual', async () => {
    assert.equal((await api('POST', '/api/stock/adjustments', { role: 'admin', body: { product_id: productId, new_stock: 5 } })).status, 400);
    assert.equal((await api('POST', '/api/stock/adjustments', { role: 'admin', body: { product_id: productId, new_stock: -1, reason: 'x' } })).status, 400);
    assert.equal((await api('POST', '/api/stock/adjustments', { role: 'admin', body: { product_id: productId, new_stock: 12, reason: 'x' } })).status, 422);
  });

  it('ajuste para zero deixa o produto com status out', async () => {
    await api('POST', '/api/stock/adjustments', { role: 'admin', body: { product_id: 6, new_stock: 0, reason: 'Perda total' } });
    const res = await api('GET', '/api/stock?search=mousepad', { role: 'admin' });
    assert.equal(res.body[0].status, 'out');
  });

  it('histórico traz produto, usuário, saldo anterior e posterior, e aceita filtros', async () => {
    const res = await api('GET', `/api/stock/movements?product_id=${productId}`, { role: 'admin' });
    assert.equal(res.status, 200);
    assert.ok(res.body.length >= 4);
    const movement = res.body[0];
    for (const key of ['id', 'product_id', 'product_code', 'product_name', 'type', 'quantity', 'previous_stock', 'resulting_stock', 'reason', 'user_id', 'user_name', 'order_id', 'created_at']) {
      assert.ok(key in movement, `campo ${key}`);
    }
    for (let index = 1; index < res.body.length; index += 1) {
      assert.ok(res.body[index - 1].id > res.body[index].id);
    }

    const exits = await api('GET', `/api/stock/movements?product_id=${productId}&type=exit`, { role: 'admin' });
    assert.ok(exits.body.every((row) => row.type === 'exit'));

    const limited = await api('GET', '/api/stock/movements?limit=2', { role: 'admin' });
    assert.equal(limited.body.length, 2);
  });

  it('filtros inválidos do histórico retornam 400', async () => {
    assert.equal((await api('GET', '/api/stock/movements?type=xyz', { role: 'admin' })).status, 400);
    assert.equal((await api('GET', '/api/stock/movements?from=ontem', { role: 'admin' })).status, 400);
    assert.equal((await api('GET', '/api/stock/movements?limit=0', { role: 'admin' })).status, 400);
    assert.equal((await api('GET', '/api/stock/movements?product_id=abc', { role: 'admin' })).status, 400);
  });

  it('duas saídas simultâneas que somam mais que o saldo: apenas uma é aceita', async () => {
    const created = await api('POST', '/api/products', { role: 'admin', body: newProduct({ code: 'TST900', stock: 5 }) });
    const id = created.body.id;

    const results = await Promise.all([
      api('POST', '/api/stock/exits', { role: 'admin', body: { product_id: id, quantity: 3, reason: 'Concorrência A' } }),
      api('POST', '/api/stock/exits', { role: 'admin', body: { product_id: id, quantity: 3, reason: 'Concorrência B' } }),
    ]);
    const statuses = results.map((result) => result.status).sort();
    assert.deepEqual(statuses, [201, 422]);
    assert.equal((await api('GET', `/api/products/${id}`)).body.stock, 2);
  });
});
