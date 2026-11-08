const db = require('../config/database');
const env = require('../config/env');
const AppError = require('../utils/AppError');
const { escapeLike } = require('../utils/validation');

const MOVEMENT_COLUMNS = `
  id, product_id, movement_type AS type, quantity, previous_stock,
  resulting_stock, reason, user_id, order_id, created_at`;

const STATUS_SQL = `
  CASE
    WHEN p.stock = 0 THEN 'out'
    WHEN p.stock <= $1 THEN 'low'
    ELSE 'ok'
  END`;

function assertPositiveInteger(value, field) {
  if (!Number.isInteger(value) || value <= 0) {
    throw new AppError(400, 'Dados inválidos.', [
      { field, message: 'Deve ser um número inteiro maior que zero.' },
    ]);
  }
}

async function applyMovement(client, input) {
  const { productId, type, quantity, newStock, reason = null, userId = null, orderId = null } = input;

  const locked = await client.query('SELECT id, stock FROM products WHERE id = $1 FOR UPDATE', [productId]);
  if (locked.rows.length === 0) {
    throw new AppError(404, 'Produto não encontrado.');
  }
  const previousStock = locked.rows[0].stock;

  let movedQuantity;
  let resultingStock;

  if (type === 'entry') {
    assertPositiveInteger(quantity, 'quantity');
    movedQuantity = quantity;
    resultingStock = previousStock + quantity;
  } else if (type === 'exit') {
    assertPositiveInteger(quantity, 'quantity');
    if (quantity > previousStock) {
      throw new AppError(422, 'Estoque insuficiente para a operação.', [
        {
          field: 'quantity',
          message: `Estoque disponível: ${previousStock}. Quantidade solicitada: ${quantity}.`,
          product_id: productId,
          available: previousStock,
          requested: quantity,
        },
      ]);
    }
    movedQuantity = quantity;
    resultingStock = previousStock - quantity;
  } else if (type === 'adjustment') {
    if (!Number.isInteger(newStock) || newStock < 0) {
      throw new AppError(400, 'Dados inválidos.', [
        { field: 'new_stock', message: 'Deve ser um número inteiro maior ou igual a zero.' },
      ]);
    }
    if (newStock === previousStock) {
      throw new AppError(422, 'O novo saldo é igual ao saldo atual. Nenhum ajuste é necessário.', [
        { field: 'new_stock', message: `Saldo atual: ${previousStock}.` },
      ]);
    }
    movedQuantity = Math.abs(newStock - previousStock);
    resultingStock = newStock;
  } else {
    throw new Error(`Tipo de movimentação desconhecido: ${type}`);
  }

  await client.query('UPDATE products SET stock = $2 WHERE id = $1', [productId, resultingStock]);

  const inserted = await client.query(
    `INSERT INTO stock_movements
       (product_id, movement_type, quantity, previous_stock, resulting_stock, reason, user_id, order_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
     RETURNING ${MOVEMENT_COLUMNS}`,
    [productId, type, movedQuantity, previousStock, resultingStock, reason, userId, orderId],
  );
  return inserted.rows[0];
}

const registerEntry = (client, { productId, quantity, reason = null, userId = null }) =>
  applyMovement(client, { productId, type: 'entry', quantity, reason, userId });

const registerExit = (client, { productId, quantity, reason = null, userId = null, orderId = null }) =>
  applyMovement(client, {
    productId,
    type: 'exit',
    quantity,
    reason: reason || (orderId ? `Venda - pedido #${orderId}` : null),
    userId,
    orderId,
  });

const registerAdjustment = (client, { productId, newStock, reason, userId = null }) =>
  applyMovement(client, { productId, type: 'adjustment', newStock, reason, userId });

