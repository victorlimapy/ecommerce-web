const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const {
  db,
  resetDatabase,
  loadUserIds,
  createAuthStub,
  startServer,
  createClient,
} = require('./helpers');
const env = require('../config/env');
const { validateMovementsQuery } = require('../validators/stockValidator');
const AppError = require('../utils/AppError');

const PRODUCT_ID = 9;
const SAO_PAULO_FIXTURES = [
  ['fx-A', '2026-11-06 23:59:59-03'],
  ['fx-B', '2026-11-07 00:00:00-03'],
  ['fx-C', '2026-11-07 12:00:00-03'],
  ['fx-D', '2026-11-07 23:30:00-03'],
  ['fx-E', '2026-11-07 23:59:59.999-03'],
  ['fx-F', '2026-11-08 00:00:00-03'],
];
const NEW_YORK_FIXTURES = [
  ['ny-1', '2026-11-01T03:59:59Z'],
  ['ny-2', '2026-11-01T04:00:00Z'],
  ['ny-3', '2026-11-02T04:59:59Z'],
  ['ny-4', '2026-11-02T05:00:00Z'],
];

let server;
let api;
let originalTimezone;

async function insertFixtures(fixtures) {
  for (const [label, moment] of fixtures) {
    await db.query(
      `INSERT INTO stock_movements
         (product_id, movement_type, quantity, previous_stock, resulting_stock, reason, created_at)
       VALUES ($1, 'entry', 1, 0, 1, $2, $3::timestamptz)`,
      [PRODUCT_ID, label, moment],
    );
  }
}

async function labelsFor(query) {
  const res = await api('GET', `/api/stock/movements?product_id=${PRODUCT_ID}&limit=500&${query}`, { role: 'admin' });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  return res.body
    .map((movement) => movement.reason)
    .filter((reason) => /^(fx|ny)-/.test(reason))
    .sort();
}

before(async () => {
  originalTimezone = env.appTimezone;
  await resetDatabase();
  await insertFixtures(SAO_PAULO_FIXTURES);
  await insertFixtures(NEW_YORK_FIXTURES);
  server = await startServer(createAuthStub(await loadUserIds()));
  api = createClient(server.baseUrl);
});

after(async () => {
  env.appTimezone = originalTimezone;
  await server.close();
  await db.pool.end();
});

