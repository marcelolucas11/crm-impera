// Envio de e-mails do próprio CRM (código para trocar a senha e avisos de segurança da conta), pela caixa de e-mail que a
// empresa já usa (SMTP: Gmail, Hostinger, Titan...).
//
// A configuração vem da tela (Administração → E-mail do CRM) ou, se não houver, do .env. A senha fica cifrada no banco e
// nunca volta para a tela.
//
// O código não pode ser lido no caminho: a conexão é sempre criptografada (TLS 1.2 ou mais novo) e o certificado do servidor
// de e-mail é conferido. Servidor que não oferece isso é recusado — não existe opção para mandar sem criptografia.
import nodemailer from 'nodemailer';
import dns from 'node:dns/promises';
import { lerEstado, salvarEstado, substituirEstado } from '../../estado.js';
import { cifrar, decifrar } from '../../cofre.js';
import { ipInterno } from '../../rede.js';
import { ErroHttp, normalizarEmail, texto } from '../../util.js';

const ESTADO = 'email';
const PORTAS = [465, 587, 2525];
const TEMPO_MS = 15000;

function configDoEnv() {
  const e = process.env;
  if (!e.EMAIL_HOST || !e.EMAIL_USUARIO || !e.EMAIL_SENHA) return null;
  return {
    origem: 'env', host: e.EMAIL_HOST.trim(), porta: Number(e.EMAIL_PORTA) || 465, usuario: e.EMAIL_USUARIO.trim(),
    senha: e.EMAIL_SENHA, remetente: normalizarEmail(e.EMAIL_REMETENTE) || normalizarEmail(e.EMAIL_USUARIO),
  };
}

function configAtual() {
  const s = lerEstado(ESTADO);
  if (s.host && s.senha) return { origem: 'tela', host: s.host, porta: s.porta, usuario: s.usuario, senha: decifrar(s.senha, 'email'), remetente: s.remetente };
  return configDoEnv();
}

export const emailConfigurado = () => Boolean(configAtual()?.senha);

/** O que a tela pode ver: tudo menos a senha */
export function configParaTela() {
  const c = configAtual();
  const s = lerEstado(ESTADO);
  return {
    configurado: Boolean(c?.senha),
    origem: c?.origem || null,
    host: c?.host || '', porta: c?.porta || 465, usuario: c?.usuario || '', remetente: c?.remetente || '',
    // Senha guardada que não abre mais (o SESSION_SECRET do .env mudou): precisa digitar de novo
    senha_perdida: Boolean(c && !c.senha),
    ultimo_envio_em: s.ultimo_envio_em || null,
    ultimo_erro: s.ultimo_erro || null,
  };
}

function criarTransporte(c) {
  return nodemailer.createTransport({
    host: c.host,
    port: c.porta,
    secure: c.porta === 465, // 465 já nasce criptografada; nas outras, o STARTTLS é obrigatório (requireTLS)
    requireTLS: true,
    tls: { minVersion: 'TLSv1.2', rejectUnauthorized: true },
    auth: { user: c.usuario, pass: c.senha },
    connectionTimeout: TEMPO_MS, greetingTimeout: TEMPO_MS, socketTimeout: TEMPO_MS,
    disableFileAccess: true, disableUrlAccess: true,
    logger: false,
  });
}

/** Erro do servidor de e-mail em português, com o que fazer. Nunca inclui a senha nem o conteúdo da mensagem. */
export function explicarErro(err, c) {
  const onde = `${c?.host}:${c?.porta}`;
  const t = `${err?.code || ''} ${err?.message || ''}`;
  if (err?.code === 'EAUTH' || /\b53[45]\b/.test(t)) return 'O servidor de e-mail recusou o usuário ou a senha. No Gmail, use uma "senha de app" (a senha normal não funciona).';
  if (/ENOTFOUND|EDNS|EAI_AGAIN/.test(t)) return `Não achei o servidor de e-mail "${c?.host}". Confira o endereço.`;
  if (/certificate|self.signed|altname|CERT_/i.test(t)) return `O certificado de segurança de ${onde} não é válido. Por segurança, o CRM não envia por ele.`;
  if (/ETLS|STARTTLS|wrong version number|SSL/i.test(t)) return `${onde} não aceitou conexão criptografada. Tente a porta 465 ou a 587.`;
  if (/ETIMEDOUT|ECONNECTION|ECONNREFUSED|ESOCKET|timeout|Greeting/i.test(t)) return `Não consegui conectar em ${onde}. Confira o servidor e a porta.`;
  if (err?.code === 'EENVELOPE' || err?.responseCode >= 500) return `O servidor de e-mail recusou a mensagem (${String(err.response || err.message).slice(0, 160)}).`;
  return `Falha no envio do e-mail (${String(err?.message || 'motivo desconhecido').slice(0, 160)}).`;
}

