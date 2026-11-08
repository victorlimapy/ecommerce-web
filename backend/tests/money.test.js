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
const { toCents, fromCents, sumCents, multiplyCents, percentOfCents } = require('../utils/money');

function createRandom(seed) {
  let state = seed;
  return (maximum) => {
    state = (state * 1664525 + 1013904223) % 4294967296;
    return state % (maximum + 1);
  };
}

describe('utils/money: conversão para centavos', () => {
  it('converte números e textos decimais exatamente', () => {
    assert.equal(toCents(199.9), 19990);
    assert.equal(toCents('199.90'), 19990);
    assert.equal(toCents('10'), 1000);
    assert.equal(toCents(0), 0);
    assert.equal(toCents(0.07), 7);
    assert.equal(toCents(1.15), 115);
    assert.equal(toCents(99999999.99), 9999999999);
  });

  it('rejeita valores que não são dinheiro exato, em vez de arredondar em silêncio', () => {
    const invalid = [0.1 + 0.2, 1.005, -1, NaN, Infinity, 1e21, 1e-7, '1,5', '', '1e3', '12.345', null, undefined, {}];
    for (const value of invalid) {
      assert.throws(() => toCents(value), (error) => error instanceof RangeError || error instanceof TypeError, String(value));
    }
  });

  it('ida e volta preserva 200 mil valores aleatórios sem nenhuma diferença', () => {
    const random = createRandom(12345);
    for (let index = 0; index < 200000; index += 1) {
      const cents = random(9999999999);
      assert.equal(toCents(fromCents(cents)), cents);
    }
  });
});

describe('utils/money: aritmética em centavos', () => {
  it('soma e multiplicação são exatas onde number acumula erro', () => {
    assert.notEqual(0.1 + 0.2, 0.3);
    assert.equal(fromCents(sumCents([toCents(0.1), toCents(0.2)])), 0.3);

    const unit = toCents(0.1);
    assert.equal(fromCents(multiplyCents(unit, 3)), 0.3);
    assert.equal(fromCents(multiplyCents(toCents(19.99), 3)), 59.97);
  });

  it('somar itens de pedido em number dá resíduo, em centavos não', () => {
    const items = [[19.99, 3], [0.1, 3], [4.35, 100]];
    const naive = items.reduce((total, [price, quantity]) => total + price * quantity, 0);
    assert.notEqual(naive, 495.27);
    const exact = sumCents(items.map(([price, quantity]) => multiplyCents(toCents(price), quantity)));
    assert.equal(fromCents(exact), 495.27);
  });

  it('percentOfCents arredonda meio centavo para cima, com inteiros', () => {
    assert.equal(percentOfCents(29999, 10), 3000);
    assert.equal(percentOfCents(30000, 10), 3000);
    assert.equal(percentOfCents(29995, 10), 3000);
    assert.equal(percentOfCents(29994, 10), 2999);
    assert.equal(percentOfCents(1001, 12.5), 125);
    assert.equal(percentOfCents(12345, 0), 0);
    assert.equal(percentOfCents(12345, 100), 12345);
  });

  it('corrige casos em que as fórmulas ingênuas em number divergem a 10%', () => {
    const subtotal = 322.15;
    const naive = Math.round(subtotal * 0.1 * 100) / 100;
    const exact = fromCents(percentOfCents(toCents(subtotal), 10));
    assert.equal(naive, 32.21);
    assert.equal(exact, 32.22);

    const toFixedVersion = Number((300.65 * 0.1).toFixed(2));
    assert.equal(toFixedVersion, 30.06);
    assert.equal(fromCents(percentOfCents(toCents(300.65), 10)), 30.07);
  });

  it('rejeita percentual fora de 0 a 100 e valores negativos', () => {
    assert.throws(() => percentOfCents(1000, 100.01), RangeError);
    assert.throws(() => percentOfCents(1000, -1), RangeError);
    assert.throws(() => multiplyCents(1000, -1), RangeError);
    assert.throws(() => sumCents([100, -1]), RangeError);
  });
});

