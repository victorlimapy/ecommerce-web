const API = APP_CONFIG.apiUrl;
const CHAVE_CARRINHO = APP_CONFIG.cartKey;
const CHAVE_TOKEN = APP_CONFIG.session.tokenKey;
const CHAVE_USUARIO = APP_CONFIG.session.userKey;
const dinheiro = (valor) => (valor / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });

function paraCentavos(valor) {
  const texto = String(valor);
  if (!/^\d+(\.\d{1,2})?$/.test(texto)) throw new Error('Preço inválido: ' + texto);
  const [reais, centavos = ''] = texto.split('.');
  return Number(reais) * 100 + Number(centavos.padEnd(2, '0'));
}

function dinheiroDoBanco(valor) {
  try {
    return dinheiro(paraCentavos(valor));
  } catch (erro) {
    return '—';
  }
}

class Produto {
  constructor(dados) {
    this.id = Number(dados.id);
    this.name = String(dados.name);
    this.category_id = dados.category_id;
    this.category_name = dados.category_name || dados.category?.name || '';
    this.price = dados.price;
    this.stock = Number(dados.stock);
    this.active = dados.active !== false;
    this.image_url = dados.image_url || '';
  }
}

class Carrinho {
  constructor() {
    try {
      const dados = JSON.parse(localStorage.getItem(CHAVE_CARRINHO) || '[]');
      this.itens = Array.isArray(dados) ? dados.filter((item) =>
        Number.isInteger(item.product_id) && Number.isInteger(item.quantity) && item.quantity > 0
      ) : [];
    } catch (erro) {
      this.itens = [];
    }
  }

  salvar() {
    localStorage.setItem(CHAVE_CARRINHO, JSON.stringify(this.itens));
  }

  quantidade(id) {
    return this.itens.find((item) => item.product_id === id)?.quantity || 0;
  }

  estoqueDisponivel(produto) {
    return Math.max(0, produto.stock - this.quantidade(produto.id));
  }

  adicionar(produto) {
    if (produto.stock <= 0) throw new Error('Produto sem estoque.');
    this.alterar(produto.id, this.quantidade(produto.id) + 1);
  }

  alterar(id, quantidade) {
    const produto = produtos.find((item) => item.id === id && item.active);
    if (!produto) throw new Error('Produto indisponível.');
    if (!Number.isInteger(quantidade) || quantidade < 0) throw new Error('Quantidade inválida.');
    if (quantidade > produto.stock) throw new Error('Estoque insuficiente. Disponível: ' + produto.stock);
    this.itens = this.itens.filter((item) => item.product_id !== id);
    if (quantidade > 0) this.itens.push({ product_id: id, quantity: quantidade });
    this.salvar();
  }

  remover(id) {
    this.itens = this.itens.filter((item) => item.product_id !== id);
    this.salvar();
  }

  limpar() {
    this.itens = [];
    this.salvar();
  }

  paraPedido() {
    return this.itens.map(({ product_id, quantity }) => ({ product_id, quantity }));
  }
}

let produtos = [];
let categorias = [];
let apiDisponivel = false;
let usuarioAtual = null;
let modoAutenticacao = 'login';
let continuarParaCheckout = false;
let pedidoEmEnvio = false;
const carrinho = new Carrinho();
const $ = (id) => document.getElementById(id);
const avisar = (id, mensagem) => { $(id).textContent = mensagem; };

function criarElemento(tag, texto, pai, classe = '') {
  const elemento = document.createElement(tag);
  if (texto !== undefined && texto !== null) elemento.textContent = String(texto);
  if (classe) elemento.className = classe;
  if (pai) pai.appendChild(elemento);
  return elemento;
}

