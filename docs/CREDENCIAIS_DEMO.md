# Credenciais de demonstração

**Uso exclusivo para avaliação e desenvolvimento local.** Não use estas senhas em nenhum ambiente real.

| Perfil | E-mail | Senha |
| --- | --- | --- |
| Administrador | admin@loja.com | Admin@123 |
| Cliente | cliente@loja.com | Cliente@123 |

As senhas são armazenadas como hashes bcrypt na tabela `users`, por meio do seed em `database/seed.sql`. O cadastro público sempre cria perfil `client`; não é possível selecionar ou solicitar o perfil de administrador pelo formulário/API pública.

A autenticação definitiva está integrada em `backend/services/authService.js` e `backend/middleware/auth.js`. Os tokens JWT são assinados com `JWT_SECRET` e têm validade configurável por `JWT_EXPIRES_IN`.
