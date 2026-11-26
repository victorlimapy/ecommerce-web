class ApiError extends Error {
  constructor(status, message, errors = []) {
    super(message);
    this.status = status;
    this.errors = errors;
  }
}

class SessionManager {
  getToken() {
    return localStorage.getItem(STORAGE_KEYS.token);
  }

  getUser() {
    try {
      return JSON.parse(localStorage.getItem(STORAGE_KEYS.user));
    } catch (error) {
      return null;
    }
  }

  save(token, user) {
    localStorage.setItem(STORAGE_KEYS.token, token);
    localStorage.setItem(STORAGE_KEYS.user, JSON.stringify(user));
  }

  clear() {
    localStorage.removeItem(STORAGE_KEYS.token);
    localStorage.removeItem(STORAGE_KEYS.user);
  }

  isAdmin() {
    const user = this.getUser();
    return Boolean(this.getToken() && user && user.role === 'admin');
  }
}

class ApiClient {
  constructor(baseUrl, session) {
    this.baseUrl = baseUrl;
    this.session = session;
    this.onUnauthorized = null;
  }

  buildUrl(path, params) {
    const url = new URL(this.baseUrl + path, window.location.href);
    for (const [key, value] of Object.entries(params || {})) {
      if (value !== '' && value !== null && value !== undefined) {
        url.searchParams.set(key, value);
      }
    }
    return url.toString();
  }

  async request(method, path, { params, body } = {}) {
    const headers = { 'Content-Type': 'application/json' };
    const token = this.session.getToken();
    if (token) headers.Authorization = 'Bearer ' + token;

    let response;
    try {
      response = await fetch(this.buildUrl(path, params), {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
      });
    } catch (error) {
      throw new ApiError(0, 'Não foi possível se comunicar com o servidor. Verifique se o backend está em execução.');
    }

    let data = null;
    try {
      data = await response.json();
    } catch (error) {
      data = null;
    }

    if (!response.ok) {
      if (response.status === 401 && path !== '/auth/login' && this.onUnauthorized) {
        this.onUnauthorized();
      }
      throw new ApiError(response.status, (data && data.message) || 'Erro inesperado.', (data && data.errors) || []);
    }
    return data;
  }

  get(path, params) {
    return this.request('GET', path, { params });
  }

  post(path, body) {
    return this.request('POST', path, { body });
  }

  put(path, body) {
    return this.request('PUT', path, { body });
  }

  delete(path) {
    return this.request('DELETE', path);
  }
}

class Product {
  constructor(data) {
    Object.assign(this, data);
  }

  stockStatus(threshold) {
    if (this.stock === 0) return 'out';
    if (this.stock <= threshold) return 'low';
    return 'ok';
  }
}