async function requisitar(caminho, opcoes = {}) {
  const cabecalhos = { Accept: 'application/json' };
  const token = localStorage.getItem(CHAVE_TOKEN);
  if (token) cabecalhos.Authorization = 'Bearer ' + token;
  if (opcoes.body !== undefined) cabecalhos['Content-Type'] = 'application/json';

  let resposta;
  try {
    resposta = await fetch(API + caminho, {
      method: opcoes.method || 'GET',
      headers: cabecalhos,
      body: opcoes.body === undefined ? undefined : JSON.stringify(opcoes.body),
    });
  } catch (erro) {
    const falha = new Error('Não foi possível se comunicar com o servidor. Verifique se o backend está em execução.');
    falha.status = 0;
    throw falha;
  }

  let dados = null;
  try {
    dados = await resposta.json();
  } catch (erro) {
    dados = null;
  }

  if (!resposta.ok) {
    const falha = new Error(dados?.message || 'Não foi possível concluir a operação.');
    falha.status = resposta.status;
    falha.errors = Array.isArray(dados?.errors) ? dados.errors : [];
    throw falha;
  }
  return dados;
}

function extrairLista(json, chave) {
  if (Array.isArray(json)) return json;
  if (Array.isArray(json?.[chave])) return json[chave];
  if (Array.isArray(json?.data)) return json.data;
  throw new Error('Formato de resposta inesperado na API.');
}

async function carregar({ ajustarCarrinho = true } = {}) {
  avisar('mensagem-produtos', 'Carregando produtos...');
  try {
    const [resProdutos, resCategorias] = await Promise.all([
      requisitar('/products'),
      requisitar('/categories'),
    ]);
    produtos = extrairLista(resProdutos, 'products').map((produto) => new Produto(produto));
    categorias = extrairLista(resCategorias, 'categories');
    apiDisponivel = true;
    preencherCategorias();
    let houveAjuste = false;
    if (ajustarCarrinho) {
      for (const item of [...carrinho.itens]) {
        const produto = produtos.find((atual) => atual.id === item.product_id && atual.active);
        if (!produto) {
          carrinho.remover(item.product_id);
          houveAjuste = true;
        } else if (item.quantity > produto.stock) {
          carrinho.alterar(produto.id, produto.stock);
          houveAjuste = true;
        }
      }
    }
    avisar('mensagem-produtos', produtos.length ? 'Produtos carregados da loja.' : 'Nenhum produto cadastrado no momento.');
    if (houveAjuste) avisar('mensagem-carrinho', 'O carrinho foi atualizado conforme o estoque atual.');
  } catch (erro) {
    apiDisponivel = false;
    produtos = [];
    categorias = [];
    preencherCategorias();
    avisar('mensagem-produtos', erro.message || 'Não foi possível carregar os produtos.');
  }
  mostrarProdutos();
  mostrarCarrinho();
}

function preencherCategorias() {
  const seletor = $('categoria');
  const valorAtual = seletor.value;
  seletor.replaceChildren();
  criarElemento('option', 'Todas as categorias', seletor).value = '';
  for (const categoria of categorias) {
    const opcao = criarElemento('option', categoria.name, seletor);
    opcao.value = categoria.id;
  }
  if ([...seletor.options].some((opcao) => opcao.value === valorAtual)) seletor.value = valorAtual;
}

