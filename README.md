# E-commerce Web — Pessoa 1: Banco de Dados + API Base

Backend em Node.js + Express com PostgreSQL. Esta entrega cobre o banco de dados, o CRUD de produtos e categorias, o gerenciamento de estoque e a infraestrutura de integração para as demais frentes.

## Estrutura

```
ecommerce-web/
├── database/
│   ├── schema.sql              estrutura (tabelas, chaves, índices, triggers)
│   └── seed.sql                dados iniciais (categorias, 10 produtos, admin e cliente)
├── backend/
│   ├── server.js               inicia o servidor
│   ├── app.js                  monta o Express (middlewares, rotas, erros)
│   ├── .env.example
│   ├── config/                 env.js (variáveis) e database.js (pool + transação)
│   ├── routes/                 URL → controlador
│   ├── controllers/            lê a requisição, chama o serviço, responde
│   ├── validators/             valida e limpa os dados recebidos
│   ├── services/               regras de negócio e SQL
│   ├── middleware/             auth.js (provisório), errorHandler.js
│   ├── utils/                  AppError.js, validation.js, money.js (dinheiro em centavos)
│   └── tests/                  testes automatizados (159)
└── docs/
    ├── API.md                  referência dos endpoints, com exemplos reais
    ├── INTEGRACAO_PESSOA2.md   contrato com a Pessoa 2
    ├── CREDENCIAIS_DEMO.md     usuários de demonstração
    ├── DECISOES.md             decisões que a equipe precisa validar
    └── GUIA_DE_ESTUDO.md       como tudo funciona (para a apresentação)
```

## Requisitos

- Node.js 22 ou superior
- PostgreSQL 14 ou superior, com o cliente `psql` disponível no terminal

## Instalação (Windows / PowerShell)

Convenção: todos os passos partem da **raiz do projeto**, a pasta `ecommerce-web` que contém `backend`, `database` e `docs`. Abra o PowerShell nela (ou rode `cd` até ela) antes do passo 1. Cada passo entra na pasta de que precisa com `Push-Location` e volta para a raiz com `Pop-Location`, então a ordem dos passos não importa para o diretório em que você está.

Se o `psql` não for reconhecido, adicione a pasta `bin` do PostgreSQL ao `PATH` (por exemplo `C:\Program Files\PostgreSQL\16\bin`) ou chame o executável pelo caminho completo. O `psql` pedirá a senha do usuário `postgres` a cada comando; para não digitar várias vezes, defina `$env:PGPASSWORD = "sua_senha"` apenas na sessão atual.

1. Instale as dependências do backend:

```powershell
Push-Location backend
npm install
Pop-Location
```

2. Crie o arquivo de ambiente:

```powershell
Copy-Item backend\.env.example backend\.env
```

Edite `backend\.env` e ajuste `DB_PASSWORD` (e `DB_USER`, `DB_PORT` se forem diferentes).

3. Crie o banco, a estrutura e os dados iniciais, executando os scripts a partir da raiz (os caminhos `database/...` são relativos a ela):

```powershell
$env:PGCLIENTENCODING = "UTF8"
psql -U postgres -c "CREATE DATABASE ecommerce;"
psql -U postgres -d ecommerce -v ON_ERROR_STOP=1 -f database/schema.sql
psql -U postgres -d ecommerce -v ON_ERROR_STOP=1 -f database/seed.sql
```

`PGCLIENTENCODING` evita que acentos (Informática, Áudio) sejam gravados com caracteres trocados no Windows.

> Atenção: `schema.sql` começa apagando as tabelas existentes (`DROP TABLE`). É proposital, para você recriar o banco do zero quando quiser. Não rode em um banco com dados que precisa manter.

4. Inicie o backend (o terminal fica ocupado pelo servidor; abra outro PowerShell, também na raiz, para o passo 5):

```powershell
Push-Location backend
npm start
```

Saída esperada:

```
API em execução: http://localhost:3000/api
Banco de dados conectado: ecommerce@localhost:5432
```

Para encerrar o servidor, pressione `Ctrl+C` e depois volte à raiz com `Pop-Location`. Para recarregar automaticamente ao editar arquivos, use `npm run dev` no lugar de `npm start`.

5. Verifique (em outro terminal):

