const { describe, it, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const { startServer, db, resetDatabase, createBearerClient, loginAs } = require('./authClient');

let server;
let api;
let admin;
let client;
const ids = {};

const stockOf = async (code) => {
  const { rows } = await db.query('SELECT stock FROM products WHERE code = $1', [code]);
  return rows[0].stock;
};

const counts = async () => {
  const { rows } = await db.query(
    `SELECT (SELECT COUNT(*)::int FROM orders) AS orders,
            (SELECT COUNT(*)::int FROM order_items) AS items,
            (SELECT COUNT(*)::int FROM stock_movements) AS movements`,
  );
  return rows[0];
};

const order = (token, items, extra = {}) => api('POST', '/api/orders', { token, body: { items, ...extra } });

before(async () => {
  await resetDatabase();
  server = await startServer();
  api = createBearerClient(server.baseUrl);
  admin = await loginAs(api, 'admin');
  client = await loginAs(api, 'client');
  const { rows } = await db.query('SELECT id, code FROM products');
  for (const row of rows) ids[row.code] = row.id;
});

after(async () => {
  await server.close();
  await db.pool.end();
});

beforeEach(async () => {
  await resetDatabase();
});

describe('POST /api/orders — criação', () => {
  it('exige login', async () => {
    const res = await api('POST', '/api/orders', { body: { items: [{ product_id: ids.PROD001, quantity: 1 }] } });
    assert.equal(res.status, 401);
  });

  it('cria o pedido, baixa o estoque e registra a movimentação com order_id', async () => {
    const res = await order(client, [
      { product_id: ids.PROD001, quantity: 1 },
      { product_id: ids.PROD006, quantity: 1 },
    ]);
    assert.equal(res.status, 201);
    assert.equal(res.body.status, 'Concluído');
    assert.equal(res.body.subtotal, 259.8);
    assert.equal(res.body.discount_percent, 0);
    assert.equal(res.body.discount, 0);
    assert.equal(res.body.total, 259.8);
    assert.deepEqual(
      res.body.items.map((i) => [i.product_name, i.quantity, i.unit_price, i.line_total]),
      [
        ['Teclado Mecânico RGB', 1, 199.9, 199.9],
        ['Mousepad Extra Grande', 1, 59.9, 59.9],
      ],
    );
    assert.equal('user_email' in res.body, false);

    assert.equal(await stockOf('PROD001'), 14);
    assert.equal(await stockOf('PROD006'), 39);

    const { rows } = await db.query(
      `SELECT movement_type, quantity, previous_stock, resulting_stock, reason, user_id
       FROM stock_movements WHERE order_id = $1 ORDER BY product_id`,
      [res.body.id],
    );
    assert.equal(rows.length, 2);
    assert.deepEqual(rows[0], {
      movement_type: 'exit',
      quantity: 1,
      previous_stock: 15,
      resulting_stock: 14,
      reason: `Venda - pedido #${res.body.id}`,
      user_id: res.body.user_id,
    });
  });

  it('usa o preço do banco e ignora preço, total ou usuário enviados pelo cliente', async () => {
    const res = await order(
      client,
      [{ product_id: ids.PROD001, quantity: 1, unit_price: 0.01, price: 0.01 }],
      { total: 0.01, user_id: 1, status: 'Cancelado', discount_percent: 100 },
    );
    assert.equal(res.status, 201);
    assert.equal(res.body.total, 199.9);
    assert.equal(res.body.status, 'Concluído');
    assert.notEqual(res.body.user_id, 1);
    const { rows } = await db.query("SELECT id FROM users WHERE email = 'cliente@loja.com'");
    assert.equal(res.body.user_id, rows[0].id);
  });

  it('aplica desconto de 10% quando o subtotal chega a R$ 300 e o total fecha com o banco', async () => {
    const res = await order(client, [{ product_id: ids.PROD003, quantity: 1 }]);
    assert.equal(res.status, 201);
    assert.equal(res.body.subtotal, 749);
    assert.equal(res.body.discount_percent, 10);
    assert.equal(res.body.discount, 74.9);
    assert.equal(res.body.total, 674.1);
  });

  it('não aplica desconto abaixo do mínimo e aplica exatamente no mínimo', async () => {
    const below = await order(client, [{ product_id: ids.PROD006, quantity: 5 }]);
    assert.equal(below.body.subtotal, 299.5);
    assert.equal(below.body.discount, 0);
    const exact = await db.query("INSERT INTO products (code, name, category_id, price, stock) VALUES ('EXATO', 'Exato', 1, 150, 10) RETURNING id");
    const res = await order(client, [{ product_id: exact.rows[0].id, quantity: 2 }]);
    assert.equal(res.body.subtotal, 300);
    assert.equal(res.body.discount_percent, 10);
    assert.equal(res.body.discount, 30);
    assert.equal(res.body.total, 270);
  });

  it('arredonda o desconto em centavos sem erro de ponto flutuante', async () => {
    const { rows } = await db.query("INSERT INTO products (code, name, category_id, price, stock) VALUES ('CENT', 'Centavos', 1, 555.55, 10) RETURNING id");
    const res = await order(client, [{ product_id: rows[0].id, quantity: 1 }]);
    assert.equal(res.body.discount, 55.56);
    assert.equal(res.body.total, 499.99);
  });

  it('soma itens repetidos do carrinho em uma única linha', async () => {
    const res = await order(client, [
      { product_id: ids.PROD002, quantity: 1 },
      { product_id: ids.PROD002, quantity: 2 },
    ]);
    assert.equal(res.status, 201);
    assert.equal(res.body.items.length, 1);
    assert.equal(res.body.items[0].quantity, 3);
    assert.equal(await stockOf('PROD002'), 22);
  });

  it('produto sem estoque suficiente: 422, nada é gravado (atomicidade)', async () => {
    const before = await counts();
    const res = await order(client, [
      { product_id: ids.PROD001, quantity: 1 },
      { product_id: ids.PROD004, quantity: 5 },
    ]);
    assert.equal(res.status, 422);
    assert.equal(res.body.errors.length, 1);
    assert.equal(res.body.errors[0].product_id, ids.PROD004);
    assert.equal(res.body.errors[0].available, 4);
    assert.equal(res.body.errors[0].requested, 5);

    assert.deepEqual(await counts(), before);
    assert.equal(await stockOf('PROD001'), 15);
    assert.equal(await stockOf('PROD004'), 4);
  });

  it('lista todos os problemas de uma vez (estoque, inativo e inexistente)', async () => {
    await db.query("UPDATE products SET active = false WHERE code = 'PROD002'");
    const res = await order(client, [
      { product_id: ids.PROD007, quantity: 1 },
      { product_id: ids.PROD002, quantity: 1 },
      { product_id: 999999, quantity: 1 },
    ]);
    assert.equal(res.status, 422);
    assert.deepEqual(res.body.errors.map((e) => e.product_id).sort((a, b) => a - b), [
      ids.PROD002,
      ids.PROD007,
      999999,
    ].sort((a, b) => a - b));
  });

  it('pode comprar todo o estoque restante e zera o saldo', async () => {
    const res = await order(client, [{ product_id: ids.PROD004, quantity: 4 }]);
    assert.equal(res.status, 201);
    assert.equal(await stockOf('PROD004'), 0);
  });

  it('valida o corpo: 400 com detalhes apontando o item', async () => {
    const cases = [
      [{}, 'items'],
      [{ items: 'x' }, 'items'],
      [{ items: [] }, 'items'],
      [{ items: [{ product_id: ids.PROD001, quantity: 0 }] }, 'items[0].quantity'],
      [{ items: [{ product_id: ids.PROD001, quantity: 1.5 }] }, 'items[0].quantity'],
      [{ items: [{ product_id: ids.PROD001, quantity: '2' }] }, 'items[0].quantity'],
      [{ items: [{ product_id: -1, quantity: 1 }] }, 'items[0].product_id'],
      [{ items: [{ quantity: 1 }] }, 'items[0].product_id'],
      [{ items: [null] }, 'items[0]'],
      [{ items: [{ product_id: ids.PROD001, quantity: 1001 }] }, 'items[0].quantity'],
    ];
    for (const [body, field] of cases) {
      const res = await api('POST', '/api/orders', { token: client, body });
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.ok(res.body.errors.some((e) => e.field === field), `${JSON.stringify(body)} -> ${JSON.stringify(res.body)}`);
    }
    const tooMany = Array.from({ length: 51 }, (_, i) => ({ product_id: i + 1, quantity: 1 }));
    assert.equal((await order(client, tooMany)).status, 400);
  });

  it('dois pedidos simultâneos pelo último estoque: um vence, o outro recebe 422, estoque nunca negativo', async () => {
    const results = await Promise.all([
      order(client, [{ product_id: ids.PROD008, quantity: 3 }]),
      order(admin, [{ product_id: ids.PROD008, quantity: 3 }]),
    ]);
    const statuses = results.map((r) => r.status).sort();
    assert.deepEqual(statuses, [201, 422]);
    assert.equal(await stockOf('PROD008'), 2);
    const { rows } = await db.query("SELECT COUNT(*)::int AS n FROM stock_movements WHERE movement_type = 'exit' AND order_id IS NOT NULL");
    assert.equal(rows[0].n, 1);
  });

  it('pedidos simultâneos com os mesmos produtos em ordem inversa não geram deadlock', async () => {
    const forward = [
      { product_id: ids.PROD001, quantity: 1 },
      { product_id: ids.PROD002, quantity: 1 },
    ];
    const reverse = [...forward].reverse();
    const batch = await Promise.all(
      Array.from({ length: 10 }, (_, i) => order(i % 2 ? admin : client, i % 2 ? reverse : forward)),
    );
    assert.ok(batch.every((r) => r.status === 201), JSON.stringify(batch.map((r) => r.status)));
    assert.equal(await stockOf('PROD001'), 5);
    assert.equal(await stockOf('PROD002'), 15);
  });

  it('o histórico guarda nome e preço da época, mesmo que o produto mude depois', async () => {
    const created = await order(client, [{ product_id: ids.PROD001, quantity: 1 }]);
    await db.query("UPDATE products SET price = 1, name = 'Renomeado' WHERE code = 'PROD001'");
    const res = await api('GET', `/api/orders/${created.body.id}`, { token: client });
    assert.equal(res.body.items[0].product_name, 'Teclado Mecânico RGB');
    assert.equal(res.body.items[0].unit_price, 199.9);
    assert.equal(res.body.total, 199.9);
  });
});

describe('Consulta de pedidos', () => {
  it('GET /api/orders lista só os pedidos do usuário logado, do mais novo para o mais antigo', async () => {
    const first = await order(client, [{ product_id: ids.PROD006, quantity: 1 }]);
    const second = await order(client, [{ product_id: ids.PROD006, quantity: 2 }]);
    await order(admin, [{ product_id: ids.PROD006, quantity: 3 }]);

    const res = await api('GET', '/api/orders', { token: client });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.map((o) => o.id), [second.body.id, first.body.id]);
    assert.ok(res.body.every((o) => Array.isArray(o.items) && o.items.length === 1));
    assert.ok(res.body.every((o) => !('user_email' in o)));
  });

  it('lista vazia para quem nunca comprou e exige login', async () => {
    const res = await api('GET', '/api/orders', { token: client });
    assert.deepEqual(res.body, []);
    assert.equal((await api('GET', '/api/orders')).status, 401);
  });

  it('paginação com limit e offset e validação dos parâmetros', async () => {
    for (let i = 0; i < 3; i += 1) await order(client, [{ product_id: ids.PROD006, quantity: 1 }]);
    const page = await api('GET', '/api/orders?limit=2&offset=1', { token: client });
    assert.equal(page.body.length, 2);
    assert.equal((await api('GET', '/api/orders?limit=0', { token: client })).status, 400);
    assert.equal((await api('GET', '/api/orders?limit=abc', { token: client })).status, 400);
    assert.equal((await api('GET', '/api/orders?offset=-1', { token: client })).status, 400);
  });

  it('GET /api/orders/:id: dono vê; outro cliente recebe 404; id inválido 400', async () => {
    const created = await order(client, [{ product_id: ids.PROD006, quantity: 1 }]);
    assert.equal((await api('GET', `/api/orders/${created.body.id}`, { token: client })).status, 200);

    const other = await api('POST', '/api/auth/register', {
      body: { name: 'Outra Pessoa', email: 'outra@exemplo.com', password: 'senhaForte1' },
    });
    assert.equal((await api('GET', `/api/orders/${created.body.id}`, { token: other.body.token })).status, 404);
    assert.equal((await api('GET', '/api/orders/999999', { token: client })).status, 404);
    assert.equal((await api('GET', '/api/orders/abc', { token: client })).status, 400);
    assert.equal((await api('GET', `/api/orders/${created.body.id}`)).status, 401);
  });
});

