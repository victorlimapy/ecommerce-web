const db = require('../config/database');
const stockService = require('../services/stockService');
const validator = require('../validators/stockValidator');

const listBalances = async (req, res) => {
  const filters = validator.validateBalancesQuery(req.query);
  res.json(await stockService.listBalances(filters));
};

const getSummary = async (req, res) => {
  res.json(await stockService.getSummary());
};

const listMovements = async (req, res) => {
  const filters = validator.validateMovementsQuery(req.query);
  res.json(await stockService.listMovements(filters));
};

const createEntry = async (req, res) => {
  const input = validator.validateEntry(req.body);
  const movement = await db.withTransaction((client) =>
    stockService.registerEntry(client, { ...input, userId: req.user.id }),
  );
  res.status(201).json(movement);
};

const createExit = async (req, res) => {
  const input = validator.validateExit(req.body);
  const movement = await db.withTransaction((client) =>
    stockService.registerExit(client, { ...input, userId: req.user.id }),
  );
  res.status(201).json(movement);
};

const createAdjustment = async (req, res) => {
  const input = validator.validateAdjustment(req.body);
  const movement = await db.withTransaction((client) =>
    stockService.registerAdjustment(client, { ...input, userId: req.user.id }),
  );
  res.status(201).json(movement);
};

module.exports = { listBalances, getSummary, listMovements, createEntry, createExit, createAdjustment };
