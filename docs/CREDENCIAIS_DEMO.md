# Credenciais de demonstração

**Uso exclusivo para avaliação e desenvolvimento local.** Não use estas senhas em nenhum ambiente real.

| Perfil | E-mail | Senha |
| --- | --- | --- |
| Administrador | admin@loja.com | Admin@123 |
| Cliente | cliente@loja.com | Cliente@123 |

No banco, as senhas existem somente como hash bcrypt (custo 10) em `database/seed.sql`. Os hashes foram gerados com `bcryptjs` e verificados: cada hash confere com a senha acima e rejeita senhas erradas. Quem implementar o login (Pessoa 2) pode comparar com `bcrypt.compare` (ou `bcryptjs.compare`); os hashes usam o prefixo `$2b$`, compatível com ambas as bibliotecas.

O login ainda não existe nesta entrega: ele é responsabilidade da Pessoa 2.
