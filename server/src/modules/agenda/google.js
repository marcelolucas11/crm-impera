// Conversa com a API do Google Agenda usando uma conta de serviço (um "usuário robô" gratuito do Google Cloud). A agenda é
// compartilhada com o e-mail dela, só para leitura: o CRM nunca cria, muda nem apaga eventos.
import crypto from 'node:crypto';
import { config } from '../../config.js';

const ESCOPO = 'https://www.googleapis.com/auth/calendar.events.readonly';
const MAX_PAGINAS = 10;
// Só o que o CRM usa: título, horários, convidados e o link do Meet
const CAMPOS = 'nextPageToken,items(id,status,created,updated,summary,description,location,hangoutLink,start,end,organizer,creator,'
  + 'attendees(email,self,organizer,resource),conferenceData/entryPoints(entryPointType,uri),extendedProperties)';

export class ErroAgenda extends Error {
  constructor(status, mensagem) {
    super(mensagem);
    this.status = status;
  }
}

/** Lê o arquivo de chave (JSON) baixado do Google Cloud. Devolve { email, chave } ou lança erro com o que fazer. */
export function lerArquivoDeChave(bruto) {
  let j = null;
  try { j = JSON.parse(String(bruto ?? '').trim()); } catch { /* tratado abaixo */ }
  if (j?.type !== 'service_account' || !j.client_email || !j.private_key) {
    throw new ErroAgenda(400, 'Essa não parece a chave da conta de serviço. Abra o arquivo .json baixado do Google Cloud e cole o conteúdo inteiro.');
  }
  try { crypto.createPrivateKey(j.private_key); } catch { throw new ErroAgenda(400, 'A chave dentro do arquivo está incompleta. Copie o conteúdo inteiro do .json e cole de novo.'); }
  return { email: String(j.client_email), chave: String(j.private_key) };
}

async function pedir(url, opcoes) {
  try {
    return await fetch(url, { ...opcoes, signal: AbortSignal.timeout(20000) });
  } catch {
    throw new ErroAgenda(502, 'Não consegui falar com o Google agora. Tente de novo em instantes.');
  }
}

const tokens = new Map(); // e-mail da conta → { token, vence }

async function tokenDeAcesso({ email, chave }) {
  const guardado = tokens.get(email);
  if (guardado && guardado.vence > Date.now() + 60000) return guardado.token;
  const agora = Math.floor(Date.now() / 1000);
  const parte = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const corpo = `${parte({ alg: 'RS256', typ: 'JWT' })}.${parte({ iss: email, scope: ESCOPO, aud: config.agenda.tokenUrl, iat: agora, exp: agora + 3600 })}`;
  const assinatura = crypto.sign('RSA-SHA256', Buffer.from(corpo), chave).toString('base64url');
  const r = await pedir(config.agenda.tokenUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: `${corpo}.${assinatura}` }).toString(),
  });
  const d = await r.json().catch(() => ({}));
  if (!r.ok || !d.access_token) {
    if (r.status === 400 || r.status === 401) throw new ErroAgenda(400, 'O Google recusou a chave: ela foi apagada ou o relógio do servidor está errado. Crie uma chave nova e cole de novo.');
    throw new ErroAgenda(502, `Google respondeu ${r.status} ao entrar`);
  }
  tokens.set(email, { token: d.access_token, vence: Date.now() + (Number(d.expires_in) || 3600) * 1000 });
  return d.access_token;
}

export const esquecerTokens = () => tokens.clear();

function erroDaAgenda(status, corpo, email) {
  const motivo = corpo?.error?.errors?.[0]?.reason || corpo?.error?.status || '';
  if (status === 404) return new ErroAgenda(400, `Não achei essa agenda. Confira o ID e se ela foi compartilhada com ${email}.`);
  if (status === 403 && /accessNotConfigured|SERVICE_DISABLED/i.test(`${motivo} ${corpo?.error?.message || ''}`)) {
    return new ErroAgenda(400, 'A Google Calendar API está desligada no projeto do Google Cloud. Ative e tente de novo em alguns minutos.');
  }
  if (status === 403 && /rateLimit|quota/i.test(motivo)) return new ErroAgenda(502, 'O Google pediu para esperar um pouco (muitas consultas).');
  if (status === 401 || status === 403) return new ErroAgenda(400, `Sem permissão para ler essa agenda. Compartilhe com ${email} em "Ver todos os detalhes dos eventos".`);
  return new ErroAgenda(502, `Google Agenda respondeu ${status}`);
}

/** Eventos da agenda entre duas datas (ISO), inclusive os cancelados */
export async function listarEventos(conta, agendaId, { desde, ate }) {
  const eventos = [];
  let pagina = null;
  for (let i = 0; i < MAX_PAGINAS; i++) {
    const url = new URL(`${config.agenda.apiUrl}/calendars/${encodeURIComponent(agendaId)}/events`);
    const parametros = { timeMin: desde, timeMax: ate, singleEvents: 'true', showDeleted: 'true', maxResults: '250', fields: CAMPOS, ...(pagina ? { pageToken: pagina } : {}) };
    for (const [k, v] of Object.entries(parametros)) url.searchParams.set(k, v);
    const r = await pedir(url, { headers: { Authorization: `Bearer ${await tokenDeAcesso(conta)}`, Accept: 'application/json' } });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401) tokens.delete(conta.email); // token vencido antes da hora: a próxima volta pede outro
    if (!r.ok) throw erroDaAgenda(r.status, d, conta.email);
    eventos.push(...(d.items || []));
    pagina = d.nextPageToken;
    if (!pagina) break;
  }
  return eventos;
}
