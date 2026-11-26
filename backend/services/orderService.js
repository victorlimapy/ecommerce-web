const db = require('../config/database');
const env = require('../config/env');
const AppError = require('../utils/AppError');
const stockService = require('./stockService');
const productService = require('./productService');
const { toCents, fromCents, sumCents, multiplyCents, percentOfCents } = require('../utils/money');

const ITEMS_JSON = `
  COALESCE((
    SELECT json_agg(
      json_build_object(
        'product_id', i.product_id,
        'product_name', i.product_name,
        'quantity', i.quantity,
        'unit_price', i.unit_price,
        'line_total', i.line_total
      ) ORDER BY i.id
    )
    FROM order_items i
    WHERE i.order_id = o.id
  ), '[]'::json)`;

const ORDER_SELECT = `
  SELECT o.id, o.user_id, u.name AS user_name, u.email AS user_email,
         o.subtotal, o.discount_percent, o.discount, o.total, o.status, o.created_at,
         ${ITEMS_JSON} AS items
  FROM orders o
  JOIN users u ON u.id = o.user_id`;

function discountPercentFor(subtotalCents) {
  const { minSubtotal, percent } = env.discount;
  if (percent <= 0) return 0;
  return subtotalCents >= toCents(minSubtotal) ? percent : 0;
}

const present = (row, { admin }) => {
  if (admin) return row;
  const { user_name: _name, user_email: _email, ...rest } = row;
  return rest;
};

async function create({ userId, items }) {
  const orderId = await db.withTransaction(async (client) => {
    const productIds = items.map((item) => item.productId);

    const products = await productService.findByIdsForUpdate(client, productIds);
    const byId = new Map(products.map((product) => [product.id, product]));

    const problems = [];
    for (const item of items) {
      const product = byId.get(item.productId);
      if (!product) {
        problems.push({
          field: 'product_id',
          message: 'Produto não encontrado.',
          product_id: item.productId,
        });
      } else if (!product.active) {
        problems.push({
          field: 'product_id',
          message: `Produto indisponível: ${product.name}.`,
          product_id: item.productId,
        });
      } else if (item.quantity > product.stock) {
        problems.push({
          field: 'quantity',
          message: `Estoque insuficiente para ${product.name}. Disponível: ${product.stock}. Solicitado: ${item.quantity}.`,
          product_id: item.productId,
          available: product.stock,
          requested: item.quantity,
        });
      }
    }
    if (problems.length > 0) {
      throw new AppError(422, 'Não foi possível concluir o pedido.', problems);
    }

    const lines = items.map((item) => {
      const product = byId.get(item.productId);
      const unitCents = toCents(product.price);
      return {
        productId: product.id,
        productName: product.name,
        quantity: item.quantity,
        unitPrice: fromCents(unitCents),
        lineCents: multiplyCents(unitCents, item.quantity),
      };
    });

    const subtotalCents = sumCents(lines.map((line) => line.lineCents));
    const discountPercent = discountPercentFor(subtotalCents);
    const discountCents = discountPercent > 0 ? percentOfCents(subtotalCents, discountPercent) : 0;
    const totalCents = subtotalCents - discountCents;

    const { rows } = await client.query(
      `INSERT INTO orders (user_id, subtotal, discount_percent, discount, total)
       VALUES ($1, $2, $3, $4, $5)
       RETURNING id`,
      [userId, fromCents(subtotalCents), discountPercent, fromCents(discountCents), fromCents(totalCents)],
    );
    const newOrderId = rows[0].id;

    for (const line of lines) {
      await client.query(
        `INSERT INTO order_items (order_id, product_id, product_name, quantity, unit_price)
         VALUES ($1, $2, $3, $4, $5)`,
        [newOrderId, line.productId, line.productName, line.quantity, line.unitPrice],
      );
      await stockService.registerExit(client, {
        productId: line.productId,
        quantity: line.quantity,
        userId,
        orderId: newOrderId,
      });
    }

    return newOrderId;
  });

  const { rows } = await db.query(`${ORDER_SELECT} WHERE o.id = $1`, [orderId]);
  return present(rows[0], { admin: false });
}

async function findById(id, { user }) {
  const admin = user.role === 'admin';
  const params = [id];
  let ownership = '';
  if (!admin) {
    params.push(user.id);
    ownership = ' AND o.user_id = $2';
  }
  const { rows } = await db.query(`${ORDER_SELECT} WHERE o.id = $1${ownership}`, params);
  if (rows.length === 0) {
    throw new AppError(404, 'Pedido não encontrado.');
  }
  return present(rows[0], { admin });
}

async function listByUser(userId, { limit, offset }) {
  const { rows } = await db.query(
    `${ORDER_SELECT}
     WHERE o.user_id = $1
     ORDER BY o.created_at DESC, o.id DESC
     LIMIT $2 OFFSET $3`,
    [userId, limit, offset],
  );
  return rows.map((row) => present(row, { admin: false }));
}

async function listAll({ limit, offset, status, userId }) {
  const params = [];
  const conditions = [];
  if (status) {
    params.push(status);
    conditions.push(`o.status = $${params.length}`);
  }
  if (userId) {
    params.push(userId);
    conditions.push(`o.user_id = $${params.length}`);
  }
  params.push(limit, offset);
  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  const { rows } = await db.query(
    `${ORDER_SELECT}
     ${where}
     ORDER BY o.created_at DESC, o.id DESC
     LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return rows;
}

async function getSummary() {
  const { rows } = await db.query(
    `SELECT
       COUNT(*)::int AS total_orders,
       COUNT(*) FILTER (WHERE status = 'Concluído')::int AS completed_orders,
       COUNT(*) FILTER (WHERE status = 'Cancelado')::int AS canceled_orders,
       COALESCE(SUM(total) FILTER (WHERE status = 'Concluído'), 0) AS revenue
     FROM orders`,
  );
  return rows[0];
}

module.exports = { create, findById, listByUser, listAll, getSummary };
