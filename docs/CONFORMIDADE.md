# Checklist de conformidade - N2 AT2 E-commerce Web

Auditoria realizada em 26/11/2026, comparando o código do projeto com os 21 tópicos do enunciado oficial e com o documento de divisão de responsabilidades.

## Resultado por tópico

| # | Tópico do enunciado | Evidência encontrada | Situação |
|---:|---|---|---|
| 1 | Página inicial | Loja NovaStore com identidade visual, descrição, catálogo, acesso ao carrinho e área de conta | Implementado, mas não testado |
| 2 | Produtos | Tabela `products`, seed com 10 produtos e API de consulta; campos de código, nome, categoria, preço, estoque e imagem | Implementado, mas não testado |
| 3 | Exibição dos produtos | Cards gerados pelo DOM com imagem, nome, categoria, preço, estoque e ação de adicionar | Implementado, mas não testado |
| 4 | Carrinho de compras | Classes `Produto` e `Carrinho`, alteração de quantidade, remoção, persistência local e limite de estoque | Implementado, mas não testado |
| 5 | Cálculo da compra | Subtotal, desconto, total e quantidade de itens atualizados na loja; recálculo no serviço de pedidos | Implementado, mas não testado |
| 6 | Regra de desconto | 10% a partir de R$ 300,00 no frontend e backend, com configuração por variáveis de ambiente | Implementado, mas não testado |
| 7 | Busca de produtos | Busca por nome no catálogo | Implementado, mas não testado |
| 8 | Filtro por categoria | Seletor de categorias carregadas pela API | Implementado, mas não testado |
| 9 | Finalização da compra | Login obrigatório, resumo, `POST /api/orders`, confirmação com número e preservação do carrinho em caso de erro | Implementado, mas não testado |
| 10 | Programação Orientada a Objetos | Classes funcionais `Produto` e `Carrinho`, com atributos e métodos | Implementado, mas não testado |
| 11 | Funções | Funções tradicionais e arrow functions em operações da loja, painel e backend | Implementado, mas não testado |
| 12 | Estruturas de repetição | `for` nas rotinas de catálogo/painel; `while` na validação dos itens do pedido e na paginação da exportação CSV | Implementado, mas não testado |
| 13 | Situações que deverão ser tratadas | Validações de carrinho, formulários, autenticação, disponibilidade, estoque e mensagens de erro | Implementado, mas não testado |
| 14 | Arquitetura da aplicação | Frontend HTML/CSS/JS, API Node.js/Express e PostgreSQL, comunicação HTTP/JSON | Implementado, mas não testado |
| 15 | Banco de dados e API | Seis tabelas relacionais, PK/FK, scripts SQL e rotas de produtos, categorias, estoque, autenticação e pedidos | Implementado, mas não testado |
| 16 | Login e controle de acesso | Cadastro público cria cliente; bcrypt, JWT, `GET /api/auth/me`, middleware e autorização administrativa | Implementado, mas não testado |
| 17 | Painel administrativo | Dashboard, produtos, categorias, estoque, movimentações e consulta de pedidos administrativos | Implementado, mas não testado |
| 18 | Gerenciamento de estoque | Entradas, saídas, ajustes, histórico, validações e baixa transacional na compra | Implementado, mas não testado |
| 19 | Integração e situações adicionais | Tratamento de 401/403/404/409/422/503, falhas de estoque e erros de persistência; proteção de pedidos por proprietário | Implementado, mas não testado |
| 20 | Cadastro e gerenciamento de conta | Cadastro de nome, e-mail e senha, confirmação de senha, perfil cliente fixo, sessão e logout | Implementado, mas não testado |
| 21 | Histórico e acompanhamento de pedidos | Lista de pedidos do cliente, detalhes, itens, quantidades, valores, desconto, total e situação | Implementado, mas não testado |

## Percentual

- Tópicos com implementação identificada na inspeção do código: **21 de 21 (100%)**.
- Tópicos comprovados por execução ponta a ponta com PostgreSQL: **não foi possível determinar neste ambiente**.

O percentual de 100% representa a existência de implementação identificável para cada tópico. Não representa aprovação em teste de integração nem substitui a demonstração funcional exigida pelo professor.

## Verificações realizadas neste ambiente

| Verificação | Resultado |
|---|---|
| `node --check` em todos os arquivos JavaScript | Aprovado |
| Leitura sintática de `package.json`, `backend/package.json` e `backend/package-lock.json` | Aprovado |
| Parse HTML da loja, IDs duplicados e referências `$('id')` | Aprovado; nenhum ID duplicado ou seletor ausente |
| Teste isolado do validador de pedidos | Aprovado; consolida itens repetidos, ordena os produtos e rejeita payloads inválidos |
| Teste isolado da aritmética monetária | Aprovado; centavos e arredondamento percentual conferidos |
| Renderização do PDF oficial | As 13 páginas foram renderizadas e revisadas visualmente |
| `npm test` | Execução incompleta: 4 testes do módulo de tratamento de erros passaram; os demais arquivos de teste não carregaram por dependências ausentes (`dotenv`, `jsonwebtoken`, `pg` e outras) |
| Instalação com `npm ci` | Não concluída; o registro npm retornou falhas de DNS `EAI_AGAIN` |
| Testes com PostgreSQL | Não executados; `psql` e `pg_isready` não estão instalados neste ambiente |
| Teste manual no navegador | Não concluído; o Chromium bloqueou a navegação para arquivos/endereços locais com `ERR_BLOCKED_BY_ADMINISTRATOR` |

## Observações de implementação

- A loja não apresenta produtos fictícios quando a API está indisponível. O carrinho local é preservado, mas a finalização fica bloqueada até que o servidor volte.
- O pedido só é removido do carrinho depois da resposta de sucesso do backend.
- Em erro de estoque (`422`), o catálogo é atualizado sem alterar automaticamente as quantidades que o cliente tinha no carrinho.
- O logout remove somente token e dados de usuário. O carrinho permanece no navegador.
- O painel administrativo valida a sessão armazenada em `GET /api/auth/me` antes de exibir a área administrativa.
- A validação dos itens de `POST /api/orders` utiliza `while`, cumprindo também a distribuição sugerida para a Pessoa 2. O painel conserva o `while` de paginação da exportação de movimentações.
- O banco não precisou de alterações. `database/schema.sql` continua recriando as tabelas, portanto deve ser usado somente em banco novo/de desenvolvimento, conforme o aviso do README.

## Pendências para a validação final da equipe

1. Executar `npm ci` em uma máquina com acesso ao registro npm.
2. Criar/configurar PostgreSQL e aplicar `database/schema.sql` e `database/seed.sql` em um banco de desenvolvimento.
3. Executar `npm test` com o banco de testes separado e corrigir qualquer falha real que surgir.
4. Fazer a demonstração no navegador dos fluxos de cadastro, login, checkout, histórico e painel administrativo.
5. Confirmar as credenciais de demonstração após carregar o seed.

Até que essas etapas sejam executadas, as funcionalidades são classificadas como implementadas, porém ainda não comprovadas em execução integrada.
