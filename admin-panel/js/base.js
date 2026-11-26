class Modal {
  constructor() {
    this.dialog = document.getElementById('modal');
    this.form = document.getElementById('modal-form');
    this.title = document.getElementById('modal-title');
    this.body = document.getElementById('modal-body');
    this.error = document.getElementById('modal-error');
    this.submit = document.getElementById('modal-submit');
    this.handler = null;

    this.form.addEventListener('submit', (event) => this.handleSubmit(event));
    this.dialog.addEventListener('click', (event) => {
      if (event.target.closest('[data-close]') || event.target === this.dialog) this.close();
    });
  }

  open({ title, body, submitLabel = 'Salvar', danger = false, onSubmit = null }) {
    this.title.textContent = title;
    this.body.innerHTML = body;
    this.handler = onSubmit;
    this.submit.hidden = !onSubmit;
    this.submit.textContent = submitLabel;
    this.submit.className = 'btn ' + (danger ? 'btn-danger' : 'btn-primary');
    this.clearErrors();
    this.dialog.showModal();
    const firstField = this.body.querySelector('input:not([disabled]), select');
    if (firstField) firstField.focus();
  }

  close() {
    this.dialog.close();
    this.handler = null;
  }

  clearErrors() {
    this.error.hidden = true;
    this.error.textContent = '';
    for (const slot of this.form.querySelectorAll('[data-error-for]')) {
      slot.textContent = '';
    }
  }

  async handleSubmit(event) {
    event.preventDefault();
    if (!this.handler) return;
    this.clearErrors();
    this.submit.disabled = true;
    try {
      await this.handler(this.form);
      this.close();
    } catch (error) {
      this.showError(error);
    } finally {
      this.submit.disabled = false;
    }
  }

  showError(error) {
    for (const item of error.errors || []) {
      const slot = this.form.querySelector('[data-error-for="' + item.field + '"]');
      if (slot) slot.textContent = item.message;
    }
    this.error.textContent = error.message || 'Não foi possível concluir a operação.';
    this.error.hidden = false;
  }
}

class View {
  constructor(app) {
    this.app = app;
    this.api = app.api;
    this.modal = app.modal;
    this.root = document.getElementById('view');
  }

  async show() {
    this.root.onclick = null;
    this.root.innerHTML = '<p class="loading">Carregando…</p>';
    try {
      await this.render();
    } catch (error) {
      this.renderError(error);
    }
  }

  renderError(error) {
    let title = 'Não foi possível carregar';
    if (error.status === 403) title = 'Acesso negado';
    if (error.status === 0) title = 'Servidor indisponível';
    this.root.innerHTML =
      '<div class="empty is-error">' + '<strong>' + title + '</strong><span>' + escapeHtml(error.message) +
      '</span><button class="btn" type="button" data-action="retry">Tentar novamente</button></div>';
    this.root.onclick = (event) => {
      if (event.target.closest('[data-action="retry"]')) this.show();
    };
  }

  bindClicks(handlers) {
    this.root.onclick = (event) => {
      const target = event.target.closest('[data-action]');
      if (!target || !handlers[target.dataset.action]) return;
      handlers[target.dataset.action](target.dataset);
    };
  }

  confirm({ title, message, label, onConfirm }) {
    this.modal.open({
      title,
      body: '<p class="modal-lead">' + message + '</p>',
      submitLabel: label,
      danger: true,
      onSubmit: onConfirm,
    });
  }
}
