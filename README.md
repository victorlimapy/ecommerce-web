# E-commerce Web — aplicação integrada com banco de dados e API

Projeto de loja virtual desenvolvido com HTML, CSS e JavaScript no frontend, Node.js + Express na API e PostgreSQL no banco de dados. O sistema reúne catálogo, carrinho, cadastro/login, pedidos, gerenciamento de produtos, categorias e estoque, além do painel administrativo.

## Estrutura

```text
ecommerce-web/
├── storefront/                 loja: catálogo, filtros e carrinho
├── admin-panel/                painel: dashboard, produtos, estoque e pedidos
├── shared/app-config.js        configuração compartilhada dos frontends
├── database/
│   ├── schema.sql               estrutura relacional
│   └── seed.sql                 categorias, produtos e usuários de demonstração
├── backend/
│   ├── app.js                   configuração do Express
│   ├── server.js                inicialização e verificações
│   ├── config/                  ambiente e conexão/transações PostgreSQL
│   ├── controllers/             controladores HTTP
│   ├── middleware/              JWT, autorização, arquivos estáticos e erros
│   ├── routes/                  rotas de produtos, categorias, estoque, auth e pedidos
│   ├── services/                regras de negócio e SQL
│   ├── validators/              validação de entradas
│   ├── utils/                    validação, erros e cálculos monetários
│   └── tests/                   testes automatizados
└── docs/
    ├── API.md                   referência de endpoints
    ├── INTEGRACAO.md            arquitetura e decisões de integração
    └── CREDENCIAIS_DEMO.md      usuários de demonstração
```

## Requisitos

- Node.js 22 ou superior
- PostgreSQL 14 ou superior
- Cliente `psql` disponível no terminal para preparar o banco

## Instalação (Windows / PowerShell)

Execute os comandos a partir da pasta raiz do projeto, que contém `backend`, `database` e `storefront`.

1. Instale as dependências:

```powershell
npm run setup
```

2. Crie o arquivo de ambiente e ajuste a senha do PostgreSQL e o segredo JWT:

```powershell
Copy-Item backend\.env.example backend\.env
```

Edite `backend\.env`. Configure `DB_PASSWORD` e substitua `JWT_SECRET` por um segredo aleatório com pelo menos 16 caracteres. Em produção, não reutilize o segredo de demonstração.

3. Crie o banco e aplique a estrutura/dados iniciais:

```powershell
$env:PGCLIENTENCODING = "UTF8"
psql -U postgres -c "CREATE DATABASE ecommerce;"
psql -U postgres -d ecommerce -v ON_ERROR_STOP=1 -f database/schema.sql
psql -U postgres -d ecommerce -v ON_ERROR_STOP=1 -f database/seed.sql
```

> **Atenção:** `database/schema.sql` começa removendo as tabelas existentes. Use-o somente para criar/recriar o banco de desenvolvimento; não execute em um banco com dados que deseja preservar.

4. Inicie API, loja e painel:

```powershell
npm start
```

Acesse:

- Loja: `http://localhost:3000/storefront/`
- Painel: `http://localhost:3000/admin-panel/`
- API: `http://localhost:3000/api`

O backend também serve os arquivos do frontend, portanto a configuração padrão usa a mesma origem.

## Usuários de demonstração

| Perfil | E-mail | Senha |
| --- | --- | --- |
| Administrador | `admin@loja.com` | `Admin@123` |
| Cliente | `cliente@loja.com` | `Cliente@123` |

As contas são criadas pelo `database/seed.sql`. As senhas ficam armazenadas como hashes bcrypt. Use essas credenciais apenas na avaliação local.

## Variáveis de ambiente principais

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `PORT` | `3000` | Porta HTTP |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | `localhost`, `5432`, `postgres`, —, `ecommerce` | Conexão PostgreSQL |
| `JWT_SECRET` | definido no `.env.example` | Segredo de assinatura JWT; obrigatório em produção e com pelo menos 16 caracteres |
| `JWT_EXPIRES_IN` | `8h` | Validade do token |
| `DISCOUNT_MIN_SUBTOTAL` | `300` | Subtotal mínimo para desconto |
| `DISCOUNT_PERCENT` | `10` | Percentual de desconto |
| `LOW_STOCK_THRESHOLD` | `5` | Limite para indicar estoque baixo |
| `APP_TIMEZONE` | `America/Sao_Paulo` | Fuso usado nos filtros de datas do estoque |
| `CORS_ORIGIN` | `*` | Origens permitidas, separadas por vírgula |
| `SERVE_FRONTEND` | `true` | Serve loja, painel e configuração compartilhada |

Por compatibilidade com uma versão anterior, `AUTH_TOKEN_SECRET` e `AUTH_TOKEN_TTL` ainda são aceitos como alternativas para `JWT_SECRET` e `JWT_EXPIRES_IN`.

## Funcionalidades de autenticação e pedidos

- Cadastro público cria somente usuários com perfil `client`.
- Login verifica a senha com bcrypt e emite JWT.
- O middleware valida o token e consulta o usuário no banco em cada requisição protegida.
- Clientes consultam apenas os próprios pedidos; administradores consultam todos em `/api/admin/orders`.
- A confirmação do pedido recalcula preço, desconto e total com dados do banco.
- Pedido, itens, baixa do estoque e movimentações são confirmados na mesma transação PostgreSQL.
- O painel administrativo usa endpoints restritos para listar pedidos e consultar os indicadores agregados.

A loja oferece cadastro e login de clientes, recuperação da sessão por `GET /api/auth/me`, logout local, preservação do carrinho durante a autenticação, resumo de checkout, confirmação do pedido e histórico com consulta de detalhes.

Se a API estiver indisponível, a loja informa o problema e não substitui os produtos reais por dados fictícios. Os itens que já estavam no carrinho permanecem salvos no navegador até a próxima conexão. O checkout envia somente identificadores e quantidades; o backend continua sendo a fonte definitiva de preços, desconto, disponibilidade e total.

O painel administrativo valida a sessão armazenada com `GET /api/auth/me` antes de exibir suas funcionalidades.

Consulte `docs/API.md` para payloads, respostas e regras de acesso e `docs/INTEGRACAO.md` para o fluxo completo.

## Testes automatizados

```powershell
npm test
```

Os testes usam um banco separado com sufixo `_test`, recriado a partir de `schema.sql` e `seed.sql`; o banco `ecommerce` não é usado pelos testes. O usuário PostgreSQL precisa ter permissão para criar o banco de teste. A suíte cobre produtos, categorias, estoque, concorrência, transações, autenticação JWT, autorização, cadastro, pedidos, desconto, atomicidade e integração dos frontends.

## Segurança

Não publique `backend/.env`, senhas, tokens ou segredos reais. O `.env.example` é apenas um modelo para desenvolvimento. Em produção, use HTTPS, um `JWT_SECRET` forte e exclusivo, credenciais de banco próprias e origens CORS explicitamente permitidas.
