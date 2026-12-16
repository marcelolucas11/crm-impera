// Entrada em dois fatores (2FA): além da senha, o código do aplicativo autenticador do celular (ou um código reserva).
//
//  - o segredo fica cifrado no banco e só aparece na tela uma vez, enquanto a pessoa configura;
//  - cada código do aplicativo vale uma vez (ultimo_passo): quem viu por cima do ombro não reaproveita;
//  - 5 erros seguidos bloqueiam por 15 min; a cada novo bloqueio o tempo dobra (até 24 h). A conta é por pessoa e fica no
//    banco: abrir outro navegador, mandar em paralelo ou reiniciar o CRM não zera. Só chega aqui quem já acertou a senha,
//    então ninguém de fora consegue bloquear a conta de outra pessoa;
//  - se o segredo não abrir (o SESSION_SECRET do .env mudou), a entrada é recusada, nunca liberada.
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import { get, run, tx, agora } from '../../db.js';
import { cifrar, decifrar, hmac } from '../../cofre.js';
import { ErroHttp } from '../../util.js';
import { gerarSegredo, conferirTotp, enderecoOtpauth } from './totp.js';
import { avisarConta } from './avisos.js';

const ERROS_POR_BLOQUEIO = 5;
const BLOQUEIO_MS = 15 * 60 * 1000;
const BLOQUEIO_MAX_MS = 24 * 60 * 60 * 1000;
const QTD_RESERVA = 8;

const linha = (userId) => get('SELECT * FROM login_2fa WHERE user_id = ?', [userId]);
const seloReserva = (userId, codigo) => hmac(`${userId}:${codigo}`, '2fa-reserva');

export const temDoisFatores = (userId) => Boolean(linha(userId)?.ativo_em);

export function estadoDoisFatores(userId) {
  const l = linha(userId);
  return {
    ativo: Boolean(l?.ativo_em),
    desde: l?.ativo_em || null,
    reserva: get('SELECT count(*) AS n FROM login_2fa_reserva WHERE user_id = ? AND usado_em IS NULL', [userId]).n,
  };
}

/** Começa a configurar: gera o segredo e o QR code. Nada muda no login até confirmar o primeiro código. */
export async function iniciar(user) {
  if (temDoisFatores(user.id)) throw new ErroHttp(409, 'Os dois fatores já estão ligados. Para trocar de celular, desligue e ligue de novo.');
  const segredo = gerarSegredo();
  run(`INSERT INTO login_2fa (user_id, segredo) VALUES (?, ?)
       ON CONFLICT(user_id) DO UPDATE SET segredo = excluded.segredo, ultimo_passo = 0, erros = 0, bloqueado_ate = NULL`,
  [user.id, cifrar(segredo, '2fa', user.id)]);
  return { segredo, qr: await QRCode.toDataURL(enderecoOtpauth(segredo, user.email), { margin: 1, width: 240 }) };
}

/** Confirma o primeiro código e liga. Devolve os códigos reserva, que só aparecem agora. */
export function ativar(userId, codigo) {
  if (temDoisFatores(userId)) throw new ErroHttp(409, 'Os dois fatores já estão ligados');
  if (!linha(userId)) throw new ErroHttp(400, 'Comece de novo: leia o QR code antes de digitar o código');
  conferirSegundoFator(userId, codigo, { configurando: true });
  run('UPDATE login_2fa SET ativo_em = ? WHERE user_id = ?', [agora(), userId]);
  return gerarReserva(userId);
}

export function desligar(userId) {
  tx(() => {
    run('DELETE FROM login_2fa WHERE user_id = ?', [userId]);
    run('DELETE FROM login_2fa_reserva WHERE user_id = ?', [userId]);
  });
}

/** Códigos reserva novos (os anteriores deixam de valer). 10 letras e números sem os que se confundem (0/O, 1/I/L). */
export function gerarReserva(userId) {
  const letras = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  const codigos = Array.from({ length: QTD_RESERVA }, () => Array.from({ length: 10 }, () => letras[crypto.randomInt(letras.length)]).join(''));
  tx(() => {
    run('DELETE FROM login_2fa_reserva WHERE user_id = ?', [userId]);
    for (const c of codigos) run('INSERT INTO login_2fa_reserva (user_id, codigo_hmac) VALUES (?, ?)', [userId, seloReserva(userId, c)]);
  });
  return codigos.map((c) => `${c.slice(0, 5)}-${c.slice(5)}`);
}

const minutos = (ms) => {
  const m = Math.max(1, Math.ceil(ms / 60000));
  return m >= 120 ? `${Math.ceil(m / 60)} horas` : m === 1 ? '1 minuto' : `${m} minutos`;
};

/** Confere o código do aplicativo ou um código reserva. Lança ErroHttp se não valer. Tudo síncrono: não há corrida. */
export function conferirSegundoFator(userId, digitado, { configurando = false } = {}) {
  const l = linha(userId);
  if (!l) throw new ErroHttp(400, 'Os dois fatores não estão ligados nesta conta');
  const ms = Date.now();
  if (l.bloqueado_ate > ms) throw new ErroHttp(429, `Muitos códigos errados. Tente de novo em ${minutos(l.bloqueado_ate - ms)}.`);

  const codigo = String(digitado || '').toUpperCase().replace(/[\s-]/g, '').slice(0, 20);
  if (!codigo) throw new ErroHttp(400, 'Digite o código');
  const segredo = decifrar(l.segredo, '2fa', userId);
  if (!segredo) console.error(`[auth] não consegui abrir os dois fatores do usuário #${userId}: o SESSION_SECRET do .env mudou?`);

  const passo = segredo ? conferirTotp(segredo, codigo, { ultimoPasso: l.ultimo_passo }) : null;
  if (passo) {
    run('UPDATE login_2fa SET ultimo_passo = ?, erros = 0, bloqueado_ate = NULL WHERE user_id = ?', [passo, userId]);
    return;
  }
  if (!configurando && /^[A-Z2-9]{10}$/.test(codigo)) {
    const usado = run('UPDATE login_2fa_reserva SET usado_em = ? WHERE user_id = ? AND codigo_hmac = ? AND usado_em IS NULL', [agora(), userId, seloReserva(userId, codigo)]);
    if (usado.changes) {
      run('UPDATE login_2fa SET erros = 0, bloqueado_ate = NULL WHERE user_id = ?', [userId]);
      avisarConta(userId, 'reserva_usada');
      return;
    }
  }
  if (!segredo) throw new ErroHttp(409, 'Não consegui conferir os dois fatores desta conta. Peça a um administrador para removê-los em Administração → Equipe.');

  const erros = l.erros + 1;
  const bloquear = erros % ERROS_POR_BLOQUEIO === 0;
  const espera = bloquear ? Math.min(BLOQUEIO_MAX_MS, BLOQUEIO_MS * 2 ** (erros / ERROS_POR_BLOQUEIO - 1)) : 0;
  run('UPDATE login_2fa SET erros = ?, bloqueado_ate = ? WHERE user_id = ?', [erros, bloquear ? ms + espera : null, userId]);
  if (bloquear) {
    if (!configurando) avisarConta(userId, '2fa_bloqueado');
    throw new ErroHttp(429, `Muitos códigos errados. Tente de novo em ${minutos(espera)}.`);
  }
  throw new ErroHttp(400, 'Código incorreto. Confira se o relógio do celular está no horário automático e tente o código seguinte.');
}
