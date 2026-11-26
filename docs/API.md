# Referência da API

Base: `http://localhost:3000/api` — requisições e respostas em JSON.

Os exemplos de resposta abaixo foram gerados executando a API real sobre o seed.

## Convenções

**Sucesso:** o corpo é o próprio recurso (objeto) ou uma lista (array), sem envelope.

**Erro:** sempre este formato.

```json
{
  "message": "Dados inválidos.",
  "errors": [{ "field": "price", "message": "Não pode ser negativo." }]
}
```

`errors` só aparece quando há detalhes por campo.

| Código | Quando |
| --- | --- |
| 200 | Consulta ou atualização bem-sucedida |
| 201 | Recurso ou movimentação criada |
| 400 | Dados malformados: campo ausente, tipo errado, valor negativo, JSON inválido, id inválido, data ou intervalo de datas inválido |
| 401 | Sem autenticação |
| 403 | Autenticado, mas não é administrador |
| 404 | Recurso inexistente (ou inativo, na consulta pública) |
| 409 | Conflito: código ou nome duplicado, categoria com produtos ativos, produto alterado por outra operação ao mesmo tempo (tente novamente) |
| 422 | Dados válidos, mas violam regra de negócio: estoque insuficiente, categoria inexistente/desativada, ajuste sem alteração |
| 503 | Banco de dados indisponível |
| 500 | Erro interno inesperado (sem detalhes técnicos na resposta) |

**Autenticação:** endpoints públicos não exigem token. Endpoints protegidos exigem `Authorization: Bearer <token>`. As permissões administrativas são verificadas no backend com base no perfil atual do usuário no PostgreSQL.

---

## Autenticação e conta

### POST /api/auth/register — público

Cadastra um cliente. O perfil não pode ser escolhido pelo frontend: todo cadastro público recebe `role: "client"`.

```json
{
  "name": "Maria da Silva",
  "email": "maria@example.com",
  "password": "senhaForte123"
}
```

201 com `{ "token": "...", "user": { "id", "name", "email", "role", "created_at" } }`. A senha é armazenada com bcrypt. Nome, e-mail e senha são validados; senha deve possuir pelo menos 8 caracteres e no máximo 72 bytes. E-mail duplicado retorna 409.

### POST /api/auth/login — público

```json
{ "email": "admin@loja.com", "password": "Admin@123" }
```

200 com `{ "token": "...", "user": { "id", "name", "email", "role", "created_at" } }`. E-mail não diferencia maiúsculas/minúsculas. Credenciais incorretas retornam 401 com a mesma mensagem, independentemente de o e-mail existir.

### GET /api/auth/me — autenticado

Envie `Authorization: Bearer <token>`. Responde `{ "user": { "id", "name", "email", "role" } }`. O middleware consulta novamente o banco a cada requisição, então usuário removido ou perfil alterado passa a valer imediatamente.

O logout é feito pelo frontend descartando o token e os dados da sessão; não existe endpoint de logout porque a autenticação usa JWT sem sessão persistida no servidor.

---

## Pedidos

O backend aceita somente identificadores de produtos e quantidades no corpo da compra. Preços, subtotal, desconto, total, situação e usuário são determinados no servidor a partir do banco de dados.

### POST /api/orders — cliente/admin autenticado

```json
{
  "items": [
    { "product_id": 1, "quantity": 2 },
    { "product_id": 6, "quantity": 1 }
  ]
}
```

201 com os dados do pedido, incluindo `id`, `user_id`, `subtotal`, `discount_percent`, `discount`, `total`, `status`, `created_at` e `items`. Cada item contém `product_id`, `product_name`, `quantity`, `unit_price` e `line_total`.

O backend bloqueia os produtos durante a confirmação, verifica estoque e situação, calcula os valores usando centavos e aplica 10% de desconto a partir de R$ 300,00 (configurável por `DISCOUNT_MIN_SUBTOTAL` e `DISCOUNT_PERCENT`). O pedido, seus itens, as saídas de estoque e o histórico de movimentações são gravados em uma única transação.

Erros relevantes: 401 sem login; 400 para lista/campos inválidos; 422 para produto inexistente, inativo ou estoque insuficiente. A transação é revertida quando a compra não pode ser concluída.

### GET /api/orders — autenticado

Retorna somente os pedidos do usuário autenticado, do mais recente para o mais antigo. Aceita `limit` (padrão 50, máximo 200) e `offset` (padrão 0).

### GET /api/orders/:id — proprietário ou administrador

