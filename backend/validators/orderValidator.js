const {
  requireBody,
  createCollector,
  readInteger,
  parseQueryInteger,
} = require('../utils/validation');

const MAX_ITEMS = 50;
const MAX_QUANTITY_PER_ITEM = 1000;
const ORDER_STATUSES = ['Concluído', 'Cancelado'];
const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;

const validateCreate = (body) => {
  requireBody(body);
  const collector = createCollector();

  if (!Array.isArray(body.items)) {
    collector.add('items', 'Deve ser uma lista de itens.');
    collector.finish();
  }
  if (body.items.length === 0) {
    collector.add('items', 'O pedido precisa ter ao menos um item.');
  } else if (body.items.length > MAX_ITEMS) {
    collector.add('items', `O pedido pode ter no máximo ${MAX_ITEMS} itens.`);
  }
  collector.finish();

  const quantities = new Map();
  let index = 0;
  while (index < body.items.length) {
    const raw = body.items[index];
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
      collector.add(`items[${index}]`, 'Deve ser um objeto { product_id, quantity }.');
      index += 1;
      continue;
    }
    const itemCollector = { add: (field, message) => collector.add(`items[${index}].${field}`, message) };
    const productId = readInteger(itemCollector, raw, 'product_id', { required: true, min: 1 });
    const quantity = readInteger(itemCollector, raw, 'quantity', {
      required: true,
      min: 1,
      max: MAX_QUANTITY_PER_ITEM,
    });
    if (productId !== undefined && quantity !== undefined) {
      quantities.set(productId, (quantities.get(productId) || 0) + quantity);
    }
    index += 1;
  }
  collector.finish();

  const items = [...quantities.entries()]
    .map(([productId, quantity]) => ({ productId, quantity }))
    .sort((a, b) => a.productId - b.productId);

  const overLimit = items.filter((item) => item.quantity > MAX_QUANTITY_PER_ITEM);
  if (overLimit.length > 0) {
    overLimit.forEach((item) =>
      collector.add('items', `Quantidade total do produto ${item.productId} excede ${MAX_QUANTITY_PER_ITEM}.`),
    );
    collector.finish();
  }

  return { items };
};

const validateListQuery = (query, { admin = false } = {}) => {
  const collector = createCollector();

  const limit = parseQueryInteger(collector, query.limit, 'limit', { min: 1, max: MAX_LIMIT });
  const offset = parseQueryInteger(collector, query.offset, 'offset', { min: 0 });

  let status;
  let userId;
  if (admin) {
    if (query.status !== undefined) {
      if (!ORDER_STATUSES.includes(query.status)) {
        collector.add('status', `Deve ser um dos valores: ${ORDER_STATUSES.join(', ')}.`);
      } else {
        status = query.status;
      }
    }
    userId = parseQueryInteger(collector, query.user_id, 'user_id', { min: 1 });
  }

  collector.finish();
  return { limit: limit ?? DEFAULT_LIMIT, offset: offset ?? 0, status, userId };
};

module.exports = { validateCreate, validateListQuery };
