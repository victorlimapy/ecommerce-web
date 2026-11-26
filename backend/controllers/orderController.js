const orderService = require('../services/orderService');
const validator = require('../validators/orderValidator');
const { parseIdParam } = require('../utils/validation');

const create = async (req, res) => {
  const { items } = validator.validateCreate(req.body);
  res.status(201).json(await orderService.create({ userId: req.user.id, items }));
};

const listMine = async (req, res) => {
  const filters = validator.validateListQuery(req.query);
  res.json(await orderService.listByUser(req.user.id, filters));
};

const getById = async (req, res) => {
  const id = parseIdParam(req.params.id);
  res.json(await orderService.findById(id, { user: req.user }));
};

const listAll = async (req, res) => {
  const filters = validator.validateListQuery(req.query, { admin: true });
  res.json(await orderService.listAll(filters));
};

const getSummary = async (req, res) => {
  res.json(await orderService.getSummary());
};

module.exports = { create, listMine, getById, listAll, getSummary };