Retorna o pedido e os itens. Um cliente que tente consultar pedido de outra pessoa recebe 404, sem revelar que o identificador existe.

### GET /api/admin/orders — administrador

Lista pedidos de todos os clientes, incluindo `user_name` e `user_email`. Aceita `limit`, `offset`, `status` (`Concluído` ou `Cancelado`) e `user_id`.

### GET /api/admin/orders/summary — administrador

Retorna indicadores agregados: `total_orders`, `completed_orders`, `canceled_orders` e `revenue`.

### GET /api/admin/orders/:id — administrador

Consulta qualquer pedido, incluindo identificação do cliente e itens.

---

## Produtos

Contrato do produto:

```json
{
  "id": 1,
  "code": "PROD001",
  "name": "Teclado Mecânico RGB",
  "category_id": 1,
  "category_name": "Informática",
  "price": 199.9,
  "stock": 15,
  "image_url": "https://placehold.co/400x300/png?text=Teclado+Mecanico",
  "active": true
}
```

`price` e `stock` são sempre números. `category_name` é um campo adicional; os campos do contrato original continuam todos presentes.

### GET /api/products — público

Lista apenas produtos **ativos**, ordenados por nome.

| Parâmetro | Descrição |
| --- | --- |
| `search` | Busca por parte do nome, sem diferenciar maiúsculas |
| `category_id` | Filtra por categoria |
| `include_inactive=true` | Inclui inativos. **Exige admin** |

`GET /api/products?search=mouse` → 200

```json
[
  {
    "id": 2, "code": "PROD002", "name": "Mouse Gamer 7200 DPI",
    "category_id": 2, "category_name": "Games", "price": 129.9, "stock": 25,
    "image_url": "https://placehold.co/400x300/png?text=Mouse+Gamer", "active": true
  },
  {
    "id": 6, "code": "PROD006", "name": "Mousepad Extra Grande",
    "category_id": 3, "category_name": "Acessórios", "price": 59.9, "stock": 40,
    "image_url": "https://placehold.co/400x300/png?text=Mousepad+XL", "active": true
  }
]
```

Busca sem resultado retorna `200` com `[]` (o frontend exibe a mensagem "nenhum produto encontrado").

Produto com `stock: 0` **é listado**; o frontend deve exibi-lo como indisponível e bloquear "Adicionar ao carrinho".

### GET /api/products/:id — público

200 com o produto. 404 se não existir ou estiver inativo (admin vê inativos com `?include_inactive=true`). 400 se o id não for inteiro positivo.

### POST /api/products — admin

```json
{
  "code": "prod011",
  "name": "SSD 480GB",
  "category_id": 1,
  "price": 289.9,
  "stock": 12,
  "image_url": "https://exemplo.com/ssd.jpg"
}
```

201 com o produto criado (o `code` é normalizado para maiúsculas):

```json
{
  "id": 11, "code": "PROD011", "name": "SSD 480GB",
  "category_id": 1, "category_name": "Informática", "price": 289.9, "stock": 12,
  "image_url": "https://exemplo.com/ssd.jpg", "active": true
}
```

Obrigatórios: `code`, `name`, `category_id`, `price`. Opcionais: `stock` (padrão 0), `image_url` (padrão nulo), `active` (padrão true). Se `stock > 0`, uma movimentação de entrada com motivo "Estoque inicial" é registrada junto, na mesma transação.

Erro de validação → 400:

```json
{
  "message": "Dados inválidos.",
  "errors": [
    { "field": "code", "message": "Campo obrigatório." },
    { "field": "name", "message": "Não pode ser vazio." },
    { "field": "category_id", "message": "Campo obrigatório." },
    { "field": "price", "message": "Não pode ser negativo." }
  ]
}
```

Código repetido → 409 `{"message": "Já existe um produto com este código."}`. Categoria inexistente ou desativada → 422.

Regras de `price`: número (não texto), maior ou igual a 0, no máximo 2 casas decimais e no máximo 99999999.99. Valores com resíduo de ponto flutuante de até 1e-6 de centavo (como `0.30000000000000004`) são normalizados ao centavo mais próximo; valores a meio caminho entre dois centavos (`10.005`) são recusados com 400. `stock`: inteiro maior ou igual a 0.

### PUT /api/products/:id — admin

Atualização parcial: envie só os campos que mudam (`code`, `name`, `category_id`, `price`, `image_url`, `active`). Retorna 200 com o produto atualizado. **Não aceita `stock`** (400): saldo só muda pelos endpoints de `/api/stock`, para que todo movimento fique no histórico.

