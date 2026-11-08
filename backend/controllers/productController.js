const productService = require('../services/productService');
const validator = require('../validators/productValidator');
const { parseIdParam, parseQueryBoolean } = require('../utils/validation');

const list = async (req, res) => {
  const filters = validator.validateListQuery(req.query);
  res.json(await productService.list(filters));
};

const getById = async (req, res) => {
  const id = parseIdParam(req.params.id);
  const includeInactive = parseQueryBoolean(req.query.include_inactive);
  res.json(await productService.findById(id, { includeInactive }));
};

const create = async (req, res) => {
  const data = validator.validateCreate(req.body);
  res.status(201).json(await productService.create(data, req.user.id));
};

const update = async (req, res) => {
  const id = parseIdParam(req.params.id);
  const data = validator.validateUpdate(req.body);
  res.json(await productService.update(id, data));
};

const remove = async (req, res) => {
  const id = parseIdParam(req.params.id);
  res.json(await productService.deactivate(id));
};

module.exports = { list, getById, create, update, remove };