```powershell
curl.exe http://localhost:3000/api/health
curl.exe http://localhost:3000/api/products
curl.exe http://localhost:3000/api/categories
```

No Windows PowerShell 5.1, `curl` sozinho é um apelido de `Invoke-WebRequest` e mostra uma resposta diferente; use `curl.exe` como acima, ou `Invoke-RestMethod http://localhost:3000/api/products`.

## Variáveis de ambiente

| Variável | Padrão | Descrição |
| --- | --- | --- |
| `PORT` | 3000 | Porta da API (contrato da equipe: 3000) |
| `DB_HOST`, `DB_PORT`, `DB_USER`, `DB_PASSWORD`, `DB_NAME` | localhost, 5432, postgres, —, ecommerce | Conexão com o PostgreSQL |
| `LOW_STOCK_THRESHOLD` | 5 | Estoque menor ou igual a este valor é "baixo" |
| `CORS_ORIGIN` | `*` | Origens permitidas, separadas por vírgula |
| `APP_TIMEZONE` | `America/Sao_Paulo` | Fuso usado para interpretar datas sem horário nos filtros do histórico de estoque (`from`, `to`). Precisa ser um nome IANA válido |

## Comportamento na inicialização

Antes de abrir a porta HTTP, o servidor verifica a conexão com o PostgreSQL, se `APP_TIMEZONE` é válido e se as 6 tabelas existem. Se algo falhar, ele mostra uma mensagem clara, **não inicia o servidor HTTP** e termina com código de saída 1. Exemplo:

```
[ERRO] Não foi possível conectar ao PostgreSQL (localhost:5432, banco "ecommerce", usuário "postgres").
O PostgreSQL recusou a conexão. Verifique se o serviço está em execução e se DB_HOST e DB_PORT estão corretos.
O servidor HTTP não foi iniciado.
```

Mensagens específicas existem para: servidor desligado, usuário ou senha inválidos, banco inexistente, banco sem as tabelas (execute `schema.sql` e `seed.sql`), fuso inválido e porta HTTP já em uso. A senha do banco nunca é exibida.

## Testes automatizados

```powershell
Push-Location backend
npm test
Pop-Location
```

Os testes usam um banco separado, `ecommerce_test` (nome derivado de `DB_NAME`), criado e recriado automaticamente a partir de `schema.sql` e `seed.sql`. O seu banco `ecommerce` não é tocado. O usuário do PostgreSQL precisa ter permissão para criar bancos (o `postgres` tem).

Cobertura: consulta pública, filtros e busca (incluindo tentativa de SQL injection), CRUD de produtos e categorias, desativação, estoque (entrada, saída, ajuste, histórico), validações, códigos HTTP, autorização (sem login, cliente comum, admin), concorrência e atomicidade das transações. Na revisão corretiva foram acrescentados:

| Arquivo de teste | O que comprova |
| --- | --- |
| `movementDates.test.js` | Filtro de datas do histórico: dia inteiro em `to`, fuso configurável, dia de 25 horas, instantes com deslocamento, datas inexistentes e intervalos invertidos |
| `categoryConcurrency.test.js` | Desativação de categoria x criação, ativação e movimentação de produto; resultado sempre consistente; sem deadlock |
| `server.test.js` | Inicialização: banco fora do ar, usuário ou banco inexistente, banco sem tabelas, fuso inválido, porta ocupada e inicialização normal com encerramento limpo |
| `money.test.js` | Aritmética em centavos, colunas `NUMERIC` sem perda, valores limite ponta a ponta e restrição `total = subtotal - desconto` |
| `dbGuarantees.test.js` | O que o banco recusa sozinho (estrutural) x o que só os serviços e as transações garantem (operacional) |
| `errorHandler.test.js` | Classificação dos erros do banco em 400, 409, 422, 500 e 503 |

Os testes de inicialização que enviam `SIGTERM` são ignorados no Windows. Eles verificam o comportamento do servidor em Linux; a execução no Windows ainda não foi feita.

## Autorização enquanto a Pessoa 2 não entrega

`backend/middleware/auth.js` é provisório e **nega o acesso** (401) a toda rota administrativa. Consultas públicas funcionam normalmente. Detalhes e como conectar o JWT em `docs/INTEGRACAO_PESSOA2.md`.

