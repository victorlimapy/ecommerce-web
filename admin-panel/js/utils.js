const currencyFormat = new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' });
const formatMoney = (value) => currencyFormat.format(Number(value) || 0);
const formatDateTime = (iso) =>
  new Date(iso).toLocaleString('pt-BR', { timeZone: APP_CONFIG.timezone, dateStyle: 'short', timeStyle: 'short' });

const MOVEMENT_LABELS = { entry: 'Entrada', exit: 'Saída', adjustment: 'Ajuste' };
const STOCK_LABELS = { ok: 'Normal', low: 'Baixo', out: 'Esgotado' };

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parsePrice(text) {
  const clean = String(text).trim().replace(',', '.');
  if (!/^\d{1,8}(\.\d{1,2})?$/.test(clean)) return null;
  return Number(clean);
}

function parseWholeNumber(text) {
  const clean = String(text).trim();
  if (!/^\d{1,9}$/.test(clean)) return null;
  return Number(clean);
}

function showToast(message, type = 'success') {
  const area = document.getElementById('toasts');
  const toast = document.createElement('div');
  toast.className = 'toast toast-' + type;
  toast.setAttribute('role', type === 'error' ? 'alert' : 'status');
  toast.textContent = message;
  area.appendChild(toast);
  setTimeout(() => toast.remove(), 4500);
}

function badge(text, kind) {
  return '<span class="badge badge-' + kind + '">' + escapeHtml(text) + '</span>';
}

function emptyState(title, hint) {
  return '<div class="empty"><strong>' + escapeHtml(title) + '</strong><span>' + escapeHtml(hint || '') + '</span></div>';
}

function movementSign(movement) {
  if (movement.type === 'entry') return '+' + movement.quantity;
  if (movement.type === 'exit') return '-' + movement.quantity;
  return movement.resulting_stock > movement.previous_stock ? '+' + movement.quantity : '-' + movement.quantity;
}

function downloadCsv(filename, rows) {
  let content = '\uFEFF';
  for (const row of rows) {
    const cells = [];
    for (const cell of row) {
      cells.push('"' + String(cell ?? '').replace(/"/g, '""') + '"');
    }
    content += cells.join(';') + '\r\n';
  }
  const link = document.createElement('a');
  link.href = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' }));
  link.download = filename;
  link.click();
  URL.revokeObjectURL(link.href);
}

document.addEventListener(
  'error',
  (event) => {
    if (event.target.tagName === 'IMG' && event.target.src !== FALLBACK_IMAGE) {
      event.target.src = FALLBACK_IMAGE;
    }
  },
  true,
);

const debounce = (callback, delay = 300) => {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => callback(...args), delay);
  };
};

function fieldHtml(label, name, control) {
  return (
    '<label class="field"><span>' + escapeHtml(label) + '</span>' + control +
    '<small class="field-error" data-error-for="' + name + '"></small></label>'
  );
}
