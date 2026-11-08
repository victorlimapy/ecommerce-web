const adminWhenRequested = (auth) => (req, res, next) => {
  if (req.query.include_inactive !== 'true') return next();

  return auth.authenticate(req, res, (error) => {
    if (error) return next(error);
    return auth.requireAdmin(req, res, next);
  });
};

module.exports = adminWhenRequested;
