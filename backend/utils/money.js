const CENTS_PATTERN = /^\d+(\.\d{1,2})?$/;
const BASIS_POINTS_IN_FULL = 10000;
const HALF_BASIS_POINT = 5000;

function assertCents(cents, label = 'centavos') {
  if (!Number.isSafeInteger(cents) || cents < 0) {
    throw new RangeError(`Valor em ${label} deve ser um inteiro seguro maior ou igual a zero.`);
  }
  return cents;
}

function toCents(value) {
  let text;
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new RangeError('Valor monetário deve ser um número finito.');
    }
    text = String(value);
  } else if (typeof value === 'string') {
    text = value.trim();
  } else {
    throw new TypeError('Valor monetário deve ser número ou texto decimal.');
  }

  if (!CENTS_PATTERN.test(text)) {
    throw new RangeError(`Valor monetário inválido: "${text}". Use no máximo 2 casas decimais e sem sinal.`);
  }

  const [integerPart, fractionPart = ''] = text.split('.');
  return assertCents(Number(integerPart) * 100 + Number(fractionPart.padEnd(2, '0')));
}

function fromCents(cents) {
  return assertCents(cents) / 100;
}

function sumCents(values) {
  return values.reduce((total, cents) => assertCents(total + assertCents(cents)), 0);
}

function multiplyCents(cents, quantity) {
  if (!Number.isSafeInteger(quantity) || quantity < 0) {
    throw new RangeError('Quantidade deve ser um inteiro maior ou igual a zero.');
  }
  return assertCents(assertCents(cents) * quantity);
}

function percentOfCents(cents, percent) {
  const basisPoints = toCents(percent);
  if (basisPoints > BASIS_POINTS_IN_FULL) {
    throw new RangeError('Percentual deve estar entre 0 e 100.');
  }
  const scaled = assertCents(assertCents(cents) * basisPoints + HALF_BASIS_POINT);
  return (scaled - (scaled % BASIS_POINTS_IN_FULL)) / BASIS_POINTS_IN_FULL;
}

module.exports = { toCents, fromCents, sumCents, multiplyCents, percentOfCents };
