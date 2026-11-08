const db = require('../config/database');
const AppError = require('../utils/AppError');
const { escapeLike } = require('../utils/validation');
const categoryService = require('./categoryService');
const stockService = require('./stockService');

const SELECT_PRODUCT = `
  SELECT p.id, p.code, p.name, p.category_id, c.name AS category_name,
         p.price, p.stock, p.image_url, p.active
  FROM products p
  JOIN categories c ON c.id = p.category_id`;

const UPDATABLE_COLUMNS = ['code', 'name', 'category_id', 'price', 'image_url', 'active'];

async function list({ search, categoryId, includeInactive = false } = {}) {
  const conditions = [];
  const params = [];

  if (!includeInactive) {
    conditions.push('p.active = TRUE');
  }
  if (search) {
    params.push(`%${escapeLike(search)}%`);
    conditions.push(`p.name ILIKE $${params.length}`);
  }
  if (categoryId) {
    params.push(categoryId);
    conditions.push(`p.category_id = $${params.length}`);
  }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';
  const { rows } = await db.query(`${SELECT_PRODUCT} ${where} ORDER BY p.name`, params);
  return rows;
}

async function fetchProduct(executor, id) {
  const { rows } = await executor.query(`${SELECT_PRODUCT} WHERE p.id = $1`, [id]);
  return rows[0] || null;
}

async function findById(id, { includeInactive = false } = {}) {
  const product = await fetchProduct(db, id);
  if (!product || (!product.active && !includeInactive)) {
    throw new AppError(404, 'Produto não encontrado.');
  }
  return product;
}

const MAX_UPDATE_ATTEMPTS = 3;

class ConcurrentCategoryChange extends Error {}

function categoryMissingError() {
  return new AppError(422, 'Categoria informada não existe.', [
    { field: 'category_id', message: 'Categoria inexistente.' },
  ]);
}

function categoryInactiveError() {
  return new AppError(422, 'Categoria informada está desativada.', [
    { field: 'category_id', message: 'Categoria desativada.' },
  ]);
}

async function assertCategoryUsable(client, categoryId, productWillBeActive) {
  const category = await categoryService.lockSharedForProduct(client, categoryId);
  if (!category) {
    throw categoryMissingError();
  }
  if (productWillBeActive && !category.active) {
    throw categoryInactiveError();
  }
}

async function create(data, userId) {
  return db.withTransaction(async (client) => {
    await assertCategoryUsable(client, data.category_id, data.active);

    const inserted = await client.query(
      `INSERT INTO products (code, name, category_id, price, stock, image_url, active)
       VALUES ($1, $2, $3, $4, 0, $5, $6)
       RETURNING id`,
      [data.code, data.name, data.category_id, data.price, data.image_url, data.active],
    );
    const productId = inserted.rows[0].id;

    if (data.stock > 0) {
      await stockService.registerEntry(client, {
        productId,
        quantity: data.stock,
        reason: 'Estoque inicial',
        userId,
      });
    }

    return fetchProduct(client, productId);
  });
}

async function lockProduct(client, id) {
  const { rows } = await client.query(
    'SELECT id, category_id, active FROM products WHERE id = $1 FOR UPDATE',
    [id],
  );
  return rows[0] || null;
}

async function updateOnce(client, id, data) {
  const peek = await client.query('SELECT category_id FROM products WHERE id = $1', [id]);
  if (peek.rows.length === 0) {
    throw new AppError(404, 'Produto não encontrado.');
  }

  const needsCategoryLock = data.category_id !== undefined || data.active === true;
  const categoryId = data.category_id !== undefined ? data.category_id : peek.rows[0].category_id;

  let category = null;
  if (needsCategoryLock) {
    category = await categoryService.lockSharedForProduct(client, categoryId);
    if (!category) {
      throw categoryMissingError();
    }
  }

  const current = await lockProduct(client, id);
  if (!current) {
    throw new AppError(404, 'Produto não encontrado.');
  }
  if (needsCategoryLock && data.category_id === undefined && current.category_id !== categoryId) {
    throw new ConcurrentCategoryChange();
  }

  const willBeActive = data.active !== undefined ? data.active : current.active;
  if (category && willBeActive && !category.active) {
    throw categoryInactiveError();
  }

  const assignments = [];
  const params = [id];
  for (const column of UPDATABLE_COLUMNS) {
    if (data[column] !== undefined) {
      params.push(data[column]);
      assignments.push(`${column} = $${params.length}`);
    }
  }

  await client.query(`UPDATE products SET ${assignments.join(', ')} WHERE id = $1`, params);
  return fetchProduct(client, id);
}

async function update(id, data) {
  for (let attempt = 1; attempt <= MAX_UPDATE_ATTEMPTS; attempt += 1) {
    try {
      return await db.withTransaction((client) => updateOnce(client, id, data));
    } catch (error) {
      if (!(error instanceof ConcurrentCategoryChange)) throw error;
    }
  }
  throw new AppError(409, 'O produto foi alterado por outra operação ao mesmo tempo. Tente novamente.');
}

async function deactivate(id) {
  const { rows } = await db.query('UPDATE products SET active = FALSE WHERE id = $1 RETURNING id', [id]);
  if (rows.length === 0) {
    throw new AppError(404, 'Produto não encontrado.');
  }
  return fetchProduct(db, id);
}

async function findByIdsForUpdate(client, ids) {
  const { rows } = await client.query(
    `SELECT id, code, name, price, stock, active
     FROM products
     WHERE id = ANY($1::int[])
     ORDER BY id
     FOR UPDATE`,
    [ids],
  );
  return rows;
}

module.exports = { list, findById, create, update, deactivate, findByIdsForUpdate };
