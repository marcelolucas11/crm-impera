// Código do aplicativo autenticador (TOTP, RFC 6238): 6 dígitos que mudam a cada 30 s, calculados a partir de um segredo que
// o servidor e o celular conhecem. Funciona com Google Authenticator, Microsoft Authenticator, Authy, 1Password, Senhas do
// iPhone... Não passa por e-mail, SMS nem internet.
import crypto from 'node:crypto';
import { iguaisSeguro } from '../../util.js';

const ALFABETO = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const PASSO_S = 30;

export function paraBase32(bytes) {
  let bits = '';
  for (const b of bytes) bits += b.toString(2).padStart(8, '0');
  return bits.match(/.{1,5}/g).map((g) => ALFABETO[parseInt(g.padEnd(5, '0'), 2)]).join('');
}

export function deBase32(texto) {
  const bits = [...String(texto).toUpperCase().replace(/[^A-Z2-7]/g, '')].map((c) => ALFABETO.indexOf(c).toString(2).padStart(5, '0')).join('');
  return Buffer.from((bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)));
}

export const gerarSegredo = () => paraBase32(crypto.randomBytes(20));
export const passoDe = (ms = Date.now()) => Math.floor(ms / 1000 / PASSO_S);

export function codigoDoPasso(segredo, passo) {
  const contador = Buffer.alloc(8);
  contador.writeBigUInt64BE(BigInt(passo));
  const h = crypto.createHmac('sha1', deBase32(segredo)).update(contador).digest();
  const i = h[h.length - 1] & 15;
  return String((h.readUInt32BE(i) & 0x7fffffff) % 1e6).padStart(6, '0');
}

/**
 * Confere o código aceitando 30 s de diferença entre os relógios (o código anterior e o seguinte).
 * Devolve o passo usado, para quem chama gravar e recusar o mesmo código de novo; null = código errado ou já usado.
 */
export function conferirTotp(segredo, codigo, { ultimoPasso = 0, ms = Date.now() } = {}) {
  if (!/^\d{6}$/.test(String(codigo))) return null;
  const agora = passoDe(ms);
  let achado = null;
  for (const p of [agora - 1, agora, agora + 1]) {
    if (iguaisSeguro(codigoDoPasso(segredo, p), String(codigo)) && p > ultimoPasso) achado = p;
  }
  return achado;
}

/** Endereço que vira QR code e o aplicativo entende */
export function enderecoOtpauth(segredo, conta, emissor = 'CRM Impera') {
  const p = new URLSearchParams({ secret: segredo, issuer: emissor, algorithm: 'SHA1', digits: '6', period: String(PASSO_S) });
  return `otpauth://totp/${encodeURIComponent(emissor)}:${encodeURIComponent(conta)}?${p.toString().replace(/\+/g, '%20')}`;
}
