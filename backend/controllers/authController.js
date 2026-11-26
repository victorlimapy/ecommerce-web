const authService = require('../services/authService');
const validator = require('../validators/authValidator');

const register = async (req, res) => {
  const data = validator.validateRegister(req.body);
  res.status(201).json(await authService.register(data));
};

const login = async (req, res) => {
  const data = validator.validateLogin(req.body);
  res.json(await authService.login(data));
};

const me = async (req, res) => {
  res.json({ user: req.user });
};

module.exports = { register, login, me };
