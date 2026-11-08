const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const { db, resetDatabase, loadUserIds } = require('./helpers');
const stockService = require('../services/stockService');

const RECONCILIATION_SQL = `
  SELECT p.id, p.stock AS balance,
         COALESCE(SUM(CASE m.movement_type
                        WHEN 'entry' THEN m.quantity
                        WHEN 'exit' THEN -m.quantity
                        ELSE m.resulting_stock - m.previous_stock
                      END), 0)::int AS balance_from_history
  FROM products p
  LEFT JOIN stock_movements m ON m.product_id = p.id
  GROUP BY p.id, p.stock
  HAVING p.stock <> COALESCE(SUM(CASE m.movement_type
                                   WHEN 'entry' THEN m.quantity
                                   WHEN 'exit' THEN -m.quantity
                                   ELSE m.resulting_stock - m.previous_stock
                                 END), 0)
  ORDER BY p.id`;

let adminId;
let clientId;

async function inRolledBackTransaction(work) {
  const marker = new Error('rollback proposital');
  try {
    await db.withTransaction(async (client) => {
      await work(client);
      throw marker;
    });
  } catch (error) {
    if (error !== marker) throw error;
  }
}

async function rejectionOf(work) {
  let captured = null;
  await inRolledBackTransaction(async (client) => {
    await client.query('SAVEPOINT attempt');
    try {
      await work(client);
    } catch (error) {
      captured = error;
      await client.query('ROLLBACK TO SAVEPOINT attempt');
    }
  });
  assert.ok(captured, 'o banco deveria ter recusado a operação');
  return captured;
}

before(async () => {
  await resetDatabase();
  const ids = await loadUserIds();
  adminId = ids.admin;
  clientId = ids.client;
});

after(async () => {
  await db.pool.end();
});

describe('Garantias ESTRUTURAIS do banco: valem para qualquer cliente, mesmo SQL direto sem passar pela API', () => {
  const cases = [
    ['estoque negativo', (c) => c.query('UPDATE products SET stock = -1 WHERE id = 1'), '23514', 'products_stock_check'],
    ['preço negativo', (c) => c.query('UPDATE products SET price = -0.01 WHERE id = 1'), '23514', 'products_price_check'],
    ['código de produto duplicado', (c) => c.query("UPDATE products SET code = 'PROD002' WHERE id = 1"), '23505', 'uq_products_code'],
    ['produto em categoria inexistente', (c) => c.query('UPDATE products SET category_id = 99999 WHERE id = 1'), '23503', null],
    ['apagar categoria que possui produtos', (c) => c.query('DELETE FROM categories WHERE id = 1'), '23503', null],
    ['perfil de usuário inválido', (c) => c.query("UPDATE users SET role = 'root' WHERE id = 1"), '23514', null],
    ['e-mail duplicado ignorando maiúsculas', (c) => c.query("UPDATE users SET email = 'ADMIN@LOJA.COM' WHERE id = 2"), '23505', 'uq_users_email'],
    [
      'movimentação com contas que não fecham (saída de 5 de 15 resultando em 99)',
      (c) => c.query(
        `INSERT INTO stock_movements (product_id, movement_type, quantity, previous_stock, resulting_stock, reason)
         VALUES (1, 'exit', 5, 15, 99, 'x')`,
      ),
      '23514',
      'ck_stock_movements_balance',
    ],
    [
      'saída sem motivo',
      (c) => c.query(
        `INSERT INTO stock_movements (product_id, movement_type, quantity, previous_stock, resulting_stock)
         VALUES (1, 'exit', 1, 15, 14)`,
      ),
      '23514',
      'ck_stock_movements_reason',
    ],
    [
      'pedido cujo total não é subtotal menos desconto',
      (c) => c.query(`INSERT INTO orders (user_id, subtotal, discount, total) VALUES (${2}, 100, 10, 100)`),
      '23514',
      'ck_orders_total',
    ],
    [
      'item de pedido com quantidade zero',
      async (c) => {
        const order = await c.query(`INSERT INTO orders (user_id, subtotal, total) VALUES (2, 10, 10) RETURNING id`);
        await c.query(
          `INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price)
           VALUES ($1, 1, 'x', 0, 10)`,
          [order.rows[0].id],
        );
      },
      '23514',
      null,
    ],
    [
      'gravar manualmente o total da linha (coluna calculada)',
      async (c) => {
        const order = await c.query(`INSERT INTO orders (user_id, subtotal, total) VALUES (2, 10, 10) RETURNING id`);
        await c.query(
          `INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price, line_total)
           VALUES ($1, 1, 'x', 1, 10, 999)`,
          [order.rows[0].id],
        );
      },
      '428C9',
      null,
    ],
  ];

  for (const [name, work, code, constraint] of cases) {
    it(`recusa: ${name}`, async () => {
      const error = await rejectionOf(work);
      assert.equal(error.code, code, error.message);
      if (constraint) assert.equal(error.constraint, constraint);
    });
  }

  it('o gatilho de updated_at atualiza a data em qualquer UPDATE, inclusive direto no banco', async () => {
    await inRolledBackTransaction(async (client) => {
      const before = await client.query('SELECT updated_at FROM products WHERE id = 1');
      await client.query('SELECT pg_sleep(0.01)');
      await client.query("UPDATE products SET name = 'Outro nome' WHERE id = 1");
      const after = await client.query('SELECT updated_at FROM products WHERE id = 1');
      assert.ok(after.rows[0].updated_at >= before.rows[0].updated_at);
    });
  });
});

