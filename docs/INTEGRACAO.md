# Integração do E-commerce Web

Este documento registra como o backend, a loja, o painel administrativo e a implementação de autenticação/pedidos da Pessoa 2 funcionam em conjunto.

## 1. Componentes integrados

| Componente | Responsabilidade | Arquivos principais |
| --- | --- | --- |
| Backend base | API Express, conexão PostgreSQL, produtos, categorias e estoque | `backend/app.js`, `backend/server.js`, `backend/services/` |
| Pessoa 2 | Cadastro, login, validação JWT, criação e consulta de pedidos | `backend/middleware/auth.js`, `backend/services/authService.js`, `backend/services/orderService.js` |
| Loja | Catálogo, busca, filtros, carrinho, cadastro/login, checkout e histórico do cliente | `storefront/index.html`, `storefront/script.js` |
| Painel | Indicadores, produtos, categorias, estoque, movimentações e pedidos | `admin-panel/` |

A implementação da Pessoa 2 foi encaixada no backend existente. O pool PostgreSQL, o schema, as regras de estoque, a aritmética monetária, o tratamento de erros e o servidor original foram mantidos.

## 2. Fluxo de autenticação

1. O cliente envia nome, e-mail e senha para `POST /api/auth/register`, ou e-mail e senha para `POST /api/auth/login`.
2. O serviço consulta/grava o usuário em `users`; a senha é armazenada com bcrypt, nunca em texto puro.
3. A API devolve um JWT e os dados públicos do usuário.
4. Nas rotas protegidas, o middleware valida a assinatura/expiração do JWT e consulta novamente o usuário no banco. Assim, o perfil efetivo é sempre o que está persistido no PostgreSQL.
5. `requireAdmin` permite operações administrativas apenas ao perfil `admin`.

O cadastro público cria exclusivamente usuários `client`. A existência de um campo `role` enviado pelo cliente não altera essa regra.

## 3. Fluxo de pedidos

O cliente autenticado envia para `POST /api/orders` apenas `product_id` e `quantity`. O backend:

- valida a lista e consolida itens repetidos;
- trava os produtos em ordem crescente de identificador para reduzir deadlocks em compras simultâneas;
- consulta nome, preço, situação e estoque diretamente no banco;
- rejeita produto inexistente, inativo ou com estoque insuficiente;
- recalcula subtotal, desconto de 10% a partir de R$ 300,00 e total;
- grava pedido, itens e movimentações de saída na mesma transação;
- atualiza os saldos de estoque e retorna o pedido criado.

Os preços, valores totais, usuário, situação e desconto enviados pelo frontend não são usados como fonte de verdade. Em qualquer falha durante o processo, a transação é revertida.

## 4. Contrato dos endpoints

| Endpoint | Acesso | Finalidade |
| --- | --- | --- |
| `POST /api/auth/register` | Público | Cadastrar cliente e iniciar sessão |
| `POST /api/auth/login` | Público | Autenticar usuário |
| `GET /api/auth/me` | Autenticado | Consultar usuário da sessão |
| `POST /api/orders` | Cliente/admin autenticado | Registrar um pedido |
| `GET /api/orders` | Autenticado | Listar somente os pedidos do usuário |
| `GET /api/orders/:id` | Proprietário/admin | Consultar um pedido específico |
| `GET /api/admin/orders` | Administrador | Listar pedidos de todos os clientes |
| `GET /api/admin/orders/:id` | Administrador | Consultar pedido e itens |
| `GET /api/admin/orders/summary` | Administrador | Indicadores agregados de pedidos |

O painel administrativo usa `/api/admin/orders` e `/api/admin/orders/summary`. A rota `/api/orders` permanece restrita aos pedidos do usuário autenticado; isso evita que uma sessão de cliente acesse dados de outros compradores.

A loja recupera a sessão com `GET /api/auth/me`, guarda o token e o usuário nas chaves definidas em `shared/app-config.js`, e encerra a sessão removendo esses dados do navegador. O logout não apaga o carrinho. Quando o visitante tenta finalizar a compra sem login, a tela de autenticação é aberta e o carrinho permanece intacto; após o login, o resumo do checkout é apresentado novamente.

A confirmação envia `POST /api/orders` com `{ items: [{ product_id, quantity }] }`. O carrinho só é limpo após a resposta de sucesso. Em erros de autenticação ou estoque, a compra não é simulada e os itens não são descartados. O histórico usa `GET /api/orders`; cada botão de detalhes consulta `GET /api/orders/:id`.

## 5. Configuração

Configure no arquivo `backend/.env`:

- `JWT_SECRET`: segredo aleatório com pelo menos 16 caracteres; obrigatório em produção.
- `JWT_EXPIRES_IN`: validade do token, por padrão `8h`.
- `DISCOUNT_MIN_SUBTOTAL`: mínimo para desconto, por padrão `300`.
- `DISCOUNT_PERCENT`: percentual aplicado, por padrão `10`.

Por compatibilidade com uma configuração anterior, `AUTH_TOKEN_SECRET` e `AUTH_TOKEN_TTL` ainda são aceitos como nomes alternativos. Em desenvolvimento, se nenhum segredo for configurado, a API gera um segredo temporário e informa que os tokens deixarão de valer ao reiniciar o servidor.

## 6. Responsabilidades preservadas

- `productService.findByIdsForUpdate` continua responsável pelo bloqueio ordenado dos produtos.
- `stockService.registerExit` continua fazendo a baixa e registrando `stock_movements`.
- `database.withTransaction` continua controlando `BEGIN`, `COMMIT` e `ROLLBACK`.
- `errorHandler` continua padronizando respostas HTTP, inclusive duplicidade de e-mail (`409`) e estoque insuficiente (`422`).
- `database/schema.sql` e `database/seed.sql` não precisaram de alterações para receber a Pessoa 2.

A interface pública da loja integra o catálogo e carrinho existentes às APIs de cadastro, login e pedidos, preservando a identidade visual da NovaStore. Se a API não estiver disponível, não são usados produtos fictícios no lugar do catálogo persistente. O painel também valida a sessão no backend antes de exibir as funcionalidades administrativas.

A estrutura `while` para validação de itens de compra está em `backend/validators/orderValidator.js`; a estrutura `while` de paginação da exportação CSV permanece em `admin-panel/js/movements.js`. As duas possuem condição de parada e finalidade operacional.