describe('Filtro de datas do histórico: convenção de fuso America/Sao_Paulo', () => {
  before(() => {
    env.appTimezone = 'America/Sao_Paulo';
  });

  it('to somente com data inclui o dia inteiro, inclusive movimentações da noite', async () => {
    const labels = await labelsFor('type=entry&to=2026-11-07');
    assert.deepEqual(labels.filter((l) => l.startsWith('fx-')), ['fx-A', 'fx-B', 'fx-C', 'fx-D', 'fx-E']);
  });

  it('movimentação às 23:30 e às 23:59:59.999 do dia informado em "to" é retornada', async () => {
    const labels = await labelsFor('to=2026-11-07');
    assert.ok(labels.includes('fx-D'));
    assert.ok(labels.includes('fx-E'));
  });

  it('movimentação exatamente à meia-noite do dia seguinte fica de fora de "to"', async () => {
    const labels = await labelsFor('to=2026-11-07');
    assert.ok(!labels.includes('fx-F'));
  });

  it('from e to com o mesmo dia retornam exatamente aquele dia', async () => {
    const labels = await labelsFor('from=2026-11-07&to=2026-11-07');
    assert.deepEqual(labels.filter((l) => l.startsWith('fx-')), ['fx-B', 'fx-C', 'fx-D', 'fx-E']);
  });

  it('from somente com data começa à 00:00 do dia no fuso da aplicação', async () => {
    const labels = await labelsFor('from=2026-11-07');
    assert.deepEqual(labels.filter((l) => l.startsWith('fx-')), ['fx-B', 'fx-C', 'fx-D', 'fx-E', 'fx-F']);
  });

  it('intervalo de dois dias cobre ambos por completo', async () => {
    const labels = await labelsFor('from=2026-11-07&to=2026-11-08');
    assert.deepEqual(labels.filter((l) => l.startsWith('fx-')), ['fx-B', 'fx-C', 'fx-D', 'fx-E', 'fx-F']);
  });

  it('data e hora com deslocamento é um instante exato, inclusivo nas duas pontas', async () => {
    const upTo = await labelsFor(`to=${encodeURIComponent('2026-11-07T12:00:00-03:00')}`);
    assert.deepEqual(upTo.filter((l) => l.startsWith('fx-')), ['fx-A', 'fx-B', 'fx-C']);

    const fromOn = await labelsFor(`from=${encodeURIComponent('2026-11-07T12:00:00-03:00')}`);
    assert.deepEqual(fromOn.filter((l) => l.startsWith('fx-')), ['fx-C', 'fx-D', 'fx-E', 'fx-F']);
  });

  it('sufixo Z equivale ao mesmo instante em UTC', async () => {
    const labels = await labelsFor('to=2026-11-07T15:00:00Z');
    assert.deepEqual(labels.filter((l) => l.startsWith('fx-')), ['fx-A', 'fx-B', 'fx-C']);
  });

  it('o sinal + sem codificação na URL (que o servidor lê como espaço) é tratado como +', async () => {
    const labels = await labelsFor('to=2026-11-07T18:00:00+03:00');
    assert.deepEqual(labels.filter((l) => l.startsWith('fx-')), ['fx-A', 'fx-B', 'fx-C']);
  });

  it('o sinal + codificado como %2B funciona do mesmo modo', async () => {
    const labels = await labelsFor('to=2026-11-07T18:00:00%2B03:00');
    assert.deepEqual(labels.filter((l) => l.startsWith('fx-')), ['fx-A', 'fx-B', 'fx-C']);
  });

  it('data e hora sem deslocamento é interpretada no fuso da aplicação', async () => {
    const labels = await labelsFor('to=2026-11-07T12:00:00');
    assert.deepEqual(labels.filter((l) => l.startsWith('fx-')), ['fx-A', 'fx-B', 'fx-C']);
  });

  it('frações de segundo são respeitadas', async () => {
    const includes = await labelsFor('to=2026-11-07T23:59:59.999');
    assert.ok(includes.includes('fx-E'));
    const excludes = await labelsFor('to=2026-11-07T23:59:59.998');
    assert.ok(!excludes.includes('fx-E'));
    assert.ok(excludes.includes('fx-D'));
  });

  it('parâmetros vazios são ignorados', async () => {
    const labels = await labelsFor('from=&to=');
    assert.equal(labels.filter((l) => l.startsWith('fx-')).length, 6);
  });

  it('o formato de created_at na resposta continua em ISO UTC', async () => {
    const res = await api('GET', `/api/stock/movements?product_id=${PRODUCT_ID}&limit=500&to=2026-11-07`, { role: 'admin' });
    const fixture = res.body.find((movement) => movement.reason === 'fx-D');
    assert.equal(fixture.created_at, '2026-11-08T02:30:00.000Z');
  });
});

describe('Filtro de datas do histórico: o fuso é configurável', () => {
  after(() => {
    env.appTimezone = 'America/Sao_Paulo';
  });

  it('em UTC, o mesmo dia cobre outro intervalo de instantes', async () => {
    env.appTimezone = 'UTC';
    const labels = await labelsFor('from=2026-11-07&to=2026-11-07');
    assert.deepEqual(labels.filter((l) => l.startsWith('fx-')), ['fx-A', 'fx-B', 'fx-C']);
  });

  it('em fuso com horário de verão, o dia de 25 horas é coberto por inteiro', async () => {
    env.appTimezone = 'America/New_York';
    const labels = await labelsFor('from=2026-11-01&to=2026-11-01');
    assert.deepEqual(labels.filter((l) => l.startsWith('ny-')), ['ny-2', 'ny-3']);
  });
});

