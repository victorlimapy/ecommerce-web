class App {
  constructor() {
    this.session = new SessionManager();
    this.api = new ApiClient(API_URL, this.session);
    this.modal = new Modal();
    this.threshold = 5;
    this.routes = {
      dashboard: { title: 'Visão geral', View: DashboardView },
      products: { title: 'Produtos', View: ProductsView },
      categories: { title: 'Categorias', View: CategoriesView },
      stock: { title: 'Estoque', View: StockView },
      movements: { title: 'Histórico de movimentações', View: MovementsView },
      orders: { title: 'Pedidos', View: OrdersView },
    };
    this.api.onUnauthorized = () => this.logout('Sua sessão expirou. Entre novamente.');
  }

  async start() {
    document.getElementById('login-form').addEventListener('submit', (event) => this.handleLogin(event));
    document.getElementById('logout').addEventListener('click', () => this.logout());
    window.addEventListener('hashchange', () => this.route());

    if (!this.session.getToken()) {
      this.showLogin();
      return;
    }

    try {
      const response = await this.api.get('/auth/me');
      if (!response.user || response.user.role !== 'admin') {
        this.session.clear();
        this.showLogin('Esta área é restrita a administradores.');
        return;
      }
      this.session.save(this.session.getToken(), response.user);
      await this.showPanel();
    } catch (error) {
      if (error.status === 401) this.session.clear();
      this.showLogin(error.status === 0
        ? 'Não foi possível validar a sessão. Verifique se o servidor está em execução.'
        : (error.message || 'Sua sessão não é válida. Entre novamente.'));
    }
  }

  showLogin(message = '') {
    document.getElementById('panel').hidden = true;
    document.getElementById('login').hidden = false;
    const error = document.getElementById('login-error');
    error.textContent = message;
    error.hidden = !message;
  }

  async handleLogin(event) {
    event.preventDefault();
    const form = event.target;
    const email = form.email.value.trim();
    const password = form.password.value;
    const error = document.getElementById('login-error');
    const button = form.querySelector('button');
    error.hidden = true;

    if (!/^\S+@\S+\.\S+$/.test(email) || password === '') {
      error.textContent = 'Informe um e-mail válido e a senha.';
      error.hidden = false;
      return;
    }

    button.disabled = true;
    try {
      const data = await this.api.post('/auth/login', { email, password });
      if (!data.user || data.user.role !== 'admin') {
        throw new ApiError(403, 'Esta área é restrita a administradores.');
      }
      this.session.save(data.token, data.user);
      form.reset();
      this.showPanel();
    } catch (err) {
      error.textContent = err.status === 401 ? 'E-mail ou senha incorretos.' : err.message;
      error.hidden = false;
    } finally {
      button.disabled = false;
    }
  }

  async showPanel() {
    document.getElementById('login').hidden = true;
    document.getElementById('panel').hidden = false;
    document.getElementById('user-name').textContent = this.session.getUser().name;
    try {
      const summary = await this.api.get('/stock/summary');
      this.threshold = summary.low_stock_threshold;
    } catch (error) {
      this.threshold = 5;
    }
    this.route();
  }

  route() {
    if (!this.session.isAdmin()) return;
    const key = location.hash.slice(1);
    const name = this.routes[key] ? key : 'dashboard';
    const route = this.routes[name];
    for (const link of document.querySelectorAll('[data-route]')) {
      const active = link.dataset.route === name;
      link.classList.toggle('active', active);
      if (active) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    }
    document.getElementById('page-title').textContent = route.title;
    document.title = route.title + ' - ecommerce-web';
    new route.View(this).show();
  }

  logout(message = '') {
    this.session.clear();
    if (this.modal.dialog.open) this.modal.close();
    this.showLogin(message);
  }

  openMovement(product, type, onDone) {
    const endpoints = { entry: '/stock/entries', exit: '/stock/exits', adjustment: '/stock/adjustments' };
    const titles = { entry: 'Registrar entrada', exit: 'Registrar saída', adjustment: 'Ajustar estoque' };
    const adjusting = type === 'adjustment';
    const control = adjusting
      ? fieldHtml('Novo saldo contado', 'new_stock', '<input name="new_stock" inputmode="numeric" autocomplete="off">')
      : fieldHtml('Quantidade', 'quantity', '<input name="quantity" inputmode="numeric" autocomplete="off">');
    const reasonLabel = type === 'entry' ? 'Motivo (opcional)' : 'Motivo';

    this.modal.open({
      title: titles[type],
      submitLabel: 'Confirmar',
      body:
        '<p class="modal-lead"><strong>' + escapeHtml(product.name) + '</strong><br>Saldo atual: <b>' + product.stock + '</b></p>' +
        control + fieldHtml(reasonLabel, 'reason', '<input name="reason" maxlength="255" autocomplete="off">'),
      onSubmit: async (form) => {
        const data = new FormData(form);
        const reason = String(data.get('reason')).trim();
        const errors = [];
        const payload = { product_id: product.id };

        if (adjusting) {
          payload.new_stock = parseWholeNumber(data.get('new_stock'));
          if (payload.new_stock === null) errors.push({ field: 'new_stock', message: 'Informe um número inteiro, 0 ou maior.' });
          else if (payload.new_stock === product.stock) errors.push({ field: 'new_stock', message: 'O novo saldo é igual ao saldo atual.' });
        } else {
          payload.quantity = parseWholeNumber(data.get('quantity'));
          if (payload.quantity === null || payload.quantity < 1) errors.push({ field: 'quantity', message: 'Informe um número inteiro maior que zero.' });
          else if (type === 'exit' && payload.quantity > product.stock) errors.push({ field: 'quantity', message: 'A saída não pode ser maior que o saldo atual (' + product.stock + ').' });
        }
        if (type !== 'entry' && !reason) errors.push({ field: 'reason', message: 'Informe o motivo da movimentação.' });
        if (reason) payload.reason = reason;
        if (errors.length > 0) throw new ApiError(400, 'Revise os campos destacados.', errors);

        await this.api.post(endpoints[type], payload);
        showToast('Movimentação registrada com sucesso.');
        await onDone();
      },
    });
  }
}

new App().start();
