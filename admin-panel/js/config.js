const API_URL = APP_CONFIG.apiUrl;
const STORAGE_KEYS = { token: APP_CONFIG.session.tokenKey, user: APP_CONFIG.session.userKey };
const MOVEMENT_PAGE_SIZE = 50;
const EXPORT_PAGE_SIZE = 500;
const EXPORT_MAX_PAGES = 40;
const FALLBACK_IMAGE = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"><rect width="80" height="60" fill="#e3e8ee"/><path d="M20 42l14-16 10 11 8-8 8 13z" fill="#b8c2cf"/></svg>');