### DELETE /api/products/:id — admin

Desativa o produto (`active: false`), sem apagar. Retorna 200 com o produto. Histórico de pedidos e movimentações permanece íntegro.

---

## Categorias

```json
{ "id": 1, "name": "Informática", "active": true }
```

### GET /api/categories — público

Lista categorias ativas, ordenadas por nome. `?include_inactive=true` (admin) inclui as inativas.

```json
[
  { "id": 3, "name": "Acessórios", "active": true },
  { "id": 2, "name": "Games", "active": true },
  { "id": 1, "name": "Informática", "active": true },
  { "id": 4, "name": "Áudio", "active": true }
]
```

A ordem alfabética depende da collation do banco; se o frontend precisar de ordem exata, ordene no JavaScript com `localeCompare`.

### GET /api/categories/:id — público

200 ou 404 (inativa também retorna 404 para o público).

### POST /api/categories — admin

Corpo `{ "name": "Livros" }` → 201. Nome repetido, sem diferenciar maiúsculas → 409.

### PUT /api/categories/:id — admin

Corpo com `name` e/ou `active` → 200.

### DELETE /api/categories/:id — admin

Desativa. Se houver produtos **ativos** na categoria → 409:

```json
{ "message": "Não é possível desativar a categoria: existem 4 produto(s) ativo(s) nela." }
```

---

## Estoque (todas as rotas são admin)

Status do saldo: `out` (estoque 0), `low` (de 1 até `LOW_STOCK_THRESHOLD`, padrão 5), `ok` (acima disso).

### GET /api/stock

Saldos de todos os produtos (inclusive inativos, com o campo `active`). Filtros: `status` (`ok`, `low`, `out`) e `search` (nome ou código).

`GET /api/stock?status=low` → 200

```json
[
  {
    "id": 8, "code": "PROD008", "name": "Cadeira Gamer Ergonômica",
    "category_id": 2, "category_name": "Games",
    "stock": 5, "min_stock": 5, "status": "low", "active": true
  },
  {
    "id": 4, "code": "PROD004", "name": "Headset Gamer 7.1",
    "category_id": 2, "category_name": "Games",
    "stock": 4, "min_stock": 5, "status": "low", "active": true
  }
]
```

### GET /api/stock/summary

Indicadores para o painel (considera apenas produtos ativos em `low_stock` e `out_of_stock`).

```json
{
  "total_products": 11,
  "active_products": 11,
  "low_stock": 2,
  "out_of_stock": 1,
  "low_stock_threshold": 5
}
```

### GET /api/stock/movements

Histórico, do mais recente para o mais antigo. Filtros opcionais: `product_id`, `type` (`entry`, `exit`, `adjustment`), `from` e `to` (veja "Datas e fuso horário" abaixo), `limit` (padrão 100, máximo 500), `offset`.

**Datas e fuso horário.** O campo `created_at` das respostas é sempre um instante em **UTC** no formato ISO (`2026-11-08T02:30:00.000Z`). Para filtrar, `from` e `to` seguem esta convenção, com o fuso definido pela variável `APP_TIMEZONE` do servidor (padrão `America/Sao_Paulo`):

| Formato enviado | Significado |
| --- | --- |
| `2026-11-07` (somente data) em `from` | A partir de 00:00:00 daquele dia no fuso da aplicação, inclusive |
| `2026-11-07` (somente data) em `to` | Até o **fim do dia inteiro** naquele fuso, ou seja, antes de 00:00:00 do dia seguinte. Movimentações das 23:30 ou das 23:59:59.999 entram |
| `2026-11-07T12:00:00-03:00`, `...Z` | Instante exato, inclusivo nas duas pontas |
| `2026-11-07T12:00:00` (sem deslocamento) | Instante no fuso da aplicação, inclusivo nas duas pontas |

Dias com 23 ou 25 horas (horário de verão, quando o fuso configurado o tem) são tratados corretamente.

Exemplos (com o fuso padrão): `from=2026-11-07&to=2026-11-07` retorna tudo o que aconteceu no dia 7 de novembro, de 00:00 às 23:59:59.999 no horário de Brasília. `to=2026-11-07T12:00:00-03:00` retorna até o meio-dia daquele dia, inclusive.

Observação sobre `+`: em uma URL, o sinal `+` é lido como espaço. O servidor entende `2026-11-07T18:00:00+03:00` mesmo sem codificação, mas o recomendado é enviar `%2B` (`...T18:00:00%2B03:00`). O sinal `-` não tem esse problema.