describe('Garantias OPERACIONAIS: o banco ACEITA estas situações; só o código (serviço + transação) as evita', () => {
  it('alterar o saldo do produto direto no banco é aceito e não gera movimentação', async () => {
    await inRolledBackTransaction(async (client) => {
      const movementsBefore = await client.query('SELECT COUNT(*)::int AS total FROM stock_movements WHERE product_id = 2');
      await client.query('UPDATE products SET stock = 99 WHERE id = 2');
      const movementsAfter = await client.query('SELECT COUNT(*)::int AS total FROM stock_movements WHERE product_id = 2');
      assert.equal(movementsAfter.rows[0].total, movementsBefore.rows[0].total);
      const divergent = await client.query(RECONCILIATION_SQL);
      assert.deepEqual(divergent.rows.map((row) => row.id), [2]);
    });
  });

  it('registrar movimentação sem alterar o saldo é aceito: histórico e saldo passam a divergir', async () => {
    await inRolledBackTransaction(async (client) => {
      await client.query(
        `INSERT INTO stock_movements (product_id, movement_type, quantity, previous_stock, resulting_stock, reason)
         VALUES (3, 'exit', 2, 8, 6, 'sem atualizar o saldo')`,
      );
      const divergent = await client.query(RECONCILIATION_SQL);
      assert.deepEqual(divergent.rows.map((row) => row.id), [3]);
    });
  });

  it('o saldo anterior informado na movimentação não é conferido com o saldo real do produto', async () => {
    await inRolledBackTransaction(async (client) => {
      const real = await client.query('SELECT stock FROM products WHERE id = 3');
      assert.equal(real.rows[0].stock, 8);
      const inserted = await client.query(
        `INSERT INTO stock_movements (product_id, movement_type, quantity, previous_stock, resulting_stock, reason)
         VALUES (3, 'exit', 1, 50, 49, 'saldo anterior inventado') RETURNING id`,
      );
      assert.ok(inserted.rows[0].id);
    });
  });

  it('a direção de um ajuste não é verificada: a mesma quantidade vale para subir ou descer', async () => {
    await inRolledBackTransaction(async (client) => {
      const down = await client.query(
        `INSERT INTO stock_movements (product_id, movement_type, quantity, previous_stock, resulting_stock, reason)
         VALUES (4, 'adjustment', 5, 10, 5, 'descendo') RETURNING id`,
      );
      const up = await client.query(
        `INSERT INTO stock_movements (product_id, movement_type, quantity, previous_stock, resulting_stock, reason)
         VALUES (4, 'adjustment', 5, 10, 15, 'subindo') RETURNING id`,
      );
      assert.ok(down.rows[0].id && up.rows[0].id);
    });
  });

  it('o histórico de movimentações pode ser alterado e apagado por SQL: não há imutabilidade no banco', async () => {
    await inRolledBackTransaction(async (client) => {
      const updated = await client.query("UPDATE stock_movements SET reason = 'adulterado' WHERE product_id = 1");
      assert.ok(updated.rowCount > 0);
      const deleted = await client.query('DELETE FROM stock_movements WHERE product_id = 1');
      assert.ok(deleted.rowCount > 0);
    });
  });

  it('o subtotal do pedido não precisa bater com a soma dos itens', async () => {
    await inRolledBackTransaction(async (client) => {
      const order = await client.query(
        `INSERT INTO orders (user_id, subtotal, total) VALUES ($1, 1000, 1000) RETURNING id`,
        [clientId],
      );
      await client.query(
        `INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price)
         VALUES ($1, 1, 'Teclado', 1, 10)`,
        [order.rows[0].id],
      );
      const sums = await client.query(
        `SELECT o.subtotal, SUM(i.line_total) AS items_total
         FROM orders o JOIN order_items i ON i.order_id = o.id
         WHERE o.id = $1 GROUP BY o.subtotal`,
        [order.rows[0].id],
      );
      assert.notEqual(sums.rows[0].subtotal, sums.rows[0].items_total);
    });
  });

  it('o desconto não precisa corresponder ao percentual informado', async () => {
    await inRolledBackTransaction(async (client) => {
      const inserted = await client.query(
        `INSERT INTO orders (user_id, subtotal, discount_percent, discount, total)
         VALUES ($1, 400, 50, 0, 400) RETURNING id`,
        [clientId],
      );
      assert.ok(inserted.rows[0].id);
    });
  });

  it('o preço e o nome gravados no item não precisam coincidir com os do produto: a cópia é feita pelo código', async () => {
    await inRolledBackTransaction(async (client) => {
      const order = await client.query(
        `INSERT INTO orders (user_id, subtotal, total) VALUES ($1, 1, 1) RETURNING id`,
        [clientId],
      );
      const inserted = await client.query(
        `INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price)
         VALUES ($1, 1, 'Nome qualquer', 1, 0.01) RETURNING id`,
        [order.rows[0].id],
      );
      assert.ok(inserted.rows[0].id);
    });
  });
});

