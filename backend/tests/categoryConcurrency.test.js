const { describe, it, before, after, afterEach } = require('node:test');
const assert = require('node:assert/strict');
const { db, resetDatabase, loadUserIds, waitForLockWaiters, pause } = require('./helpers');
const categoryService = require('../services/categoryService');
const productService = require('../services/productService');
const stockService = require('../services/stockService');

let adminId;
let sequence = 0;

const settle = (promise) =>
  promise.then(
    (value) => ({ ok: true, value }),
    (error) => ({ ok: false, error }),
  );

async function newCategory() {
  sequence += 1;
  return categoryService.create({ name: `Concorrência ${sequence}` });
}

function productData(categoryId, overrides = {}) {
  sequence += 1;
  return {
    code: `CC${sequence}`,
    name: `Produto de concorrência ${sequence}`,
    category_id: categoryId,
    price: 10,
    stock: 0,
    image_url: null,
    active: true,
    ...overrides,
  };
}

const trackedClients = new Set();

async function beginTracked() {
  const client = await db.pool.connect();
  trackedClients.add(client);
  await client.query('BEGIN');
  return client;
}

async function endTracked(client, action) {
  if (!trackedClients.has(client)) return;
  trackedClients.delete(client);
  try {
    await client.query(action);
  } finally {
    client.release();
  }
}

async function holdCategoryLock(categoryId, mode = 'FOR UPDATE') {
  const client = await beginTracked();
  await client.query(`SELECT id FROM categories WHERE id = $1 ${mode}`, [categoryId]);
  return { client, finish: (action) => endTracked(client, action) };
}

async function activeProductsIn(categoryId) {
  const { rows } = await db.query(
    'SELECT COUNT(*)::int AS total FROM products WHERE category_id = $1 AND active = TRUE',
    [categoryId],
  );
  return rows[0].total;
}

async function categoryIsActive(categoryId) {
  const { rows } = await db.query('SELECT active FROM categories WHERE id = $1', [categoryId]);
  return rows[0].active;
}

function assertExactlyOneWinner(operation, deactivation) {
  const operationWon = operation.ok && !deactivation.ok && deactivation.error.statusCode === 409;
  const deactivationWon = !operation.ok && operation.error.statusCode === 422 && deactivation.ok;
  assert.ok(
    operationWon || deactivationWon,
    `Resultado inconsistente: operação=${JSON.stringify(operation.ok ? 'ok' : operation.error.statusCode)}, ` +
      `desativação=${JSON.stringify(deactivation.ok ? 'ok' : deactivation.error.statusCode)}`,
  );
  return operationWon ? 'operation' : 'deactivation';
}

before(async () => {
  await resetDatabase();
  adminId = (await loadUserIds()).admin;
});

after(async () => {
  await db.pool.end();
});

afterEach(async () => {
  for (const client of [...trackedClients]) {
    await endTracked(client, 'ROLLBACK');
  }
  await pause(30);

  const { rows } = await db.query(
    `UPDATE products p SET active = FALSE
     FROM categories c
     WHERE c.id = p.category_id AND p.active AND NOT c.active
     RETURNING p.id`,
  );
  assert.deepEqual(rows, [], 'Existe produto ativo em categoria desativada.');
});

describe('Concorrência entre desativação de categoria e produtos (duas operações reais na fila)', () => {
  it('criar produto ativo x desativar a categoria: exatamente um vence', async () => {
    const category = await newCategory();
    const lock = await holdCategoryLock(category.id);

    const creating = settle(productService.create(productData(category.id), adminId));
    const deactivating = settle(categoryService.deactivate(category.id));
    await waitForLockWaiters(2);
    await lock.finish('ROLLBACK');

    const [created, deactivated] = await Promise.all([creating, deactivating]);
    const winner = assertExactlyOneWinner(created, deactivated);

    assert.equal(await categoryIsActive(category.id), winner === 'operation');
    assert.equal(await activeProductsIn(category.id), winner === 'operation' ? 1 : 0);
  });

  it('ativar produto inativo x desativar a categoria: exatamente um vence', async () => {
    const category = await newCategory();
    const product = await productService.create(productData(category.id, { active: false }), adminId);
    const lock = await holdCategoryLock(category.id);

    const activating = settle(productService.update(product.id, { active: true }));
    const deactivating = settle(categoryService.deactivate(category.id));
    await waitForLockWaiters(2);
    await lock.finish('ROLLBACK');

    const [activated, deactivated] = await Promise.all([activating, deactivating]);
    const winner = assertExactlyOneWinner(activated, deactivated);

    assert.equal(await categoryIsActive(category.id), winner === 'operation');
    assert.equal(await activeProductsIn(category.id), winner === 'operation' ? 1 : 0);
  });

  it('mover produto ativo para a categoria x desativar essa categoria: exatamente um vence', async () => {
    const source = await newCategory();
    const target = await newCategory();
    const product = await productService.create(productData(source.id), adminId);
    const lock = await holdCategoryLock(target.id);

    const moving = settle(productService.update(product.id, { category_id: target.id }));
    const deactivating = settle(categoryService.deactivate(target.id));
    await waitForLockWaiters(2);
    await lock.finish('ROLLBACK');

    const [moved, deactivated] = await Promise.all([moving, deactivating]);
    const winner = assertExactlyOneWinner(moved, deactivated);

    assert.equal(await categoryIsActive(target.id), winner === 'operation');
    const { rows } = await db.query('SELECT category_id FROM products WHERE id = $1', [product.id]);
    assert.equal(rows[0].category_id, winner === 'operation' ? target.id : source.id);
  });
});

