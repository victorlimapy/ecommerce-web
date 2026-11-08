const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { db, resetDatabase, loadUserIds } = require('./helpers');
const stockService = require('../services/stockService');
const productService = require('../services/productService');

let adminId;
let clientId;

const readStock = async (productId) => {
  const { rows } = await db.query('SELECT stock FROM products WHERE id = $1', [productId]);
  return rows[0].stock;
};

const countMovements = async (productId) => {
  const { rows } = await db.query('SELECT COUNT(*)::int AS total FROM stock_movements WHERE product_id = $1', [productId]);
  return rows[0].total;
};

before(async () => {
  await resetDatabase();
  const ids = await loadUserIds();
  adminId = ids.admin;
  clientId = ids.client;
});

after(async () => {
  await db.pool.end();
});

describe('stockService dentro de uma transação externa', () => {
  it('não confirma a transação: o saldo só muda para outras conexões após o COMMIT do chamador', async () => {
    const productId = 1;
    const before = await readStock(productId);
    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      await stockService.registerExit(client, { productId, quantity: 2, reason: 'Teste', userId: adminId });
      assert.equal(await readStock(productId), before);
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    assert.equal(await readStock(productId), before - 2);
  });

  it('ROLLBACK do chamador desfaz saldo e histórico juntos', async () => {
    const productId = 1;
    const stockBefore = await readStock(productId);
    const movementsBefore = await countMovements(productId);

    const client = await db.pool.connect();
    try {
      await client.query('BEGIN');
      await stockService.registerExit(client, { productId, quantity: 3, reason: 'Teste', userId: adminId });
      await client.query('ROLLBACK');
    } finally {
      client.release();
    }

    assert.equal(await readStock(productId), stockBefore);
    assert.equal(await countMovements(productId), movementsBefore);
  });

  it('simula a confirmação de um pedido: pedido, itens e baixas de estoque atômicos', async () => {
    const items = [
      { productId: 2, quantity: 2 },
      { productId: 3, quantity: 1 },
    ];
    const before = { 2: await readStock(2), 3: await readStock(3) };

    const orderId = await db.withTransaction(async (client) => {
      const products = await productService.findByIdsForUpdate(client, items.map((item) => item.productId));
      assert.deepEqual(products.map((product) => product.id), [2, 3]);

      const subtotal = products.reduce((sum, product) => {
        const item = items.find((candidate) => candidate.productId === product.id);
        return sum + product.price * item.quantity;
      }, 0);

      const order = await client.query(
        `INSERT INTO orders (user_id, subtotal, discount_percent, discount, total)
         VALUES ($1, $2, 0, 0, $2) RETURNING id`,
        [clientId, subtotal],
      );
      const id = order.rows[0].id;

      for (const product of products) {
        const item = items.find((candidate) => candidate.productId === product.id);
        await client.query(
          'INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price) VALUES ($1, $2, $3, $4, $5)',
          [id, product.id, product.name, item.quantity, product.price],
        );
        await stockService.registerExit(client, {
          productId: product.id,
          quantity: item.quantity,
          userId: clientId,
          orderId: id,
        });
      }
      return id;
    });

    assert.equal(await readStock(2), before[2] - 2);
    assert.equal(await readStock(3), before[3] - 1);

    const { rows } = await db.query(
      'SELECT product_id, movement_type, quantity, reason, order_id, user_id FROM stock_movements WHERE order_id = $1 ORDER BY product_id',
      [orderId],
    );
    assert.equal(rows.length, 2);
    assert.ok(rows.every((row) => row.movement_type === 'exit' && row.order_id === orderId));
    assert.equal(rows[0].reason, `Venda - pedido #${orderId}`);
    assert.equal(rows[0].user_id, clientId);
  });

  it('falha de estoque em um item desfaz o pedido inteiro', async () => {
    const stock2 = await readStock(2);
    const stock7 = await readStock(7);
    const ordersBefore = (await db.query('SELECT COUNT(*)::int AS total FROM orders')).rows[0].total;

    await assert.rejects(
      db.withTransaction(async (client) => {
        const order = await client.query(
          'INSERT INTO orders (user_id, subtotal, total) VALUES ($1, 100, 100) RETURNING id',
          [clientId],
        );
        const id = order.rows[0].id;
        await stockService.registerExit(client, { productId: 2, quantity: 1, userId: clientId, orderId: id });
        await stockService.registerExit(client, { productId: 7, quantity: 1, userId: clientId, orderId: id });
      }),
      (error) => error.statusCode === 422,
    );

    assert.equal(await readStock(2), stock2);
    assert.equal(await readStock(7), stock7);
    const ordersAfter = (await db.query('SELECT COUNT(*)::int AS total FROM orders')).rows[0].total;
    assert.equal(ordersAfter, ordersBefore);
  });

  it('o banco recusa pedido com total incoerente e movimentação sem motivo', async () => {
    await assert.rejects(
      db.query('INSERT INTO orders (user_id, subtotal, discount, total) VALUES ($1, 100, 10, 100)', [clientId]),
      (error) => error.code === '23514',
    );
    await assert.rejects(
      db.query(
        `INSERT INTO stock_movements (product_id, movement_type, quantity, previous_stock, resulting_stock)
         VALUES (1, 'exit', 1, 10, 9)`,
      ),
      (error) => error.code === '23514',
    );
  });

  it('item de pedido preserva nome e preço mesmo se o produto for alterado depois', async () => {
    const { rows: orders } = await db.query('SELECT id FROM orders ORDER BY id LIMIT 1');
    const { rows: before } = await db.query('SELECT product_name, unit_price, line_total FROM order_items WHERE order_id = $1 ORDER BY id LIMIT 1', [orders[0].id]);
    await db.query('UPDATE products SET name = $1, price = price + 50 WHERE id = 2', ['Nome Novo']);
    const { rows: after } = await db.query('SELECT product_name, unit_price, line_total FROM order_items WHERE order_id = $1 ORDER BY id LIMIT 1', [orders[0].id]);
    assert.deepEqual(after, before);
  });
});
