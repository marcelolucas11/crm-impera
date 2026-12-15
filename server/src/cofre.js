// Cofre: cifra o que o CRM precisa ler de volta (segredo do aplicativo autenticador, senha do e-mail) e faz o HMAC do que só
// precisa conferir (código de 6 dígitos, códigos reserva). As chaves saem do SESSION_SECRET, que fica no .env e não no
// banco: quem tiver só o banco (ou um backup) não lê nada disso.
//
// Um HMAC, e não um hash comum, porque um código de 6 dígitos tem só 1 milhão de possibilidades: com um hash comum, quem
// copiasse o banco testaria todas em menos de um segundo.
//
// Se o SESSION_SECRET mudar, o que foi cifrado não abre mais: decifrar() devolve null e quem chama trata (nunca libera).
import crypto from 'node:crypto';
import { config } from './config.js';

const chave = (uso) => Buffer.from(crypto.hkdfSync('sha256', config.sessionSecret, 'crm-impera', uso, 32));

/** Cifra um texto. "uso" separa as chaves e "dono" amarra o valor à linha dele (copiar para outra pessoa não abre). */
export function cifrar(texto, uso, dono = '') {
  const iv = crypto.randomBytes(12);
  const c = crypto.createCipheriv('aes-256-gcm', chave(`cifra:${uso}`), iv);
  c.setAAD(Buffer.from(String(dono)));
  const dados = Buffer.concat([c.update(String(texto), 'utf8'), c.final()]);
  return ['v1', iv, c.getAuthTag(), dados].map((p) => (typeof p === 'string' ? p : p.toString('base64url'))).join('.');
}

/** Abre o que cifrar() fez. null = não abriu (SESSION_SECRET mudou, valor mexido ou de outra pessoa). */
export function decifrar(valor, uso, dono = '') {
  const [versao, iv, selo, dados] = String(valor || '').split('.');
  if (versao !== 'v1' || !iv || !selo) return null;
  try {
    const d = crypto.createDecipheriv('aes-256-gcm', chave(`cifra:${uso}`), Buffer.from(iv, 'base64url'), { authTagLength: 16 });
    d.setAAD(Buffer.from(String(dono)));
    d.setAuthTag(Buffer.from(selo, 'base64url'));
    return Buffer.concat([d.update(Buffer.from(dados || '', 'base64url')), d.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export const hmac = (texto, uso) => crypto.createHmac('sha256', chave(`hmac:${uso}`)).update(String(texto)).digest('hex');