function mostrarProdutos() {
  const lista = $('lista-produtos');
  lista.replaceChildren();
  if (!apiDisponivel) {
    criarElemento('p', 'Não foi possível conectar à loja. Os produtos reais dependem do servidor e não serão substituídos por dados fictícios. Tente novamente quando a API estiver disponível.', lista, 'empty');
    return;
  }

  const busca = $('busca').value.trim().toLocaleLowerCase('pt-BR');
  const categoria = $('categoria').value;
  const filtrados = produtos.filter((produto) => produto.active &&
    produto.name.toLocaleLowerCase('pt-BR').includes(busca) &&
    (!categoria || String(produto.category_id) === categoria));

  if (!filtrados.length) {
    criarElemento('p', '🔎 Nenhum produto encontrado. Tente outra busca.', lista, 'empty');
  }

  for (const produto of filtrados) {
    const bloco = criarElemento('article', undefined, lista, 'product-card');
    const foto = criarElemento('div', undefined, bloco, 'product-image');
    if (produto.image_url && /^https?:\/\//i.test(produto.image_url)) {
      const imagem = criarElemento('img', undefined, foto);
      imagem.src = produto.image_url;
      imagem.alt = produto.name;
      imagem.loading = 'lazy';
      imagem.onerror = () => { imagem.remove(); foto.textContent = '📦'; };
    } else {
      const nome = produto.name.toLowerCase();
      foto.textContent = nome.includes('teclado') ? '⌨️' : nome.includes('mousepad') ? '🖥️' :
        nome.includes('mouse') ? '🖱️' : nome.includes('fone') ? '🎧' :
        nome.includes('webcam') ? '📷' : nome.includes('monitor') ? '🖥️' : '📦';
    }
    const conteudo = criarElemento('div', undefined, bloco, 'product-content');
    const nomeCategoria = categorias.find((item) => String(item.id) === String(produto.category_id))?.name || produto.category_name;
    criarElemento('span', nomeCategoria || 'Tecnologia', conteudo, 'category-label');
    criarElemento('h3', produto.name, conteudo);
    criarElemento('p', dinheiro(paraCentavos(produto.price)), conteudo, 'price');
    const estoqueDisponivel = carrinho.estoqueDisponivel(produto);
    criarElemento('p', estoqueDisponivel ? `● ${estoqueDisponivel} em estoque` : '● Esgotado', conteudo, 'stock' + (estoqueDisponivel ? '' : ' out'));
    const botao = criarElemento('button', estoqueDisponivel ? '🛒 Adicionar ao carrinho' : 'Indisponível', conteudo, 'primary');
    botao.type = 'button';
    botao.disabled = estoqueDisponivel <= 0;
    botao.addEventListener('click', () => {
      try {
        carrinho.adicionar(produto);
        avisar('mensagem-carrinho', '✓ Produto adicionado!');
      } catch (erro) {
        avisar('mensagem-carrinho', erro.message);
      }
      mostrarProdutos();
      mostrarCarrinho();
    });
  }
}

function criarMiniaturaProduto(produto, pai, classe) {
  const miniatura = criarElemento('div', undefined, pai, classe);
  const iconeProduto = () => {
    const nome = produto.name.toLowerCase();
    miniatura.textContent = nome.includes('teclado') ? '⌨️' : nome.includes('mousepad') ? '🖥️' :
      nome.includes('mouse') ? '🖱️' : nome.includes('fone') || nome.includes('headset') ? '🎧' :
      nome.includes('webcam') ? '📷' : nome.includes('monitor') ? '🖥️' : '📦';
  };
  if (produto.image_url && /^https?:\/\//i.test(produto.image_url)) {
    const imagem = criarElemento('img', undefined, miniatura);
    imagem.src = produto.image_url;
    imagem.alt = '';
    imagem.loading = 'lazy';
    imagem.onerror = () => { imagem.remove(); iconeProduto(); };
  } else {
    iconeProduto();
  }
  return miniatura;
}

