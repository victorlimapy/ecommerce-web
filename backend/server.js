const http = require('http');
const env = require('./config/env');
const db = require('./config/database');
const createApp = require('./app');

const REQUIRED_TABLES = ['users', 'categories', 'products', 'orders', 'order_items', 'stock_movements'];
const SHUTDOWN_TIMEOUT_MS = 10000;

const CONNECTION_HINTS = {
  ECONNREFUSED:
    'O PostgreSQL recusou a conexão. Verifique se o serviço está em execução e se DB_HOST e DB_PORT estão corretos.',
  ENOTFOUND: 'O endereço configurado em DB_HOST não foi encontrado.',
  ETIMEDOUT: 'A conexão com o PostgreSQL expirou. Verifique DB_HOST, DB_PORT e o firewall.',
  ECONNRESET: 'A conexão com o PostgreSQL foi interrompida durante o teste.',
  '28P01': 'Usuário ou senha inválidos. Confira DB_USER e DB_PASSWORD no arquivo .env.',
  '28000': 'O PostgreSQL recusou este usuário. Confira DB_USER e DB_PASSWORD no arquivo .env.',
  '3D000': `O banco "${env.db.database}" não existe. Crie-o e execute database/schema.sql e database/seed.sql (veja o README).`,
};

class StartupError extends Error {}

function errorCode(error) {
  if (error.code) return error.code;
  if (Array.isArray(error.errors) && error.errors.length > 0) return error.errors[0].code;
  return undefined;
}

function describeDatabaseError(error) {
  const code = errorCode(error);
  const hint = CONNECTION_HINTS[code] || `Detalhe técnico: ${error.message || code || 'erro desconhecido'}.`;
  const target = `${env.db.host}:${env.db.port}, banco "${env.db.database}", usuário "${env.db.user}"`;
  return `Não foi possível conectar ao PostgreSQL (${target}).\n${hint}`;
}

async function verifyDatabase() {
  try {
    await db.query('SELECT 1');
  } catch (error) {
    throw new StartupError(describeDatabaseError(error));
  }

  try {
    await db.query('SELECT now() AT TIME ZONE $1', [env.appTimezone]);
  } catch (error) {
    throw new StartupError(
      `APP_TIMEZONE inválido: "${env.appTimezone}". Use um nome de fuso IANA, como America/Sao_Paulo.`,
    );
  }

  const { rows } = await db.query(
    `SELECT table_name FROM information_schema.tables
     WHERE table_schema = 'public' AND table_name = ANY($1::text[])`,
    [REQUIRED_TABLES],
  );
  const found = new Set(rows.map((row) => row.table_name));
  const missing = REQUIRED_TABLES.filter((table) => !found.has(table));
  if (missing.length > 0) {
    throw new StartupError(
      `O banco "${env.db.database}" está acessível, mas faltam tabelas: ${missing.join(', ')}.\n` +
        'Execute database/schema.sql e database/seed.sql (veja o README).',
    );
  }
}

function listen(app, port) {
  return new Promise((resolve, reject) => {
    const server = http.createServer(app);
    server.once('error', reject);
    server.listen(port, () => {
      server.off('error', reject);
      resolve(server);
    });
  });
}

function describeListenError(error) {
  if (error.code === 'EADDRINUSE') {
    return `A porta ${env.port} já está em uso por outro processo. Encerre-o ou altere PORT no arquivo .env.`;
  }
  if (error.code === 'EACCES') {
    return `Sem permissão para usar a porta ${env.port}. Escolha outra em PORT no arquivo .env.`;
  }
  return `Não foi possível abrir a porta ${env.port}: ${error.message}`;
}

function registerShutdown(server) {
  let closing = false;

  const shutdown = (signal) => {
    if (closing) return;
    closing = true;
    console.log(`Sinal ${signal} recebido. Encerrando o servidor...`);

    const forced = setTimeout(() => {
      console.error('Encerramento forçado após tempo limite.');
      process.exit(1);
    }, SHUTDOWN_TIMEOUT_MS);
    forced.unref();

    server.close(async () => {
      await db.pool.end().catch(() => {});
      process.exit(0);
    });
  };

  process.on('SIGINT', () => shutdown('SIGINT'));
  process.on('SIGTERM', () => shutdown('SIGTERM'));
}

async function abort(message) {
  console.error(`[ERRO] ${message}`);
  console.error('O servidor HTTP não foi iniciado.');
  await db.pool.end().catch(() => {});
  process.exitCode = 1;
}

async function start() {
  if (env.problems.length > 0) return abort(env.problems.join('\n'));

  try {
    await verifyDatabase();
  } catch (error) {
    if (error instanceof StartupError) return abort(error.message);
    return abort(`Falha inesperada ao verificar o banco de dados: ${error.message}`);
  }

  let server;
  try {
    server = await listen(createApp(), env.port);
  } catch (error) {
    return abort(describeListenError(error));
  }

  registerShutdown(server);
  console.log(`API em execução: http://localhost:${env.port}/api`);
  console.log(`Banco de dados conectado: ${env.db.database}@${env.db.host}:${env.db.port}`);
  if (env.frontend.serve) {
    console.log(`Loja:   http://localhost:${env.port}/storefront/`);
    console.log(`Painel: http://localhost:${env.port}/admin-panel/`);
  }
  if (env.auth.secretGenerated) {
    console.warn('[AVISO] JWT_SECRET não definido: foi gerado um segredo temporário; as sessões serão encerradas ao reiniciar.');
  }
  return undefined;
}

start().catch((error) => {
  console.error('[ERRO] Falha inesperada na inicialização:', error);
  process.exitCode = 1;
});
