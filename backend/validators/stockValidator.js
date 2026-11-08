const {
  requireBody,
  createCollector,
  readString,
  readInteger,
  parseQueryInteger,
} = require('../utils/validation');

const MAX_QUANTITY = 1000000;
const BALANCE_STATUSES = ['ok', 'low', 'out'];
const MOVEMENT_TYPES = ['entry', 'exit', 'adjustment'];

const validateEntry = (body) => {
  requireBody(body);
  const collector = createCollector();
  const data = {
    productId: readInteger(collector, body, 'product_id', { required: true, min: 1 }),
    quantity: readInteger(collector, body, 'quantity', { required: true, min: 1, max: MAX_QUANTITY }),
    reason: readString(collector, body, 'reason', { max: 255 }),
  };
  collector.finish();
  return { ...data, reason: data.reason || 'Reposição de estoque' };
};

const validateExit = (body) => {
  requireBody(body);
  const collector = createCollector();
  const data = {
    productId: readInteger(collector, body, 'product_id', { required: true, min: 1 }),
    quantity: readInteger(collector, body, 'quantity', { required: true, min: 1, max: MAX_QUANTITY }),
    reason: readString(collector, body, 'reason', { required: true, max: 255 }),
  };
  collector.finish();
  return data;
};

const validateAdjustment = (body) => {
  requireBody(body);
  const collector = createCollector();
  const data = {
    productId: readInteger(collector, body, 'product_id', { required: true, min: 1 }),
    newStock: readInteger(collector, body, 'new_stock', { required: true, min: 0, max: MAX_QUANTITY }),
    reason: readString(collector, body, 'reason', { required: true, max: 255 }),
  };
  collector.finish();
  return data;
};

const validateBalancesQuery = (query) => {
  const collector = createCollector();

  let status;
  if (query.status !== undefined) {
    if (!BALANCE_STATUSES.includes(query.status)) {
      collector.add('status', `Deve ser um dos valores: ${BALANCE_STATUSES.join(', ')}.`);
    } else {
      status = query.status;
    }
  }

  let search;
  if (query.search !== undefined) {
    if (typeof query.search !== 'string' || query.search.trim().length > 100) {
      collector.add('search', 'Deve ser um texto de até 100 caracteres.');
    } else {
      search = query.search.trim() || undefined;
    }
  }

  collector.finish();
  return { status, search };
};

const DATE_ONLY_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/;
const DATE_TIME_PATTERN =
  /^(\d{4})-(\d{2})-(\d{2})[T ](\d{2}):(\d{2})(?::(\d{2})(\.\d{1,6})?)?(Z|[+\- ]\d{2}(?::?\d{2})?)?$/i;
const MIN_YEAR = 1900;
const MAX_YEAR = 2200;
const MAX_OFFSET_HOURS = 14;
const BOUNDARY_FORMAT_MESSAGE =
  'Use AAAA-MM-DD ou AAAA-MM-DDThh:mm[:ss][Z|±hh:mm] (ex.: 2026-11-07 ou 2026-11-07T18:30:00-03:00).';

function isRealDate(year, month, day) {
  if (year < MIN_YEAR || year > MAX_YEAR || month < 1 || month > 12 || day < 1) return false;
  const lastDay = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return day <= lastDay;
}

function normalizeOffset(rawOffset) {
  if (rawOffset.toUpperCase() === 'Z') return '+00:00';
  const sign = rawOffset[0] === '-' ? '-' : '+';
  const digits = rawOffset.slice(1).replace(':', '');
  return { sign, hours: Number(digits.slice(0, 2)), minutes: Number(digits.slice(2) || '0') };
}

function parseBoundary(collector, raw, field) {
  if (raw === undefined || raw === '') return undefined;
  if (typeof raw !== 'string') {
    collector.add(field, BOUNDARY_FORMAT_MESSAGE);
    return undefined;
  }

  const text = raw.trim();
  const dateOnly = DATE_ONLY_PATTERN.exec(text);
  if (dateOnly) {
    if (!isRealDate(Number(dateOnly[1]), Number(dateOnly[2]), Number(dateOnly[3]))) {
      collector.add(field, 'Data inexistente no calendário.');
      return undefined;
    }
    return { kind: 'date', value: text };
  }

  const dateTime = DATE_TIME_PATTERN.exec(text);
  if (!dateTime) {
    collector.add(field, BOUNDARY_FORMAT_MESSAGE);
    return undefined;
  }

  const [, year, month, day, hour, minute, second = '00', fraction = '', rawOffset] = dateTime;
  if (!isRealDate(Number(year), Number(month), Number(day))) {
    collector.add(field, 'Data inexistente no calendário.');
    return undefined;
  }
  if (Number(hour) > 23 || Number(minute) > 59 || Number(second) > 59) {
    collector.add(field, 'Horário inválido.');
    return undefined;
  }

  const local = `${year}-${month}-${day} ${hour}:${minute}:${second}${fraction}`;
  if (rawOffset === undefined) return { kind: 'local', value: local };

  const offset = normalizeOffset(rawOffset);
  if (offset === '+00:00') return { kind: 'instant', value: `${local}+00:00` };
  if (offset.hours > MAX_OFFSET_HOURS || offset.minutes > 59) {
    collector.add(field, 'Deslocamento de fuso inválido.');
    return undefined;
  }
  const hh = String(offset.hours).padStart(2, '0');
  const mm = String(offset.minutes).padStart(2, '0');
  return { kind: 'instant', value: `${local}${offset.sign}${hh}:${mm}` };
}

const parseDate = parseBoundary;

const validateMovementsQuery = (query) => {
  const collector = createCollector();

  const productId = parseQueryInteger(collector, query.product_id, 'product_id', { min: 1 });
  const limit = parseQueryInteger(collector, query.limit, 'limit', { min: 1, max: 500 });
  const offset = parseQueryInteger(collector, query.offset, 'offset', { min: 0 });
  const from = parseDate(collector, query.from, 'from');
  const to = parseDate(collector, query.to, 'to');

  let type;
  if (query.type !== undefined) {
    if (!MOVEMENT_TYPES.includes(query.type)) {
      collector.add('type', `Deve ser um dos valores: ${MOVEMENT_TYPES.join(', ')}.`);
    } else {
      type = query.type;
    }
  }

  collector.finish();
  return {
    productId,
    type,
    from,
    to,
    limit: limit === undefined ? 100 : limit,
    offset: offset === undefined ? 0 : offset,
  };
};

module.exports = {
  validateEntry,
  validateExit,
  validateAdjustment,
  validateBalancesQuery,
  validateMovementsQuery,
};