describe('Filtro de datas do histórico: validação', () => {
  before(() => {
    env.appTimezone = 'America/Sao_Paulo';
  });

  const rejected = [
    ['data inexistente (30 de fevereiro)', 'from=2026-02-30'],
    ['mês 13', 'to=2026-13-01'],
    ['29 de fevereiro em ano não bissexto', 'from=2025-02-29'],
    ['hora 25', `to=${encodeURIComponent('2026-11-07T25:00:00')}`],
    ['minuto 60', `to=${encodeURIComponent('2026-11-07T10:60:00')}`],
    ['deslocamento fora do limite', `to=${encodeURIComponent('2026-11-07T10:00:00+25:00')}`],
    ['texto livre', 'from=ontem'],
    ['formato brasileiro', `from=${encodeURIComponent('07/11/2026')}`],
    ['ano fora da faixa suportada', 'from=1800-01-01'],
  ];
  for (const [name, query] of rejected) {
    it(`rejeita ${name} com 400`, async () => {
      const res = await api('GET', `/api/stock/movements?${query}`, { role: 'admin' });
      assert.equal(res.status, 400);
      assert.ok(res.body.errors.length > 0);
    });
  }

  it('aceita 29 de fevereiro em ano bissexto', async () => {
    const res = await api('GET', '/api/stock/movements?from=2024-02-29&to=2024-02-29', { role: 'admin' });
    assert.equal(res.status, 200);
  });

  it('rejeita intervalo invertido entre dias com 400 apontando o campo to', async () => {
    const res = await api('GET', '/api/stock/movements?from=2026-11-08&to=2026-11-07', { role: 'admin' });
    assert.equal(res.status, 400);
    assert.equal(res.body.errors[0].field, 'to');
  });

  it('rejeita intervalo invertido entre instantes', async () => {
    const from = encodeURIComponent('2026-11-07T12:00:00-03:00');
    const to = encodeURIComponent('2026-11-07T11:59:59-03:00');
    const res = await api('GET', `/api/stock/movements?from=${from}&to=${to}`, { role: 'admin' });
    assert.equal(res.status, 400);
  });

  it('rejeita intervalo invertido ao misturar data e instante', async () => {
    const to = encodeURIComponent('2026-11-06T23:00:00-03:00');
    const res = await api('GET', `/api/stock/movements?from=2026-11-07&to=${to}`, { role: 'admin' });
    assert.equal(res.status, 400);
  });

  it('aceita instantes iguais e o mesmo dia nas duas pontas', async () => {
    const instant = encodeURIComponent('2026-11-07T12:00:00-03:00');
    assert.equal((await api('GET', `/api/stock/movements?from=${instant}&to=${instant}`, { role: 'admin' })).status, 200);
    assert.equal((await api('GET', '/api/stock/movements?from=2026-11-07&to=2026-11-07', { role: 'admin' })).status, 200);
  });

  it('acesso sem autorização continua negado', async () => {
    assert.equal((await api('GET', '/api/stock/movements?to=2026-11-07')).status, 401);
    assert.equal((await api('GET', '/api/stock/movements?to=2026-11-07', { role: 'client' })).status, 403);
  });
});

describe('validateMovementsQuery: forma dos limites', () => {
  it('somente data vira limite de dia inteiro', () => {
    const { from, to } = validateMovementsQuery({ from: '2026-11-07', to: '2026-11-08' });
    assert.deepEqual(from, { kind: 'date', value: '2026-11-07' });
    assert.deepEqual(to, { kind: 'date', value: '2026-11-08' });
  });

  it('data e hora com Z, com deslocamento e sem deslocamento viram tipos distintos', () => {
    assert.deepEqual(validateMovementsQuery({ to: '2026-11-07T12:00:00Z' }).to, {
      kind: 'instant',
      value: '2026-11-07 12:00:00+00:00',
    });
    assert.deepEqual(validateMovementsQuery({ to: '2026-11-07T12:00-03:00' }).to, {
      kind: 'instant',
      value: '2026-11-07 12:00:00-03:00',
    });
    assert.deepEqual(validateMovementsQuery({ to: '2026-11-07 12:00:00 03:00' }).to, {
      kind: 'instant',
      value: '2026-11-07 12:00:00+03:00',
    });
    assert.deepEqual(validateMovementsQuery({ to: '2026-11-07T12:00:00.5' }).to, {
      kind: 'local',
      value: '2026-11-07 12:00:00.5',
    });
  });

  it('data inexistente lança erro de validação', () => {
    assert.throws(
      () => validateMovementsQuery({ from: '2026-02-30' }),
      (error) => error instanceof AppError && error.statusCode === 400,
    );
  });
});
