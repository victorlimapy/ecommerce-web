const { describe, it, before, after } = require('node:test');
const assert = require('node:assert/strict');
const net = require('node:net');
const path = require('node:path');
const { spawn } = require('node:child_process');
const { Client } = require('pg');
const { db, resetDatabase } = require('./helpers');
const env = require('../config/env');

const SERVER_FILE = path.join(__dirname, '..', 'server.js');
const PROCESS_TIMEOUT_MS = 20000;
const EMPTY_DB_NAME = `${env.db.database}_vazio`;

function freePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

function canConnect(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    socket.once('connect', () => {
      socket.destroy();
      resolve(true);
    });
    socket.once('error', () => resolve(false));
  });
}

function startServerProcess(overrides) {
  const child = spawn(process.execPath, [SERVER_FILE], {
    env: { ...process.env, ...overrides },
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  let stdout = '';
  let stderr = '';
  const listeners = [];
  child.stdout.on('data', (chunk) => {
    stdout += chunk;
    listeners.forEach((listener) => listener());
  });
  child.stderr.on('data', (chunk) => {
    stderr += chunk;
  });

  const exited = new Promise((resolve) => {
    child.once('exit', (code, signal) => resolve({ code, signal }));
  });
  const guard = setTimeout(() => child.kill('SIGKILL'), PROCESS_TIMEOUT_MS);
  exited.then(() => clearTimeout(guard));

  return {
    child,
    exited,
    output: () => ({ stdout, stderr }),
    waitForStdout(text) {
      return new Promise((resolve, reject) => {
        const check = () => {
          if (stdout.includes(text)) resolve();
        };
        listeners.push(check);
        check();
        exited.then(() => reject(new Error(`Processo encerrou antes de exibir "${text}". stderr: ${stderr}`)));
      });
    },
  };
}

async function runUntilExit(overrides) {
  const port = await freePort();
  const proc = startServerProcess({ PORT: String(port), ...overrides });
  const result = await proc.exited;
  return { ...result, ...proc.output(), port };
}

before(async () => {
  await resetDatabase();
  const admin = new Client({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    database: 'postgres',
  });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${EMPTY_DB_NAME}`);
    await admin.query(`CREATE DATABASE ${EMPTY_DB_NAME}`);
  } finally {
    await admin.end();
  }
});

after(async () => {
  await db.pool.end();
  const admin = new Client({
    host: env.db.host,
    port: env.db.port,
    user: env.db.user,
    password: env.db.password,
    database: 'postgres',
  });
  await admin.connect();
  try {
    await admin.query(`DROP DATABASE IF EXISTS ${EMPTY_DB_NAME}`);
  } finally {
    await admin.end();
  }
});

describe('Inicialização do servidor: falhas', () => {
  const cases = [
    {
      name: 'PostgreSQL indisponível na porta configurada',
      overrides: async () => ({ DB_PORT: String(await freePort()) }),
      expected: ['Não foi possível conectar ao PostgreSQL', 'recusou a conexão'],
    },
    {
      name: 'usuário do banco inexistente',
      overrides: async () => ({ DB_USER: 'usuario_que_nao_existe' }),
      expected: ['Não foi possível conectar ao PostgreSQL', 'DB_USER'],
    },
    {
      name: 'banco de dados inexistente',
      overrides: async () => ({ DB_NAME: 'banco_que_nao_existe_xyz' }),
      expected: ['banco_que_nao_existe_xyz', 'não existe'],
    },
    {
      name: 'banco acessível, porém sem as tabelas',
      overrides: async () => ({ DB_NAME: EMPTY_DB_NAME }),
      expected: ['faltam tabelas', 'schema.sql'],
    },
    {
      name: 'fuso horário inválido em APP_TIMEZONE',
      overrides: async () => ({ APP_TIMEZONE: 'Marte/Phobos' }),
      expected: ['APP_TIMEZONE inválido', 'Marte/Phobos'],
    },
    {
      name: 'login provisório com NODE_ENV=production',
      overrides: async () => ({ NODE_ENV: 'production', AUTH_MODE: 'provisional' }),
      expected: ['AUTH_MODE=provisional não pode ser usado com NODE_ENV=production'],
    },
    {
      name: 'AUTH_MODE desconhecido',
      overrides: async () => ({ AUTH_MODE: 'jwt-magico' }),
      expected: ['AUTH_MODE inválido', 'jwt-magico'],
    },
    {
      name: 'AUTH_TOKEN_SECRET curto demais',
      overrides: async () => ({ AUTH_MODE: 'provisional', AUTH_TOKEN_SECRET: 'curto' }),
      expected: ['AUTH_TOKEN_SECRET deve ter pelo menos 16 caracteres'],
    },
  ];

  for (const scenario of cases) {
    it(`${scenario.name}: mensagem clara, código 1 e nenhum servidor HTTP aberto`, async () => {
      const result = await runUntilExit(await scenario.overrides());

      assert.equal(result.code, 1);
      assert.equal(result.signal, null);
      for (const fragment of scenario.expected) {
        assert.ok(result.stderr.includes(fragment), `stderr deveria conter "${fragment}". Recebido: ${result.stderr}`);
      }
      assert.ok(result.stderr.includes('O servidor HTTP não foi iniciado.'));
      assert.ok(!result.stdout.includes('API em execução'));
      assert.equal(await canConnect(result.port), false);
    });
  }

  it('não vaza a senha do banco na mensagem de erro', async () => {
    const result = await runUntilExit({ DB_PORT: String(await freePort()), DB_PASSWORD: 'segredo_super_secreto' });
    assert.equal(result.code, 1);
    assert.ok(!result.stderr.includes('segredo_super_secreto'));
    assert.ok(!result.stdout.includes('segredo_super_secreto'));
  });

  it('porta HTTP já ocupada: mensagem clara e código 1', async () => {
    const port = await freePort();
    const blocker = net.createServer();
    await new Promise((resolve) => blocker.listen(port, resolve));
    try {
      const proc = startServerProcess({ PORT: String(port) });
      const result = await proc.exited;
      const { stdout, stderr } = proc.output();
      assert.equal(result.code, 1);
      assert.ok(stderr.includes(`A porta ${port} já está em uso`), stderr);
      assert.ok(stderr.includes('O servidor HTTP não foi iniciado.'));
      assert.ok(!stdout.includes('API em execução'));
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
    }
  });
});

describe('Inicialização do servidor: sucesso', () => {
  it('com o banco disponível, sobe, responde ao health check e encerra com código 0 ao receber SIGTERM', { skip: process.platform === 'win32' && 'sinais POSIX não se aplicam ao Windows' }, async () => {
    const port = await freePort();
    const proc = startServerProcess({ PORT: String(port) });

    await proc.waitForStdout(`Banco de dados conectado: ${env.db.database}`);
    assert.ok(proc.output().stdout.includes(`API em execução: http://localhost:${port}/api`));

    const response = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(response.status, 200);
    assert.equal((await response.json()).database, 'up');

    proc.child.kill('SIGTERM');
    const result = await proc.exited;
    assert.equal(result.code, 0);
    assert.equal(await canConnect(port), false);
  });
});
