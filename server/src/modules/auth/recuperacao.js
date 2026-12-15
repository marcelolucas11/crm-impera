// Esqueci minha senha: código de 6 dígitos por e-mail.
//
// Onde está a segurança (nada disto depende da tela):
//  - o código sai só por e-mail. A resposta ao navegador é a mesma para e-mail com e sem conta, e o envio acontece depois
//    dela, então nem o texto nem o tempo da resposta contam quem tem conta;
//  - no banco fica o HMAC do código, amarrado ao pedido;
//  - o pedido fica preso à sessão do navegador que o fez (cookie httpOnly): o código sozinho não serve em outro lugar;
//  - 5 erros encerram o pedido. Com 8 pedidos por dia por e-mail, são no máximo 40 palpites por dia em 1 milhão;
//  - a senha nova só é aceita num pedido com o código já conferido, uma vez, em até 10 minutos.
// As contas das tentativas ficam no banco (e não na sessão nem na memória): pedidos em paralelo e reinícios não zeram nada.
import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import { get, run, tx } from '../../db.js';
import { hmac } from '../../cofre.js';
import { iguaisSeguro, ErroHttp } from '../../util.js';
import { encerrarSessoesDoUsuario } from '../../sessoes.js';
import { auditar } from '../../ambiente.js';
import { enviarEmail } from '../email/envio.js';
import { emailCodigo } from '../email/mensagens.js';
import { avisarConta } from './avisos.js';
import { conferirSenhaNova } from './senha.js';

export const VALIDADE_MIN = 10;
const VALIDADE_MS = VALIDADE_MIN * 60 * 1000;
const MAX_ERROS = 5;
const POR_HORA = 3;
const POR_DIA = 8;
const HORA = 60 * 60 * 1000;
const VENCIDO = 'Este código venceu ou já foi usado. Peça um código novo.';

const seloDoCodigo = (id, codigo) => hmac(`${id}:${codigo}`, 'recuperacao-codigo');

/**
 * Cria o pedido. Devolve o id, que fica só na sessão, e "enviar", que manda o código: quem chama roda depois que a resposta
 * saiu, para os milissegundos de montar o e-mail não denunciarem que a conta existe.
 */
export function pedirCodigo(email, { anterior = null } = {}) {
  const agora = Date.now();
  const emailHmac = hmac(email, 'recuperacao-email');
  const { hora, dia } = get(
    'SELECT count(*) AS dia, COALESCE(sum(criado_em > ?), 0) AS hora FROM recuperacao_senha WHERE email_hmac = ? AND criado_em > ?',
    [agora - HORA, emailHmac, agora - 24 * HORA]
  );
  // Vale igual para e-mail sem conta, para o bloqueio também não contar quem tem
  if (hora >= POR_HORA || dia >= POR_DIA) throw new ErroHttp(429, 'Já foram pedidos muitos códigos para este e-mail. Aguarde uma hora ou peça a um administrador para redefinir a senha.');

  const user = get('SELECT id, name, email FROM users WHERE lower(email) = ? AND active = 1', [email]);
  const id = crypto.randomBytes(32).toString('base64url');
  const codigo = String(crypto.randomInt(0, 1e6)).padStart(6, '0');
  tx(() => {
    if (anterior) run('UPDATE recuperacao_senha SET encerrado_em = ? WHERE id = ? AND encerrado_em IS NULL', [agora, anterior]);
    run('INSERT INTO recuperacao_senha (id, user_id, email_hmac, codigo_hmac, criado_em, expira_em) VALUES (?, ?, ?, ?, ?, ?)',
      [id, user?.id ?? null, emailHmac, seloDoCodigo(id, codigo), agora, agora + VALIDADE_MS]);
  });
  const enviar = () => {
    if (!user) return;
    enviarEmail({ para: user.email, ...emailCodigo(user.name, codigo, VALIDADE_MIN) })
      .catch((err) => console.error(`[e-mail] código de senha para o usuário #${user.id} não saiu: ${err.message}`));
  };
  return { id, enviar };
}

const pedidoVivo = (id) => (id ? get('SELECT * FROM recuperacao_senha WHERE id = ? AND encerrado_em IS NULL AND expira_em > ?', [id, Date.now()]) : null);

/** Em que passo este pedido está: 'codigo' | 'senha' | null (a tela pergunta ao abrir; quem manda é o servidor) */
export function etapaDoPedido(id) {
  const p = pedidoVivo(id);
  if (!p) return null;
  return p.conferido_em ? 'senha' : 'codigo';
}

export function conferirCodigo(id, codigo) {
  const p = pedidoVivo(id);
  if (!p || p.conferido_em) throw new ErroHttp(400, VENCIDO);
  // Gasta a tentativa ANTES de conferir, numa operação só: mandar 1000 palpites ao mesmo tempo não rende mais que 5
  const gasto = run('UPDATE recuperacao_senha SET tentativas = tentativas + 1 WHERE id = ? AND tentativas < ? AND conferido_em IS NULL AND encerrado_em IS NULL', [id, MAX_ERROS]);
  if (!gasto.changes) throw new ErroHttp(400, VENCIDO);
  const certo = iguaisSeguro(seloDoCodigo(id, codigo), p.codigo_hmac) && p.user_id !== null;
  if (certo) {
    const agora = Date.now();
    run('UPDATE recuperacao_senha SET conferido_em = ?, expira_em = ? WHERE id = ?', [agora, agora + VALIDADE_MS, id]);
    return;
  }
  const restam = MAX_ERROS - (p.tentativas + 1);
  if (restam > 0) throw new ErroHttp(400, `Código incorreto. ${restam === 1 ? 'Resta 1 tentativa' : `Restam ${restam} tentativas`}.`);
  run('UPDATE recuperacao_senha SET encerrado_em = ? WHERE id = ?', [Date.now(), id]);
  throw new ErroHttp(400, 'Código incorreto. As tentativas acabaram: peça um código novo.');
}

export async function trocarSenhaComPedido(id, nova) {
  const p = pedidoVivo(id);
  if (!p?.conferido_em || !p.user_id) throw new ErroHttp(400, VENCIDO);
  const user = get('SELECT id, email FROM users WHERE id = ? AND active = 1', [p.user_id]);
  if (!user) throw new ErroHttp(400, VENCIDO);
  conferirSenhaNova(nova, user.email);
  const hash = await bcrypt.hash(nova, 12);
  tx(() => {
    // Uso único: dois pedidos ao mesmo tempo, só o primeiro troca
    const meu = run('UPDATE recuperacao_senha SET encerrado_em = ? WHERE id = ? AND encerrado_em IS NULL', [Date.now(), id]);
    if (!meu.changes) throw new ErroHttp(400, VENCIDO);
    run('UPDATE users SET password_hash = ? WHERE id = ?', [hash, user.id]);
    encerrarPedidosDoUsuario(user.id);
  });
  encerrarSessoesDoUsuario(user.id);
  auditar({ userId: user.id, ambienteId: null, acao: 'senha_recuperada' });
  avisarConta(user.id, 'senha_trocada');
}

/** Senha trocada por outro caminho, e-mail mudado ou conta desligada: códigos já enviados deixam de valer */
export function encerrarPedidosDoUsuario(userId) {
  run('UPDATE recuperacao_senha SET encerrado_em = ? WHERE user_id = ? AND encerrado_em IS NULL', [Date.now(), userId]);
}

export function limparPedidosAntigos() {
  run('DELETE FROM recuperacao_senha WHERE criado_em < ?', [Date.now() - 48 * HORA]);
}