function mostrarCarrinho() {
  const lista = $('lista-carrinho');
  lista.replaceChildren();
  let subtotal = 0;
  let itensDisponiveis = 0;
  let quantidadesValidas = true;

  if (!carrinho.itens.length) {
    criarElemento('p', 'Seu carrinho está vazio. Adicione um produto para começar!', lista, 'notice');
  }

  for (const item of carrinho.itens) {
    const produto = produtos.find((atual) => atual.id === item.product_id);
    const bloco = criarElemento('div', undefined, lista, 'cart-item');
    if (!produto) {
      criarElemento('strong', `Produto #${item.product_id} · dados aguardando conexão`, bloco);
      criarElemento('span', `Quantidade salva: ${item.quantity}`, bloco, 'notice');
      continue;
    }
    itensDisponiveis += 1;
    if (item.quantity > produto.stock) quantidadesValidas = false;
    subtotal += paraCentavos(produto.price) * item.quantity;
    const resumo = criarElemento('div', undefined, bloco, 'cart-item-summary');
    criarMiniaturaProduto(produto, resumo, 'cart-item-image');
    const detalhes = criarElemento('div', undefined, resumo, 'cart-item-details');
    criarElemento('strong', produto.name, detalhes, 'cart-item-name');
    criarElemento('span', dinheiro(paraCentavos(produto.price)), detalhes, 'cart-item-price');
    const controles = criarElemento('div', undefined, bloco, 'cart-controls');
    criarElemento('span', 'Qtd:', controles);
    const entrada = criarElemento('input', undefined, controles);
    entrada.type = 'number';
    entrada.min = '0';
    entrada.max = String(produto.stock);
    entrada.step = '1';
    entrada.value = String(item.quantity);
    entrada.setAttribute('aria-label', 'Quantidade de ' + produto.name);
    entrada.addEventListener('change', () => {
      try {
        carrinho.alterar(produto.id, Number(entrada.value));
        avisar('mensagem-carrinho', 'Quantidade atualizada.');
      } catch (erro) {
        avisar('mensagem-carrinho', erro.message);
      }
      mostrarProdutos();
      mostrarCarrinho();
    });
    const remover = criarElemento('button', 'Remover', controles, 'remove');
    remover.type = 'button';
    remover.addEventListener('click', () => {
      carrinho.remover(produto.id);
      mostrarProdutos();
      mostrarCarrinho();
    });
  }

  const desconto = subtotal >= 30000 ? Math.floor((subtotal * 10 + 50) / 100) : 0;
  $('subtotal').textContent = apiDisponivel ? dinheiro(subtotal) : '—';
  $('desconto').textContent = apiDisponivel ? dinheiro(desconto) : '—';
  $('total').textContent = apiDisponivel ? dinheiro(subtotal - desconto) : '—';
  $('contador').textContent = carrinho.itens.reduce((soma, item) => soma + item.quantity, 0);
  $('finalizar-compra').disabled = !apiDisponivel || !carrinho.itens.length || itensDisponiveis !== carrinho.itens.length || !quantidadesValidas;
  $('limpar').disabled = !carrinho.itens.length;
  if (!apiDisponivel && carrinho.itens.length) {
    avisar('mensagem-carrinho', 'Os itens continuam salvos neste navegador. Os valores e a disponibilidade serão atualizados quando a loja voltar.');
  }
}

function salvarSessao(dados) {
  localStorage.setItem(CHAVE_TOKEN, dados.token);
  localStorage.setItem(CHAVE_USUARIO, JSON.stringify(dados.user));
  usuarioAtual = dados.user;
  atualizarAreaUsuario();
}

function encerrarSessao() {
  localStorage.removeItem(CHAVE_TOKEN);
  localStorage.removeItem(CHAVE_USUARIO);
  usuarioAtual = null;
  continuarParaCheckout = false;
  atualizarAreaUsuario();
  avisar('mensagem-carrinho', 'Sessão encerrada. Seu carrinho foi preservado.');
}

async function recuperarSessao() {
  const token = localStorage.getItem(CHAVE_TOKEN);
  if (!token) {
    usuarioAtual = null;
    atualizarAreaUsuario();
    return;
  }
  try {
    const resposta = await requisitar('/auth/me');
    usuarioAtual = resposta.user;
    localStorage.setItem(CHAVE_USUARIO, JSON.stringify(resposta.user));
  } catch (erro) {
    usuarioAtual = null;
    if (erro.status === 401) {
      localStorage.removeItem(CHAVE_TOKEN);
      localStorage.removeItem(CHAVE_USUARIO);
      avisar('mensagem-carrinho', 'Sua sessão expirou. Entre novamente para continuar a compra.');
    } else {
      avisar('mensagem-produtos', 'A sessão não pôde ser validada agora. Verifique a conexão com a loja.');
    }
  }
  atualizarAreaUsuario();
}

function criarBotaoAreaUsuario(texto, acao, classe = 'account-button') {
  const botao = criarElemento('button', texto, $('area-usuario'), classe);
  botao.type = 'button';
  botao.addEventListener('click', acao);
  return botao;
}

function atualizarAreaUsuario() {
  const area = $('area-usuario');
  area.replaceChildren();
  if (usuarioAtual) {
    criarElemento('span', 'Olá, ' + usuarioAtual.name, area, 'account-name');
    criarBotaoAreaUsuario('Meus pedidos', abrirMeusPedidos);
    criarBotaoAreaUsuario('Sair', encerrarSessao, 'account-button secondary-account');
  } else {
    criarBotaoAreaUsuario('Entrar', () => abrirAutenticacao('login'));
    criarBotaoAreaUsuario('Criar conta', () => abrirAutenticacao('register'), 'account-button primary-account');
  }
}

