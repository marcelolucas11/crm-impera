// Módulo de login: entrar (com ou sem dois fatores), sair, quem sou eu, esqueci a senha, trocar a própria senha, dois fatores
//
// Regra: a tela não decide nada. A sessão só ganha "userId" quando o login termina por inteiro; antes disso ela guarda no
// servidor em que passo a pessoa está (aguardando2fa, recuperacao) e todas as outras rotas respondem 401 (exigirLogin).
// Mudar a tela pelo F12 só muda o desenho: o passo seguinte é recusado aqui.
import { Router } from 'express';
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { get, run, agora } from '../../db.js';
import { exigirLogin } from './middleware.js';
import { resolverPermissoes, cargoDe, ambientesDoUsuario } from './permissoes.js';
import { nomeDoAmbiente, dadosDoAmbiente, ambientePrincipal, auditar } from '../../ambiente.js';
import { encerrarSessoesDoUsuario } from '../../sessoes.js';
import { criarRota, normalizarEmail, ErroHttp } from '../../util.js';
import { emailConfigurado } from '../email/envio.js';
import { conferirSenhaNova, conferirSenhaAtual, limiteConfirmar } from './senha.js';
import { avisarConta } from './avisos.js';
import * as recuperacao from './recuperacao.js';
import * as doisFatores from './doisFatores.js';