describe('Valores monetários ponta a ponta com o PostgreSQL', () => {
  let server;
  let api;

  before(async () => {
    await resetDatabase();
    server = await startServer(createAuthStub(await loadUserIds()));
    api = createClient(server.baseUrl);
  });

  after(async () => {
    await server.close();
    await db.pool.end();
  });

  it('todas as colunas NUMERIC têm escala 2 e precisão que o parseFloat representa sem perda', async () => {
    const { rows } = await db.query(
      `SELECT table_name, column_name, numeric_precision, numeric_scale
       FROM information_schema.columns
       WHERE table_schema = 'public' AND data_type = 'numeric'
       ORDER BY table_name, column_name`,
    );
    assert.ok(rows.length >= 7);
    for (const column of rows) {
      assert.equal(column.numeric_scale, 2, `${column.table_name}.${column.column_name}`);
      assert.ok(column.numeric_precision <= 15, `${column.table_name}.${column.column_name}`);
    }
  });

  it('o driver devolve NUMERIC como number com o mesmo valor gravado', async () => {
    const { rows } = await db.query("SELECT 199.90::numeric(10,2) AS price, 0.07::numeric(10,2) AS cents");
    assert.equal(typeof rows[0].price, 'number');
    assert.equal(rows[0].price, 199.9);
    assert.equal(rows[0].cents, 0.07);
  });

  it('a aritmética decimal do banco é exata onde a do JavaScript não é', async () => {
    const { rows } = await db.query('SELECT 0.10::numeric + 0.20::numeric AS soma');
    assert.equal(rows[0].soma, 0.3);
    assert.notEqual(0.1 + 0.2, 0.3);
  });

  it('preços limite e com centavos tortuosos fazem o caminho completo sem perder um centavo', async () => {
    const prices = [0.01, 0.07, 1.15, 19.99, 199.9, 322.15, 12345678.91, 99999999.99];
    for (const [index, price] of prices.entries()) {
      const created = await api('POST', '/api/products', {
        role: 'admin',
        body: { code: `MONEY${index}`, name: `Preço ${price}`, category_id: 1, price },
      });
      assert.equal(created.status, 201, JSON.stringify(created.body));
      assert.equal(created.body.price, price);

      const fetched = await api('GET', `/api/products/${created.body.id}`);
      assert.equal(fetched.body.price, price);
      assert.equal(typeof fetched.body.price, 'number');
    }
  });

  it('a API recusa preços com mais de 2 casas e acima do limite da coluna', async () => {
    for (const price of [10.005, 1.005, 100000000, 0.001]) {
      const res = await api('POST', '/api/products', {
        role: 'admin',
        body: { code: 'MONEYBAD', name: 'x', category_id: 1, price },
      });
      assert.equal(res.status, 400, String(price));
    }
  });

  it('resíduo de ponto flutuante de até 1e-6 de centavo é normalizado ao centavo mais próximo (comportamento documentado)', async () => {
    const residue = 0.1 + 0.2;
    assert.notEqual(residue, 0.3);
    const res = await api('POST', '/api/products', {
      role: 'admin',
      body: { code: 'MONEYRESIDUE', name: 'Resíduo', category_id: 1, price: residue },
    });
    assert.equal(res.status, 201);
    assert.equal(res.body.price, 0.3);
  });

  it('a estratégia em centavos satisfaz a restrição total = subtotal - desconto do banco em 300 pedidos aleatórios', async () => {
    const random = createRandom(98765);
    const { rows: users } = await db.query("SELECT id FROM users WHERE role = 'client'");
    const percents = [0, 5, 10, 12.5, 33.33];

    await db.withTransaction(async (client) => {
      for (let index = 0; index < 300; index += 1) {
        const subtotalCents = sumCents([random(500000), random(500000), random(50000)]);
        const percent = percents[random(percents.length - 1)];
        const discountCents = percentOfCents(subtotalCents, percent);
        const totalCents = subtotalCents - discountCents;

        const inserted = await client.query(
          `INSERT INTO orders (user_id, subtotal, discount_percent, discount, total)
           VALUES ($1, $2, $3, $4, $5)
           RETURNING subtotal, discount, total`,
          [users[0].id, fromCents(subtotalCents), percent, fromCents(discountCents), fromCents(totalCents)],
        );

        const stored = inserted.rows[0];
        assert.equal(toCents(stored.subtotal), subtotalCents);
        assert.equal(toCents(stored.discount), discountCents);
        assert.equal(toCents(stored.total), totalCents);
      }
      throw Object.assign(new Error('rollback proposital'), { intentional: true });
    }).catch((error) => {
      if (!error.intentional) throw error;
    });

    const { rows } = await db.query('SELECT COUNT(*)::int AS total FROM orders');
    assert.equal(rows[0].total, 0);
  });

  it('o banco não detecta desconto calculado de forma ingênua, pois a restrição só confere a subtração', async () => {
    const { rows: users } = await db.query("SELECT id FROM users WHERE role = 'client'");
    const wrongDiscount = Math.round(322.15 * 0.1 * 100) / 100;
    const rightDiscount = fromCents(percentOfCents(toCents(322.15), 10));
    assert.notEqual(wrongDiscount, rightDiscount);

    await db.withTransaction(async (client) => {
      const inserted = await client.query(
        `INSERT INTO orders (user_id, subtotal, discount_percent, discount, total)
         VALUES ($1, 322.15, 10, $2, $3) RETURNING id`,
        [users[0].id, wrongDiscount, fromCents(toCents(322.15) - toCents(wrongDiscount))],
      );
      assert.ok(inserted.rows[0].id);
      throw Object.assign(new Error('rollback proposital'), { intentional: true });
    }).catch((error) => {
      if (!error.intentional) throw error;
    });
  });
});