Respostas de erro (400): data inexistente (`2026-02-30`), mês ou hora fora da faixa, formato desconhecido (`07/11/2026`, `ontem`), ano fora de 1900 a 2200, e **intervalo invertido** (`from` posterior a `to`):

```json
{
  "message": "Intervalo de datas inválido.",
  "errors": [{ "field": "to", "message": "Deve ser igual ou posterior a \"from\"." }]
}
```

`from` e `to` iguais, ou no mesmo dia, são válidos.

```json
[
  {
    "id": 12, "product_id": 3, "product_code": "PROD003",
    "product_name": "Monitor 24 Polegadas Full HD",
    "type": "adjustment", "quantity": 2,
    "previous_stock": 8, "resulting_stock": 6,
    "reason": "Contagem do inventário",
    "user_id": 1, "user_name": "Administrador da Loja",
    "order_id": null, "created_at": "2026-11-07T22:48:35.009Z"
  }
]
```

`order_id` é preenchido quando a saída veio de um pedido. `user_name` vem do usuário responsável (nulo se a movimentação não tiver usuário).

### POST /api/stock/entries — reposição

```json
{ "product_id": 4, "quantity": 10, "reason": "Reposição do fornecedor" }
```

`reason` é opcional (padrão "Reposição de estoque"). 201:

```json
{
  "id": 11, "product_id": 4, "type": "entry", "quantity": 10,
  "previous_stock": 4, "resulting_stock": 14,
  "reason": "Reposição do fornecedor", "user_id": 1, "order_id": null,
  "created_at": "2026-11-07T22:48:35.000Z"
}
```

### POST /api/stock/exits — saída administrativa

```json
{ "product_id": 7, "quantity": 1, "reason": "Produto danificado" }
```

`reason` obrigatório. Se `quantity` for maior que o saldo → 422, sem alterar nada:

```json
{
  "message": "Estoque insuficiente para a operação.",
  "errors": [{
    "field": "quantity",
    "message": "Estoque disponível: 0. Quantidade solicitada: 1.",
    "product_id": 7, "available": 0, "requested": 1
  }]
}
```

### POST /api/stock/adjustments — correção de inventário

```json
{ "product_id": 3, "new_stock": 6, "reason": "Contagem do inventário" }
```

Informa o **novo saldo** contado (`new_stock`, inteiro ≥ 0); `reason` obrigatório. A movimentação registra a diferença em `quantity` e os saldos anterior e posterior mostram o sentido. Se o novo saldo for igual ao atual → 422. 201 com a movimentação:

```json
{
  "id": 12, "product_id": 3, "type": "adjustment", "quantity": 2,
  "previous_stock": 8, "resulting_stock": 6,
  "reason": "Contagem do inventário", "user_id": 1, "order_id": null,
  "created_at": "2026-11-07T22:48:35.009Z"
}
```

Em todas as operações de escrita: `quantity` deve ser inteiro maior que 0 (nulo, zero, negativo, decimal ou texto → 400); produto inexistente → 404.

---

## Resumo por integrante

**Pessoa 3 (catálogo e carrinho):** `GET /api/products` (com `search` e `category_id`) e `GET /api/categories`, sem autenticação. Use `id`, `price`, `stock` para o carrinho; `stock === 0` significa indisponível. Item do carrinho enviado ao backend: `{ product_id, quantity }`.

**Pessoa 5 (painel administrativo):**

| Tela | Endpoint |
| --- | --- |
| Indicadores | `GET /api/stock/summary` e `GET /api/admin/orders/summary` |
| Lista de produtos (inclui inativos) | `GET /api/products?include_inactive=true` |
| Cadastrar / editar / desativar | `POST`, `PUT`, `DELETE /api/products` |
| Categorias | `GET /api/categories?include_inactive=true`, `POST`, `PUT`, `DELETE` |
| Saldos e destaque de estoque baixo | `GET /api/stock` (campo `status`) |
| Entrada / saída / ajuste | `POST /api/stock/entries`, `/exits`, `/adjustments` |
| Histórico | `GET /api/stock/movements` |
| Pedidos | `GET /api/admin/orders`, `GET /api/admin/orders/:id` |

**Pessoa 2 (autenticação e pedidos):** cadastro/login JWT, `GET /api/auth/me`, criação de pedidos em `POST /api/orders` e consulta protegida por proprietário. O painel administrativo usa os endpoints `/api/admin/orders*`.

Trate 401 (sem login) e 403 (não é admin) redirecionando para o login ou mostrando acesso negado.