async function conferirEndereco(host) {
  if (!/^[a-z0-9]([a-z0-9.-]{1,250})[a-z0-9]$/i.test(host) || !host.includes('.')) throw new ErroHttp(400, 'Servidor de e-mail inválido. Exemplo: smtp.gmail.com');
  let ips;
  try { ips = await dns.lookup(host, { all: true }); } catch { throw new ErroHttp(400, `Não achei o servidor de e-mail "${host}". Confira o endereço.`); }
  if (!ips.length || ips.some((i) => ipInterno(i.address))) throw new ErroHttp(400, 'Este servidor de e-mail não é um endereço público da internet');
}

/**
 * Salva a configuração digitada na tela, depois de conferir que o login funciona.
 * A senha guardada só é reaproveitada se o servidor e o usuário continuarem os mesmos: senão, bastaria trocar o servidor
 * pelo de outra pessoa para receber a senha da empresa.
 */
export async function salvarConfig(corpo) {
  const atual = lerEstado(ESTADO);
  const host = String(corpo?.host || '').trim().toLowerCase();
  const porta = Number(corpo?.porta) || 465;
  const usuario = texto(corpo?.usuario, 200);
  const remetente = corpo?.remetente ? normalizarEmail(corpo.remetente) : normalizarEmail(usuario);
  if (!host || !usuario) throw new ErroHttp(400, 'Informe o servidor e o usuário do e-mail');
  if (!PORTAS.includes(porta)) throw new ErroHttp(400, `Use a porta ${PORTAS.join(', ').replace(/, (\d+)$/, ' ou $1')}`);
  if (!remetente) throw new ErroHttp(400, 'Informe o e-mail que aparece como remetente');
  let senha = String(corpo?.senha || '').slice(0, 500);
  if (!senha) {
    if (atual.host !== host || atual.porta !== porta || atual.usuario !== usuario) throw new ErroHttp(400, 'Digite a senha do e-mail (ela é pedida de novo quando o servidor ou o usuário mudam)');
    senha = decifrar(atual.senha, 'email');
    if (!senha) throw new ErroHttp(400, 'Digite a senha do e-mail');
  }
  // O Google mostra a senha de app em 4 blocos com espaços; os espaços não fazem parte dela
  if (/(^|\.)(gmail|google)\.com$/.test(host)) senha = senha.replace(/\s+/g, '');
  await conferirEndereco(host);
  const c = { host, porta, usuario, senha, remetente };
  const transporte = criarTransporte(c);
  try {
    await transporte.verify();
  } catch (err) {
    throw new ErroHttp(400, explicarErro(err, c));
  } finally {
    transporte.close();
  }
  substituirEstado(ESTADO, { host, porta, usuario, remetente, senha: cifrar(senha, 'email') });
  return configParaTela();
}

export function removerConfig() {
  substituirEstado(ESTADO, {});
  return configParaTela();
}

/** Envia um e-mail. Lança ErroHttp com a explicação em português se não sair. */
export async function enviarEmail({ para, assunto, textoPuro, html }) {
  const c = configAtual();
  if (!c?.senha) throw new ErroHttp(409, 'O e-mail do CRM ainda não foi configurado');
  const transporte = criarTransporte(c);
  try {
    await transporte.sendMail({
      from: { name: 'CRM Impera', address: c.remetente },
      to: para, subject: assunto, text: textoPuro, html,
      headers: { 'Auto-Submitted': 'auto-generated', 'X-Auto-Response-Suppress': 'All' },
    });
    salvarEstado(ESTADO, { ultimo_envio_em: new Date().toISOString(), ultimo_erro: null });
  } catch (err) {
    const motivo = explicarErro(err, c);
    salvarEstado(ESTADO, { ultimo_erro: motivo });
    throw new ErroHttp(502, motivo);
  } finally {
    transporte.close();
  }
}