describe('Garantias OPERACIONAIS cumpridas pelo stockService dentro de transações', () => {
  it('após entradas, saídas e ajustes pelo serviço, saldo e histórico fecham em todos os produtos', async () => {
    await db.withTransaction(async (client) => {
      await stockService.registerEntry(client, { productId: 1, quantity: 7, reason: 'Reposição', userId: adminId });
      await stockService.registerExit(client, { productId: 2, quantity: 4, reason: 'Avaria', userId: adminId });
      await stockService.registerAdjustment(client, { productId: 3, newStock: 20, reason: 'Inventário', userId: adminId });
      await stockService.registerAdjustment(client, { productId: 5, newStock: 1, reason: 'Inventário', userId: adminId });
    });
    const divergent = await db.query(RECONCILIATION_SQL);
    assert.deepEqual(divergent.rows, []);
  });

  it('cada movimentação registra como saldo anterior o saldo real no momento da operação', async () => {
    const before = (await db.query('SELECT stock FROM products WHERE id = 6')).rows[0].stock;
    const movement = await db.withTransaction((client) =>
      stockService.registerExit(client, { productId: 6, quantity: 3, reason: 'Teste', userId: adminId }),
    );
    assert.equal(movement.previous_stock, before);
    assert.equal(movement.resulting_stock, before - 3);
    assert.equal((await db.query('SELECT stock FROM products WHERE id = 6')).rows[0].stock, before - 3);
  });

  it('uma falha no meio de uma sequência desfaz saldo e histórico juntos, mantendo a conciliação', async () => {
    await assert.rejects(
      db.withTransaction(async (client) => {
        await stockService.registerEntry(client, { productId: 8, quantity: 10, reason: 'Será desfeita', userId: adminId });
        await stockService.registerExit(client, { productId: 7, quantity: 1, reason: 'Sem saldo', userId: adminId });
      }),
      (error) => error.statusCode === 422,
    );
    assert.deepEqual((await db.query(RECONCILIATION_SQL)).rows, []);
    assert.equal((await db.query('SELECT stock FROM products WHERE id = 8')).rows[0].stock, 5);
  });
});