function mostrarModal(id) {
  $(id).hidden = false;
  document.body.classList.add('modal-open');
}

function ocultarModal(id) {
  $(id).hidden = true;
  if (document.querySelectorAll('.overlay:not([hidden])').length === 0) document.body.classList.remove('modal-open');
}

function abrirAutenticacao(modo = 'login', retomarCheckout = false) {
  modoAutenticacao = modo;
  continuarParaCheckout = continuarParaCheckout || retomarCheckout;
  const cadastro = modo === 'register';
  $('titulo-autenticacao').textContent = cadastro ? 'Criar sua conta' : 'Acesse sua conta';
  $('campo-nome').hidden = !cadastro;
  $('campo-confirmar-senha').hidden = !cadastro;
  $('nome').required = cadastro;
  $('confirmar-senha').required = cadastro;
  $('senha').autocomplete = cadastro ? 'new-password' : 'current-password';
  $('alternar-autenticacao').textContent = cadastro ? 'Já tenho uma conta. Entrar' : 'Ainda não tenho conta. Criar cadastro';
  $('enviar-autenticacao').textContent = cadastro ? 'Criar conta' : 'Entrar';
  $('form-autenticacao').reset();
  avisar('erro-autenticacao', '');
  mostrarModal('modal-autenticacao');
  $('email').focus();
}

function fecharAutenticacao() {
  ocultarModal('modal-autenticacao');
  if (!usuarioAtual) continuarParaCheckout = false;
}

async function enviarAutenticacao(evento) {
  evento.preventDefault();
  const nome = $('nome').value.trim();
  const email = $('email').value.trim();
  const senha = $('senha').value;
  const confirmacao = $('confirmar-senha').value;
  const cadastro = modoAutenticacao === 'register';

  if (cadastro && !nome) return avisar('erro-autenticacao', 'Informe seu nome completo.');
  if (!/^\S+@\S+\.\S+$/.test(email)) return avisar('erro-autenticacao', 'Informe um e-mail válido.');
  if (!senha || (cadastro && senha.length < 8)) return avisar('erro-autenticacao', 'A senha deve possuir pelo menos 8 caracteres.');
  if (cadastro && senha !== confirmacao) return avisar('erro-autenticacao', 'As senhas informadas não coincidem.');

  const botao = $('enviar-autenticacao');
  botao.disabled = true;
  avisar('erro-autenticacao', '');
  try {
    const dados = cadastro
      ? await requisitar('/auth/register', { method: 'POST', body: { name: nome, email, password: senha } })
      : await requisitar('/auth/login', { method: 'POST', body: { email, password: senha } });
    if (!dados.token || !dados.user) throw new Error('A resposta da autenticação está incompleta.');
    salvarSessao(dados);
    ocultarModal('modal-autenticacao');
    avisar('mensagem-carrinho', cadastro ? 'Conta criada e login realizado com sucesso.' : 'Login realizado com sucesso.');
    if (continuarParaCheckout) {
      continuarParaCheckout = false;
      abrirCheckout();
    }
  } catch (erro) {
    const detalhes = (erro.errors || []).map((item) => item.message).filter(Boolean).join(' ');
    avisar('erro-autenticacao', detalhes || erro.message);
  } finally {
    botao.disabled = false;
  }
}

function abrirCheckout() {
  if (!apiDisponivel) {
    avisar('mensagem-carrinho', 'A loja está indisponível. Não é possível confirmar compras sem conexão com o servidor.');
    return;
  }
  if (!carrinho.itens.length) {
    avisar('mensagem-carrinho', 'Adicione pelo menos um produto antes de finalizar a compra.');
    return;
  }
  if (!usuarioAtual || !localStorage.getItem(CHAVE_TOKEN)) {
    abrirAutenticacao('login', true);
    avisar('erro-autenticacao', 'Entre ou crie uma conta para continuar. Seu carrinho será preservado.');
    return;
  }
  $('resumo-checkout').hidden = false;
  $('confirmacao-pedido').hidden = true;
  avisar('erro-checkout', '');
  montarResumoCheckout();
  mostrarModal('modal-checkout');
}

