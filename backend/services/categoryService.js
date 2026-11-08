const db = require('../config/database');
const AppError = require('../utils/AppError');

const CATEGORY_COLUMNS = 'id, name, active';

async function list({ includeInactive = false } = {}) {
  const where = includeInactive ? '' : 'WHERE active = TRUE';
  const { rows } = await db.query(`SELECT ${CATEGORY_COLUMNS} FROM categories ${where} ORDER BY name`);
  return rows;
}

async function findById(id, { includeInactive = false } = {}) {
  const { rows } = await db.query(`SELECT ${CATEGORY_COLUMNS} FROM categories WHERE id = $1`, [id]);
  if (rows.length === 0 || (!rows[0].active && !includeInactive)) {
    throw new AppError(404, 'Categoria não encontrada.');
  }
  return rows[0];
}

async function create({ name }) {
  const { rows } = await db.query(
    `INSERT INTO categories (name) VALUES ($1) RETURNING ${CATEGORY_COLUMNS}`,
    [name],
  );
  return rows[0];
}

async function lockForUpdate(client, id) {
  const { rows } = await client.query('SELECT id, active FROM categories WHERE id = $1 FOR UPDATE', [id]);
  if (rows.length === 0) {
    throw new AppError(404, 'Categoria não encontrada.');
  }
  return rows[0];
}

async function assertNoActiveProducts(client, categoryId) {
  const { rows } = await client.query(
    'SELECT COUNT(*)::int AS total FROM products WHERE category_id = $1 AND active = TRUE',
    [categoryId],
  );
  if (rows[0].total > 0) {
    throw new AppError(
      409,
      `Não é possível desativar a categoria: existem ${rows[0].total} produto(s) ativo(s) nela.`,
    );
  }
}

async function update(id, data) {
  return db.withTransaction(async (client) => {
    await lockForUpdate(client, id);

    if (data.active === false) {
      await assertNoActiveProducts(client, id);
    }

    const assignments = [];
    const params = [id];
    if (data.name !== undefined) {
      params.push(data.name);
      assignments.push(`name = $${params.length}`);
    }
    if (data.active !== undefined) {
      params.push(data.active);
      assignments.push(`active = $${params.length}`);
    }

    const { rows } = await client.query(
      `UPDATE categories SET ${assignments.join(', ')} WHERE id = $1 RETURNING ${CATEGORY_COLUMNS}`,
      params,
    );
    return rows[0];
  });
}

async function deactivate(id) {
  return update(id, { active: false });
}

async function lockSharedForProduct(client, id) {
  const { rows } = await client.query('SELECT id, active FROM categories WHERE id = $1 FOR SHARE', [id]);
  return rows[0] || null;
}

module.exports = { list, findById, create, update, deactivate, lockSharedForProduct };