describe('Concorrência: cada lado real contra o outro lado em andamento', () => {
  it('desativar a categoria espera uma criação de produto em andamento e depois é recusada com 409', async () => {
    const category = await newCategory();
    const client = await beginTracked();
    await client.query('SELECT id FROM categories WHERE id = $1 FOR SHARE', [category.id]);
    await client.query(
      `INSERT INTO products (code, name, category_id, price, stock, active)
       VALUES ($1, 'Em andamento', $2, 10, 0, TRUE)`,
      [`CC-EMANDAMENTO-${category.id}`, category.id],
    );

    const deactivating = settle(categoryService.deactivate(category.id));
    await waitForLockWaiters(1);
    assert.equal(await categoryIsActive(category.id), true);

    await endTracked(client, 'COMMIT');

    const result = await deactivating;
    assert.equal(result.ok, false);
    assert.equal(result.error.statusCode, 409);
    assert.equal(await categoryIsActive(category.id), true);
    assert.equal(await activeProductsIn(category.id), 1);
  });

  it('criar produto espera uma desativação de categoria em andamento e depois é recusado com 422', async () => {
    const category = await newCategory();
    const client = await beginTracked();
    await client.query('SELECT id FROM categories WHERE id = $1 FOR UPDATE', [category.id]);
    await client.query('UPDATE categories SET active = FALSE WHERE id = $1', [category.id]);

    const creating = settle(productService.create(productData(category.id), adminId));
    await waitForLockWaiters(1);

    await endTracked(client, 'COMMIT');

    const result = await creating;
    assert.equal(result.ok, false);
    assert.equal(result.error.statusCode, 422);
    assert.equal(await activeProductsIn(category.id), 0);
  });

  it('criar produto INATIVO em categoria desativada continua permitido', async () => {
    const category = await newCategory();
    await categoryService.deactivate(category.id);
    const product = await productService.create(productData(category.id, { active: false }), adminId);
    assert.equal(product.active, false);
  });

  it('desativação consecutiva da mesma categoria vazia é idempotente', async () => {
    const category = await newCategory();
    const results = await Promise.all([
      settle(categoryService.deactivate(category.id)),
      settle(categoryService.deactivate(category.id)),
    ]);
    assert.ok(results.every((result) => result.ok));
    assert.equal(await categoryIsActive(category.id), false);
  });

  it('alterar apenas o preço do produto não espera o bloqueio da categoria', async () => {
    const category = await newCategory();
    const product = await productService.create(productData(category.id), adminId);
    const lock = await holdCategoryLock(category.id);
    try {
      const outcome = await Promise.race([
        productService.update(product.id, { price: 99.9 }).then(() => 'concluiu'),
        pause(1500).then(() => 'esperou'),
      ]);
      assert.equal(outcome, 'concluiu');
    } finally {
      await lock.finish('ROLLBACK');
    }
  });

  it('desativar categoria inexistente retorna 404 e não deixa transação aberta', async () => {
    const result = await settle(categoryService.deactivate(999999));
    assert.equal(result.ok, false);
    assert.equal(result.error.statusCode, 404);
    const { rows } = await db.query(
      `SELECT COUNT(*)::int AS open FROM pg_stat_activity
       WHERE datname = current_database() AND state = 'idle in transaction'`,
    );
    assert.equal(rows[0].open, 0);
  });
});

describe('Ordem de bloqueios: operações cruzadas não geram deadlock', () => {
  it('rodadas de operações simultâneas sobre as mesmas categorias e produtos terminam sem deadlock', async () => {
    const allowedStatuses = new Set([404, 409, 422]);

    for (let round = 0; round < 15; round += 1) {
      const first = await newCategory();
      const second = await newCategory();
      const product = await productService.create(productData(first.id, { stock: 5 }), adminId);

      const results = await Promise.all([
        settle(categoryService.deactivate(first.id)),
        settle(categoryService.deactivate(second.id)),
        settle(productService.update(product.id, { category_id: second.id })),
        settle(productService.update(product.id, { category_id: first.id, price: 12.5 })),
        settle(productService.update(product.id, { active: true })),
        settle(productService.create(productData(first.id), adminId)),
        settle(productService.create(productData(second.id), adminId)),
        settle(db.withTransaction((client) =>
          stockService.registerEntry(client, { productId: product.id, quantity: 1, reason: 'Concorrência', userId: adminId }),
        )),
      ]);

      for (const result of results) {
        if (result.ok) continue;
        assert.notEqual(result.error.code, '40P01', 'deadlock detectado');
        assert.ok(
          allowedStatuses.has(result.error.statusCode),
          `erro inesperado: ${result.error.code || result.error.statusCode} ${result.error.message}`,
        );
      }

      for (const categoryId of [first.id, second.id]) {
        if (!(await categoryIsActive(categoryId))) {
          assert.equal(await activeProductsIn(categoryId), 0);
        }
      }
    }
  });
});
