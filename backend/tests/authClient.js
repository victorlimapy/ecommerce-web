const { startServer, db, resetDatabase } = require('./helpers');

const createBearerClient = (baseUrl) => async (method, url, { token, body, headers = {} } = {}) => {
  const finalHeaders = { ...headers };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  if (body !== undefined) finalHeaders['Content-Type'] = 'application/json';

  const response = await fetch(`${baseUrl}${url}`, {
    method,
    headers: finalHeaders,
    body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await response.text();
  return { status: response.status, body: text ? JSON.parse(text) : null };
};

const DEMO = {
  admin: { email: 'admin@loja.com', password: 'Admin@123' },
  client: { email: 'cliente@loja.com', password: 'Cliente@123' },
};

const loginAs = async (api, role) => {
  const res = await api('POST', '/api/auth/login', { body: DEMO[role] });
  if (res.status !== 200) throw new Error(`Login de ${role} falhou: ${res.status}`);
  return res.body.token;
};

module.exports = { startServer, db, resetDatabase, createBearerClient, loginAs, DEMO };