function montarResumoCheckout() {
  const resumo = $('itens-checkout');
  resumo.replaceChildren();
  let subtotal = 0;
  for (const item of carrinho.itens) {
    const produto = produtos.find((atual) => atual.id === item.product_id);
    if (!produto) continue;
    const linha = paraCentavos(produto.price) * item.quantity;
    subtotal += linha;
    const linhaCheckout = criarElemento('div', undefined, resumo, 'checkout-line checkout-item');
    criarMiniaturaProduto(produto, linhaCheckout, 'checkout-item-image');
    const detalhes = criarElemento('div', undefined, linhaCheckout, 'checkout-item-details');
    criarElemento('strong', produto.name, detalhes, 'checkout-item-name');
    criarElemento('span', `${item.quantity} × ${dinheiro(paraCentavos(produto.price))} = ${dinheiro(linha)}`, detalhes, 'checkout-item-values');
  }
  const desconto = subtotal >= 30000 ? Math.floor((subtotal * 10 + 50) / 100) : 0;
  $('checkout-subtotal').textContent = dinheiro(subtotal);
  $('checkout-desconto').textContent = dinheiro(desconto);
  $('checkout-total').textContent = dinheiro(subtotal - desconto);
}

async function confirmarPedido() {
  if (pedidoEmEnvio) return;
  if (!carrinho.itens.length) {
    avisar('erro-checkout', 'O carrinho está vazio.');
    return;
  }
  const botao = $('confirmar-pedido');
  pedidoEmEnvio = true;
  botao.disabled = true;
  botao.textContent = 'Processando...';
  avisar('erro-checkout', '');
  try {
    const pedido = await requisitar('/orders', {
      method: 'POST',
      body: { items: carrinho.paraPedido() },
    });
    carrinho.limpar();
    mostrarCarrinho();
    $('resumo-checkout').hidden = true;
    $('confirmacao-pedido').hidden = false;
    $('numero-pedido').textContent = '#' + pedido.id;
    $('valores-pedido-confirmado').textContent = `Subtotal: ${dinheiroDoBanco(pedido.subtotal)} · Desconto: ${dinheiroDoBanco(pedido.discount)} · Total confirmado: ${dinheiroDoBanco(pedido.total)}`;
    avisar('mensagem-carrinho', 'Compra concluída com sucesso!');
    await carregar();
  } catch (erro) {
    if (erro.status === 401) {
      encerrarSessao();
      ocultarModal('modal-checkout');
      abrirAutenticacao('login', true);
      avisar('erro-autenticacao', 'Sua sessão expirou. Entre novamente para confirmar a compra. Seu carrinho foi preservado.');
    } else {
      const detalhes = (erro.errors || []).map((item) => item.message).filter(Boolean).join(' ');
      avisar('erro-checkout', detalhes || erro.message);
      if (erro.status === 422) {
        await carregar({ ajustarCarrinho: false });
        avisar('mensagem-carrinho', 'O estoque mudou durante a compra. Seu carrinho foi preservado; ajuste as quantidades para tentar novamente.');
      }
    }
  } finally {
    pedidoEmEnvio = false;
    botao.disabled = false;
    botao.textContent = 'Confirmar pedido';
  }
}

function formatarData(valor) {
  const data = new Date(valor);
  if (Number.isNaN(data.getTime())) return 'Data não disponível';
  return data.toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });
}

