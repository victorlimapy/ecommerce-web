const { describe, it, mock } = require('node:test');
const assert = require('node:assert/strict');
const { errorHandler } = require('../middleware/errorHandler');

function respond(error) {
  const captured = {};
  const res = {
    headersSent: false,
    status(code) {
      captured.status = code;
      return this;
    },
    json(body) {
      captured.body = body;
      return this;
    },
  };
  const silence = mock.method(console, 'error', () => {});
  try {
    errorHandler(error, {}, res, () => {});
  } finally {
    silence.mock.restore();
  }
  return captured;
}

describe('errorHandler: classificação de erros do banco', () => {
  it('falhas reais de conexão viram 503', () => {
    for (const code of ['ECONNREFUSED', 'ETIMEDOUT', '08006', '08001', '57P01']) {
      assert.equal(respond({ code }).status, 503, code);
    }
    assert.equal(respond({ errors: [{ code: 'ECONNREFUSED' }] }).status, 503);
  });

  it('erro de protocolo (08P01), como parâmetros de SQL incorretos, é erro interno e não indisponibilidade', () => {
    const result = respond({ code: '08P01', message: 'bind message supplies 3 parameters' });
    assert.equal(result.status, 500);
    assert.ok(!JSON.stringify(result.body).includes('bind message'));
  });

  it('violações de integridade mantêm os códigos 409, 422 e 400', () => {
    assert.equal(respond({ code: '23505', constraint: 'uq_products_code' }).status, 409);
    assert.equal(respond({ code: '23503' }).status, 409);
    assert.equal(respond({ code: '23514' }).status, 422);
    assert.equal(respond({ code: '22P02' }).status, 400);
  });

  it('erro desconhecido retorna 500 sem expor detalhes internos', () => {
    const result = respond(new Error('detalhe interno sensível'));
    assert.equal(result.status, 500);
    assert.deepEqual(result.body, { message: 'Erro interno do servidor.' });
  });
});
