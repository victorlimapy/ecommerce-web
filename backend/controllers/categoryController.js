const categoryService = require('../services/categoryService');
const validator = require('../validators/categoryValidator');
const { parseIdParam } = require('../utils/validation');

const list = async (req, res) => {
  const filters = validator.validateListQuery(req.query);
  res.json(await categoryService.list(filters));
};

const getById = async (req, res) => {
  const id = parseIdParam(req.params.id);
  const includeInactive = validator.validateListQuery(req.query).includeInactive;
  res.json(await categoryService.findById(id, { includeInactive }));
};

const create = async (req, res) => {
  const data = validator.validateCreate(req.body);
  res.status(201).json(await categoryService.create(data));
};

const update = async (req, res) => {
  const id = parseIdParam(req.params.id);
  const data = validator.validateUpdate(req.body);
  res.json(await categoryService.update(id, data));
};

const remove = async (req, res) => {
  const id = parseIdParam(req.params.id);
  res.json(await categoryService.deactivate(id));
};

module.exports = { list, getById, create, update, remove };
