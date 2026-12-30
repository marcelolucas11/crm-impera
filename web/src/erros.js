// Erros que a tela mostra, com nome em português no lugar de "Erro 502" ou "Failed to fetch".
// E o que o servidor não tem como registrar sozinho vai para os logs (Equipe e integrações → Logs):
//  - sem conexão (o pedido nem chegou ao servidor);
//  - página de erro do proxy da VPS (502/503/504 sem explicação do CRM = o CRM estava fora do ar);
//  - travamentos da própria tela.
// Fica numa fila neste navegador (sobrevive a recarregar a página) e é enviado quando o CRM volta a responder.
import { rota } from './base.js';
import { traduzirAgora as tr } from './i18n/index.jsx';

const STATUS_COM_TEXTO = new Set([401, 403, 404, 408, 413, 429, 500, 502, 503, 504]);

/** Texto para a tela quando o servidor não explicou o erro (só o status HTTP; 0 = sem conexão) */
export function textoDoStatus(status) {
  if (!status) return tr('erros.rede');
  if (STATUS_COM_TEXTO.has(status)) return tr(`erros.${status}`);
  if (status >= 520 && status <= 530) return tr('erros.52x', { status }); // a Cloudflare não alcançou a VPS
  return tr('erros.outro', { status });
}

const semConsulta = (caminho) => (caminho ? String(caminho).split('?')[0].slice(0, 200) : null);

/**
 * Erro de uma resposta do servidor. Se o CRM explicou (JSON com "erro"), usa a explicação — o servidor já dá nome
 * aos erros técnicos e guarda nos logs. Sem explicação, a resposta veio do proxy: dá nome pelo status e anota.
 */
export function erroDaResposta(status, dados, { rota: caminho = null, metodo = 'GET' } = {}) {
  if (dados?.erro) {
    const e = new Error(dados.erro);
    e.status = status;
    e.codigo = dados.codigo || null;
    return e;
  }
  if (status >= 500 || status === 408 || status === 413) anotarErro({ status, rota: semConsulta(caminho), metodo });
  const e = new Error(textoDoStatus(status));
  e.status = status;
  return e;
}

/** Erro de rede: o pedido não chegou ao servidor (internet caiu, VPS desligada) */
export function erroDeRede(err, { rota: caminho = null, metodo = 'GET' } = {}) {
  if (err?.name === 'AbortError') return err; // cancelado de propósito
  anotarErro({ status: 0, mensagem: err?.message || 'Failed to fetch', rota: semConsulta(caminho), metodo });
  const e = new Error(tr('erros.rede'));
  e.status = 0;
  e.rede = true;
  return e;
}

// ---------------------------------------------------------------- fila para os logs

const CHAVE = 'crm-erros-pendentes';
const MAX_FILA = 20;
let fila = [];
try { fila = JSON.parse(localStorage.getItem(CHAVE) || '[]') || []; } catch { fila = []; }
if (!Array.isArray(fila)) fila = [];
let relogio = null;
let enviando = false;

function salvarFila() {
  try { localStorage.setItem(CHAVE, JSON.stringify(fila)); } catch { /* navegador sem armazenamento */ }
}

function agendarEnvio(ms) {
  clearTimeout(relogio);
  relogio = setTimeout(enviarPendentes, ms);
}

/** Anota um erro visto nesta tela (o mesmo erro seguido soma em "vezes") */
export function anotarErro({ status = null, mensagem = null, rota: caminho = null, metodo = null, detalhe = null }) {
  const item = {
    status, mensagem: mensagem ? String(mensagem).slice(0, 1000) : null, rota: caminho, metodo,
    detalhe: detalhe ? String(detalhe).slice(0, 4000) : null,
    pagina: window.location.hash.replace('#', '').split('/')[0] || null,
    quando: new Date().toISOString(),
  };
  const igual = fila.find((x) => x.status === item.status && x.mensagem === item.mensagem && x.rota === item.rota);
  if (igual) {
    igual.vezes = (igual.vezes || 1) + 1;
    igual.quando = item.quando;
  } else {
    fila.push({ ...item, vezes: 1 });
    if (fila.length > MAX_FILA) fila.shift();
  }
  salvarFila();
  agendarEnvio(5000);
}

/** Manda a fila para o servidor. Fora do ar: tenta de novo em 30 s (e logo que algum pedido der certo). */
export async function enviarPendentes() {
  if (enviando || !fila.length) return;
  enviando = true;
  const lote = fila.slice(0, MAX_FILA);
  try {
    const resp = await fetch(rota('/api/logs/navegador'), {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ erros: lote }),
    });
    if (resp.ok || [400, 403, 404].includes(resp.status)) {
      // Guardado (ou servidor que não conhece a rota): sai da fila
      fila = fila.slice(lote.length);
      salvarFila();
    } else if (resp.status !== 401) {
      agendarEnvio(30000); // sem login (401) espera o próximo pedido que der certo
    }
  } catch {
    agendarEnvio(30000);
  } finally {
    enviando = false;
  }
}

/** Um pedido deu certo: se havia erros esperando, o CRM voltou — manda agora */
export function avisarRespostaOk() {
  if (fila.length && !enviando) agendarEnvio(800);
}

// ---------------------------------------------------------------- travamentos da tela

const IGNORAR = [/ResizeObserver loop/i, /^Script error\.?$/i];

/** Erros de JavaScript da tela (bug de interface) também vão para os logs, com "[tela]" na frente */
export function instalarCapturaNavegador() {
  window.addEventListener('error', (ev) => {
    if (!ev?.message) return; // imagem ou arquivo que não carregou: não é erro da tela
    if (IGNORAR.some((re) => re.test(ev.message))) return;
    anotarErro({ mensagem: `[tela] ${ev.message}`, detalhe: ev.error?.stack || `${ev.filename || ''}:${ev.lineno || ''}:${ev.colno || ''}` });
  });
  window.addEventListener('unhandledrejection', (ev) => {
    const r = ev.reason;
    // Erros da API (com status) já viraram mensagem na tela e foram tratados acima ou pelo servidor
    if (!r || r.status !== undefined || r.rede || r.name === 'AbortError') return;
    const mensagem = r.message || String(r);
    if (IGNORAR.some((re) => re.test(mensagem))) return;
    anotarErro({ mensagem: `[tela] ${mensagem}`, detalhe: r.stack || null });
  });
  if (fila.length) agendarEnvio(3000);
}
