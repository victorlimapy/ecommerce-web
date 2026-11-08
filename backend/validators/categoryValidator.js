const AppError = require('../utils/AppError');
const {
  requireBody,
  createCollector,
  readString,
  readBoolean,
  parseQueryBoolean,
} = require('../utils/validation');

const validateCreate = (body) => {
  requireBody(body);
  const collector = createCollector();
  const name = readString(collector, body, 'name', { required: true, max: 80 });
  collector.finish();
  return { name };
};

const validateUpdate = (body) => {
  requireBody(body);
  const collector = createCollector();
  const data = {
    name: readString(collector, body, 'name', { max: 80 }),
    active: readBoolean(collector, body, 'active', {}),
  };
  collector.finish();

  const cleaned = Object.fromEntries(Object.entries(data).filter(([, value]) => value !== undefined));
  if (Object.keys(cleaned).length === 0) {
    throw new AppError(400, 'Informe ao menos um campo para atualizar: name ou active.');
  }
  return cleaned;
};

const validateListQuery = (query) => ({
  includeInactive: parseQueryBoolean(query.include_inactive),
});

module.exports = { validateCreate, validateUpdate, validateListQuery };