async function listBalances({ status, search } = {}) {
  const params = [env.lowStockThreshold];
  const conditions = [];

  if (search) {
    params.push(`%${escapeLike(search)}%`);
    conditions.push(`(name ILIKE $${params.length} OR code ILIKE $${params.length})`);
  }
  if (status) {
    params.push(status);
    conditions.push(`status = $${params.length}`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const { rows } = await db.query(
    `SELECT * FROM (
       SELECT p.id, p.code, p.name, p.category_id, c.name AS category_name,
              p.stock, $1::int AS min_stock, ${STATUS_SQL} AS status, p.active
       FROM products p
       JOIN categories c ON c.id = p.category_id
     ) AS balances
     ${where}
     ORDER BY name`,
    params,
  );
  return rows;
}

async function getSummary() {
  const { rows } = await db.query(
    `SELECT
       COUNT(*)::int AS total_products,
       COUNT(*) FILTER (WHERE active)::int AS active_products,
       COUNT(*) FILTER (WHERE active AND stock > 0 AND stock <= $1)::int AS low_stock,
       COUNT(*) FILTER (WHERE active AND stock = 0)::int AS out_of_stock
     FROM products`,
    [env.lowStockThreshold],
  );
  return { ...rows[0], low_stock_threshold: env.lowStockThreshold };
}

const UPPER_BOUND_OPERATOR = { date: '<', local: '<=', instant: '<=' };

function createParams() {
  const values = [];
  let zoneRef;
  return {
    values,
    add(value) {
      values.push(value);
      return `$${values.length}`;
    },
    zone() {
      if (!zoneRef) {
        values.push(env.appTimezone);
        zoneRef = `$${values.length}`;
      }
      return zoneRef;
    },
  };
}

function boundExpression(bound, side, params) {
  const valueRef = params.add(bound.value);
  if (bound.kind === 'date') {
    return side === 'lower'
      ? `(${valueRef}::date)::timestamp AT TIME ZONE ${params.zone()}`
      : `((${valueRef}::date) + 1)::timestamp AT TIME ZONE ${params.zone()}`;
  }
  if (bound.kind === 'local') {
    return `${valueRef}::timestamp AT TIME ZONE ${params.zone()}`;
  }
  return `${valueRef}::timestamptz`;
}

async function assertValidRange(from, to) {
  const params = createParams();
  const lower = boundExpression(from, 'lower', params);
  const upper = boundExpression(to, 'upper', params);
  const invertedOperator = to.kind === 'date' ? '>=' : '>';
  const { rows } = await db.query(
    `SELECT (${lower}) ${invertedOperator} (${upper}) AS inverted`,
    params.values,
  );
  if (rows[0].inverted) {
    throw new AppError(400, 'Intervalo de datas inválido.', [
      { field: 'to', message: 'Deve ser igual ou posterior a "from".' },
    ]);
  }
}

async function listMovements({ productId, type, from, to, limit, offset }) {
  if (from && to) {
    await assertValidRange(from, to);
  }

  const params = createParams();
  const conditions = [];

  if (productId) {
    conditions.push(`m.product_id = ${params.add(productId)}`);
  }
  if (type) {
    conditions.push(`m.movement_type = ${params.add(type)}`);
  }
  if (from) {
    conditions.push(`m.created_at >= ${boundExpression(from, 'lower', params)}`);
  }
  if (to) {
    conditions.push(`m.created_at ${UPPER_BOUND_OPERATOR[to.kind]} ${boundExpression(to, 'upper', params)}`);
  }

  const limitRef = params.add(limit);
  const offsetRef = params.add(offset);
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const { rows } = await db.query(
    `SELECT m.id, m.product_id, p.code AS product_code, p.name AS product_name,
            m.movement_type AS type, m.quantity, m.previous_stock, m.resulting_stock,
            m.reason, m.user_id, u.name AS user_name, m.order_id, m.created_at
     FROM stock_movements m
     JOIN products p ON p.id = m.product_id
     LEFT JOIN users u ON u.id = m.user_id
     ${where}
     ORDER BY m.created_at DESC, m.id DESC
     LIMIT ${limitRef} OFFSET ${offsetRef}`,
    params.values,
  );
  return rows;
}

module.exports = {
  applyMovement,
  registerEntry,
  registerExit,
  registerAdjustment,
  listBalances,
  getSummary,
  listMovements,
};