describe('/api/admin/orders', () => {
  it('somente admin: 401 sem login e 403 para cliente', async () => {
    for (const path of ['/api/admin/orders', '/api/admin/orders/summary', '/api/admin/orders/1']) {
      assert.equal((await api('GET', path)).status, 401, path);
      assert.equal((await api('GET', path, { token: client })).status, 403, path);
    }
  });

  it('lista pedidos de todos, com nome e e-mail de quem comprou, e filtra por usuário e status', async () => {
    const a = await order(client, [{ product_id: ids.PROD006, quantity: 1 }]);
    const b = await order(admin, [{ product_id: ids.PROD006, quantity: 1 }]);

    const all = await api('GET', '/api/admin/orders', { token: admin });
    assert.equal(all.status, 200);
    assert.deepEqual(all.body.map((o) => o.id), [b.body.id, a.body.id]);
    assert.equal(all.body[1].user_email, 'cliente@loja.com');
    assert.equal(all.body[1].user_name, 'Cliente Demonstração');

    const byUser = await api('GET', `/api/admin/orders?user_id=${a.body.user_id}`, { token: admin });
    assert.deepEqual(byUser.body.map((o) => o.id), [a.body.id]);

    const canceled = await api('GET', '/api/admin/orders?status=Cancelado', { token: admin });
    assert.deepEqual(canceled.body, []);
    assert.equal((await api('GET', '/api/admin/orders?status=xyz', { token: admin })).status, 400);
  });

  it('admin vê o detalhe de qualquer pedido', async () => {
    const created = await order(client, [{ product_id: ids.PROD006, quantity: 1 }]);
    const res = await api('GET', `/api/admin/orders/${created.body.id}`, { token: admin });
    assert.equal(res.status, 200);
    assert.equal(res.body.user_email, 'cliente@loja.com');
  });

  it('resumo: total de pedidos e faturamento (para os indicadores do painel)', async () => {
    const empty = await api('GET', '/api/admin/orders/summary', { token: admin });
    assert.deepEqual(empty.body, { total_orders: 0, completed_orders: 0, canceled_orders: 0, revenue: 0 });

    await order(client, [{ product_id: ids.PROD003, quantity: 1 }]);
    await order(client, [{ product_id: ids.PROD006, quantity: 1 }]);
    const res = await api('GET', '/api/admin/orders/summary', { token: admin });
    assert.equal(res.body.total_orders, 2);
    assert.equal(res.body.completed_orders, 2);
    assert.equal(Number(res.body.revenue), 734);
  });
});

describe('Integridade no banco', () => {
  it('cada pedido: total = subtotal - desconto e soma das linhas = subtotal', async () => {
    await order(client, [{ product_id: ids.PROD003, quantity: 2 }, { product_id: ids.PROD001, quantity: 3 }]);
    await order(admin, [{ product_id: ids.PROD006, quantity: 1 }]);
    const { rows } = await db.query(
      `SELECT o.id, o.subtotal, o.discount, o.total, SUM(i.line_total) AS lines
       FROM orders o JOIN order_items i ON i.order_id = o.id GROUP BY o.id`,
    );
    assert.equal(rows.length, 2);
    for (const row of rows) {
      assert.equal(Number(row.lines), Number(row.subtotal));
      assert.equal(Math.round((Number(row.subtotal) - Number(row.discount)) * 100), Math.round(Number(row.total) * 100));
    }
  });
});