// Por endereço: 10 erros em 15 minutos. Logins certos não contam (uma equipe inteira atrás do mesmo IP do escritório
// pode entrar à vontade; antes o 11º login do escritório em 15 minutos era bloqueado)
const limiteLogin = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { erro: 'Muitas tentativas. Aguarde 15 minutos.' },
});
// Também por conta: tentativas espalhadas por vários endereços contra o mesmo e-mail param depois de 30 erros.
// Logins certos não contam.
const limitePorConta = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `conta:${String(req.body?.email || '').trim().toLowerCase().slice(0, 200)}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { erro: 'Muitas tentativas para esta conta. Aguarde 15 minutos.' },
});

// Esqueci minha senha: por endereço, conta todos os pedidos (aqui um pedido "certo" também precisa de limite)
const limiteRecuperacao = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { erro: 'Muitas tentativas. Aguarde 15 minutos.' },
});

// Conferência com um hash qualquer quando o e-mail não existe: a resposta demora o mesmo tanto,
// então não dá para descobrir pelo tempo quais e-mails têm conta no CRM
const HASH_FALSO = bcrypt.hashSync('senha-que-nao-existe-' + Math.random(), 12);

const rota = criarRota('auth');
const PASSO_MS = 10 * 60 * 1000; // tempo para digitar o código do segundo fator

// Sessão nova, com outro número, a cada mudança de passo (o número antigo deixa de valer). "provisoria": sessão curta de
// quem ainda não entrou.
async function novaSessao(req, dados, provisoria = 0) {
  await new Promise((resolve, reject) => req.session.regenerate((e) => (e ? reject(e) : resolve())));
  Object.assign(req.session, dados);
  if (provisoria) req.session.cookie.maxAge = provisoria;
}

async function entrar(req, res, user) {
  await novaSessao(req, { userId: user.id });
  run('UPDATE users SET last_login_at = ? WHERE id = ?', [agora(), user.id]);
  res.json({ user: publico(user) });
}

const aguardando2fa = (req) => {
  const p = req.session?.aguardando2fa;
  return p && Date.now() - p.em < PASSO_MS ? p : null;
};

// permissoes: telas e funções liberadas para a pessoa (a tela esconde o que não está liberado)
// cargo: adm | gerente | funcionario. Em /me as permissões são as do AMBIENTE ATIVO e vem a lista de ambientes que a
// pessoa pode abrir (o seletor do topo só aparece quando há mais de um)
const publico = (u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, cargo: cargoDe(u), foto: u.photo_at || null, permissoes: u.permissoesEfetivas || resolverPermissoes(u) });

function ambienteParaTela(req) {
  const a = req.ambiente || {};
  if (!a.id) return null;
  const dados = dadosDoAmbiente(a.id);
  return {
    ativo: { id: a.id, nome: nomeDoAmbiente(a.id), dono_id: dados?.user_id ?? null, arquivado: Boolean(a.arquivado), principal: a.id === ambientePrincipal() },
    meu: a.meu,
    proprio: a.proprio,
    lista: ambientesDoUsuario(req.user).map((x) => ({ id: x.id, nome: x.nome, meu: x.meu, principal: x.principal, arquivado: x.arquivado })),
  };
}

export default {
  name: 'auth',
  register(app) {
    const r = Router();
    // Nada daqui fica guardado no navegador (QR code, códigos reserva, dados da conta)
    r.use((req, res, next) => { res.setHeader('Cache-Control', 'no-store'); next(); });

    r.post('/login', limiteLogin, limitePorConta, async (req, res) => {
      const email = String(req.body?.email || '').trim().toLowerCase().slice(0, 200);
      const senha = String(req.body?.senha || '').slice(0, 200);
      if (!email || !senha) return res.status(400).json({ erro: 'Informe e-mail e senha' });

      const user = get('SELECT * FROM users WHERE lower(email) = ?', [email]);
      const confere = await bcrypt.compare(senha, user?.password_hash || HASH_FALSO);
      const valido = Boolean(user && user.active && confere);
      if (!valido) return res.status(401).json({ erro: 'E-mail ou senha incorretos' });

      // Com dois fatores, a senha certa não dá acesso a nada: a sessão só anota quem está entrando
      if (doisFatores.temDoisFatores(user.id)) {
        await novaSessao(req, { aguardando2fa: { userId: user.id, em: Date.now() } }, PASSO_MS);
        return res.json({ dois_fatores: true });
      }
      await entrar(req, res, user);
    });

    r.post('/login/2fa', limiteLogin, rota(async (req, res) => {
      const p = aguardando2fa(req);
      const user = p && get('SELECT * FROM users WHERE id = ? AND active = 1', [p.userId]);
      if (!user) return res.status(401).json({ erro: 'O tempo para digitar o código acabou. Entre de novo com e-mail e senha.', recomecar: true });
      doisFatores.conferirSegundoFator(user.id, req.body?.codigo);
      return entrar(req, res, user);
    }));

    // Em que passo este navegador parou (no celular, ir ao app de e-mail ou ao autenticador pode recarregar a tela)
    r.get('/andamento', (req, res) => {
      const rec = req.session?.recuperacao;
      const etapa = aguardando2fa(req) ? '2fa' : recuperacao.etapaDoPedido(rec?.id);
      res.json({ etapa, email: etapa && etapa !== '2fa' ? rec.email : null });
    });

    // ------------------------------------------------------------ esqueci minha senha

    r.post('/esqueci', limiteRecuperacao, rota(async (req, res) => {
      const email = normalizarEmail(String(req.body?.email || '').slice(0, 200));
      if (!email) throw new ErroHttp(400, 'Informe um e-mail válido');
      if (!emailConfigurado()) throw new ErroHttp(409, 'O CRM ainda não está enviando e-mails. Peça a um administrador para redefinir sua senha.');
      const { id, enviar } = recuperacao.pedirCodigo(email, { anterior: req.session?.recuperacao?.id });
      res.once('finish', enviar);
      await novaSessao(req, { recuperacao: { id, email } }, 30 * 60 * 1000);
      res.json({ ok: true, minutos: recuperacao.VALIDADE_MIN });
    }));

    r.post('/esqueci/codigo', limiteRecuperacao, rota((req, res) => {
      recuperacao.conferirCodigo(req.session?.recuperacao?.id, String(req.body?.codigo || '').replace(/\D/g, '').slice(0, 6));
      res.json({ ok: true });
    }));

    r.post('/esqueci/senha', limiteRecuperacao, rota(async (req, res) => {
      await recuperacao.trocarSenhaComPedido(req.session?.recuperacao?.id, String(req.body?.nova || ''));
      // Não entra direto: a pessoa faz o login com a senha nova (e com o segundo fator, se tiver)
      await novaSessao(req, {});
      res.json({ ok: true });
    }));

    r.post('/logout', (req, res) => {
      req.session.destroy(() => {
        res.clearCookie('crm.sid');
        res.json({ ok: true });
      });
    });

    r.get('/me', exigirLogin, (req, res) => res.json({ user: publico(req.user), ambiente: ambienteParaTela(req) }));

    r.post('/senha', exigirLogin, limiteConfirmar, rota(async (req, res) => {
      const nova = conferirSenhaNova(req.body?.nova, req.user.email);
      await conferirSenhaAtual(req.user.id, req.body?.atual);
      run('UPDATE users SET password_hash = ? WHERE id = ?', [await bcrypt.hash(nova, 12), req.user.id]);
      // Senha nova: quem estava logado com a senha antiga em outro aparelho sai (este aparelho continua)
      encerrarSessoesDoUsuario(req.user.id, req.sessionID);
      recuperacao.encerrarPedidosDoUsuario(req.user.id);
      avisarConta(req.user.id, 'senha_trocada');
      res.json({ ok: true });
    }));

    // ------------------------------------------------------------ dois fatores (cada pessoa cuida do seu)

    r.get('/2fa', exigirLogin, rota((req, res) => res.json(doisFatores.estadoDoisFatores(req.user.id))));

    // Pede a senha atual: quem achar a sessão aberta não consegue pôr o próprio celular na conta dos outros
    r.post('/2fa/iniciar', exigirLogin, limiteConfirmar, rota(async (req, res) => {
      await conferirSenhaAtual(req.user.id, req.body?.senha);
      res.json(await doisFatores.iniciar(req.user));
    }));

    r.post('/2fa/ativar', exigirLogin, limiteConfirmar, rota((req, res) => {
      const reserva = doisFatores.ativar(req.user.id, req.body?.codigo);
      // Aparelhos que entraram só com a senha saem (este continua)
      encerrarSessoesDoUsuario(req.user.id, req.sessionID);
      auditar({ userId: req.user.id, acao: '2fa_ligado' });
      avisarConta(req.user.id, '2fa_ligado');
      res.json({ reserva });
    }));

    r.post('/2fa/reserva', exigirLogin, limiteConfirmar, rota(async (req, res) => {
      await conferirSenhaAtual(req.user.id, req.body?.senha);
      doisFatores.conferirSegundoFator(req.user.id, req.body?.codigo);
      res.json({ reserva: doisFatores.gerarReserva(req.user.id) });
    }));

    r.post('/2fa/desligar', exigirLogin, limiteConfirmar, rota(async (req, res) => {
      await conferirSenhaAtual(req.user.id, req.body?.senha);
      doisFatores.conferirSegundoFator(req.user.id, req.body?.codigo);
      doisFatores.desligar(req.user.id);
      auditar({ userId: req.user.id, acao: '2fa_desligado' });
      avisarConta(req.user.id, '2fa_desligado');
      res.json({ ok: true });
    }));

    app.use('/api/auth', r);
  },
  start() {
    const limpar = () => { try { recuperacao.limparPedidosAntigos(); } catch { /* tenta na próxima hora */ } };
    limpar();
    setInterval(limpar, 60 * 60 * 1000).unref();
  },
};
