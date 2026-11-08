const AppError = require('../utils/AppError');
const {
  requireBody,
  createCollector,
  readString,
  readInteger,
  readBoolean,
  readMoney,
  parseQueryInteger,
  parseQueryBoolean,
} = require('../utils/validation');

const readImageUrl = (collector, body) => {
  const value = body.image_url;
  if (value === undefined) return undefined;
  if (value === null || (typeof value === 'string' && value.trim() === '')) return null;
  return readString(collector, body, 'image_url', { max: 500 });
};

const readCommonFields = (collector, body, { required }) => ({
  code: readString(collector, body, 'code', { required, max: 30 }),
  name: readString(collector, body, 'name', { required, max: 150 }),
  category_id: readInteger(collector, body, 'category_id', { required, min: 1 }),
  price: readMoney(collector, body, 'price', { required }),
  image_url: readImageUrl(collector, body),
  active: readBoolean(collector, body, 'active', {}),
});

const validateCreate = (body) => {
  requireBody(body);
  const collector = createCollector();
  const fields = readCommonFields(collector, body, { required: true });
  const stock = readInteger(collector, body, 'stock', { min: 0 });
  collector.finish();

  return {
    ...fields,
    code: fields.code.toUpperCase(),
    image_url: fields.image_url === undefined ? null : fields.image_url,
    active: fields.active === undefined ? true : fields.active,
    stock: stock === undefined ? 0 : stock,
  };
};

const validateUpdate = (body) => {
  requireBody(body);
  const collector = createCollector();

  if (body.stock !== undefined) {
    collector.add('stock', 'O estoque não pode ser alterado aqui. Use os endpoints de /api/stock.');
  }

  const fields = readCommonFields(collector, body, { required: false });
  collector.finish();

  if (fields.code !== undefined) fields.code = fields.code.toUpperCase();

  const cleaned = Object.fromEntries(Object.entries(fields).filter(([, value]) => value !== undefined));
  if (Object.keys(cleaned).length === 0) {
    throw new AppError(400, 'Informe ao menos um campo para atualizar.');
  }
  return cleaned;
};

const validateListQuery = (query) => {
  const collector = createCollector();
  const categoryId = parseQueryInteger(collector, query.category_id, 'category_id', { min: 1 });

  let search;
  if (query.search !== undefined) {
    if (typeof query.search !== 'string') {
      collector.add('search', 'Deve ser um texto.');
    } else if (query.search.trim().length > 100) {
      collector.add('search', 'Deve ter no máximo 100 caracteres.');
    } else {
      search = query.search.trim() || undefined;
    }
  }
  collector.finish();

  return { search, categoryId, includeInactive: parseQueryBoolean(query.include_inactive) };
};

module.exports = { validateCreate, validateUpdate, validateListQuery };