function apresentarPedido(pedido, pai, detalhado = false) {
  const bloco = criarElemento('article', undefined, pai, 'order-card');
  const cabecalho = criarElemento('div', undefined, bloco, 'order-heading');
  criarElemento('strong', 'Pedido #' + pedido.id, cabecalho);
  criarElemento('span', pedido.status || 'Situação não informada', cabecalho, 'order-status');
  criarElemento('p', 'Data: ' + formatarData(pedido.created_at), bloco, 'muted');
  criarElemento('p', 'Subtotal: ' + dinheiroDoBanco(pedido.subtotal), bloco);
  criarElemento('p', 'Desconto: ' + dinheiroDoBanco(pedido.discount), bloco);
  criarElemento('p', 'Total: ' + dinheiroDoBanco(pedido.total), bloco, 'order-total');

  if (detalhado) {
    const itens = criarElemento('div', undefined, bloco, 'order-items');
    for (const item of pedido.items || []) {
      criarElemento('p', `${item.product_name} · ${item.quantity} × ${dinheiroDoBanco(item.unit_price)} = ${dinheiroDoBanco(item.line_total)}`, itens);
    }
  } else {
    const detalhes = criarElemento('div', undefined, bloco, 'order-details');
    const botao = criarElemento('button', 'Ver detalhes', bloco, 'account-button');
    botao.type = 'button';
    botao.addEventListener('click', async () => {
      botao.disabled = true;
      botao.textContent = 'Carregando...';
      try {
        const pedidoCompleto = await requisitar('/orders/' + encodeURIComponent(pedido.id));
        detalhes.replaceChildren();
        for (const item of pedidoCompleto.items || []) {
          criarElemento('p', `${item.product_name} · ${item.quantity} × ${dinheiroDoBanco(item.unit_price)} = ${dinheiroDoBanco(item.line_total)}`, detalhes, 'order-line');
        }
        detalhes.hidden = false;
        botao.hidden = true;
      } catch (erro) {
        criarElemento('p', erro.message, detalhes, 'form-error');
        detalhes.hidden = false;
        botao.disabled = false;
        botao.textContent = 'Tentar novamente';
      }
    });
  }
}

async function abrirMeusPedidos() {
  if (!usuarioAtual) {
    abrirAutenticacao('login');
    return;
  }
  mostrarModal('modal-pedidos');
  const lista = $('lista-pedidos');
  lista.replaceChildren();
  criarElemento('p', 'Carregando seus pedidos...', lista, 'muted');
  try {
    const pedidos = extrairLista(await requisitar('/orders'), 'orders');
    lista.replaceChildren();
    if (!pedidos.length) {
      criarElemento('p', 'Você ainda não realizou compras.', lista, 'empty');
      return;
    }
    for (const pedido of pedidos) apresentarPedido(pedido, lista);
  } catch (erro) {
    lista.replaceChildren();
    criarElemento('p', erro.message, lista, 'form-error');
    if (erro.status === 401) {
      encerrarSessao();
      ocultarModal('modal-pedidos');
      abrirAutenticacao('login');
    }
  }
}

function configurarEventos() {
  $('busca').addEventListener('input', mostrarProdutos);
  $('categoria').addEventListener('change', mostrarProdutos);
  $('limpar').addEventListener('click', () => {
    carrinho.limpar();
    avisar('mensagem-carrinho', 'Carrinho limpo.');
    mostrarProdutos();
    mostrarCarrinho();
  });
  $('finalizar-compra').addEventListener('click', abrirCheckout);
  $('form-autenticacao').addEventListener('submit', enviarAutenticacao);
  $('alternar-autenticacao').addEventListener('click', () => abrirAutenticacao(modoAutenticacao === 'login' ? 'register' : 'login', continuarParaCheckout));
  $('fechar-autenticacao').addEventListener('click', fecharAutenticacao);
  $('confirmar-pedido').addEventListener('click', confirmarPedido);
  $('fechar-checkout').addEventListener('click', () => ocultarModal('modal-checkout'));
  $('fechar-pedidos').addEventListener('click', () => ocultarModal('modal-pedidos'));
  $('ver-pedidos-confirmacao').addEventListener('click', () => {
    ocultarModal('modal-checkout');
    abrirMeusPedidos();
  });
  for (const id of ['modal-autenticacao', 'modal-checkout', 'modal-pedidos']) {
    $(id).addEventListener('click', (evento) => {
      if (evento.target === $(id)) {
        ocultarModal(id);
        if (id === 'modal-autenticacao' && !usuarioAtual) continuarParaCheckout = false;
      }
    });
  }
}

async function iniciarLoja() {
  configurarEventos();
  atualizarAreaUsuario();
  await Promise.all([carregar(), recuperarSessao()]);
}

iniciarLoja();