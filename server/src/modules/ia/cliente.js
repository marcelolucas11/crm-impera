// Chamada à API da Anthropic (Messages API) direto com fetch — sem biblioteca externa.
// O texto fixo (regras + empresa + playbook) vai marcado para cache, o que barateia as chamadas seguidas.
import { ambienteParaGravar } from '../../ambiente.js';
import { run } from '../../db.js';
import { API_URL, MODELO_PADRAO, chaveApi, workspaceApi, lerConfig, nomeDoModelo } from './config.js';

// status é o que o CRM devolve para a tela. Erros da Anthropic viram 4xx de propósito: o proxy da VPS troca
// respostas 502/503 por uma página própria e a mensagem explicando o problema se perderia.
export class ErroIA extends Error {
  constructor(mensagem, { status = 422, temporario = false, tipo = null } = {}) {
    super(mensagem);
    this.status = status;
    this.temporario = temporario;
    this.tipo = tipo;
  }
}

// Mensagens da Anthropic em português, com o que fazer
export function traduzirErro(status, msg = '', modelo = null) {
  const m = String(msg).toLowerCase();
  const detalhe = msg ? ` (Anthropic: ${msg})` : '';
  if (status === 401 || m.includes('invalid x-api-key') || m.includes('authentication')) {
    return new ErroIA(`A Anthropic recusou a chave: confira se copiou a chave inteira e se ela não foi apagada no Console.${detalhe}`, { status: 400, tipo: 'chave' });
  }
  if (m.includes('workspace')) {
    return new ErroIA('Esta chave não pertence a um workspace. Informe o ID do workspace no campo abaixo da chave (Console → Settings → Workspaces) ou crie uma chave dentro de um workspace e cole de novo.' + detalhe, { status: 422, tipo: 'workspace' });
  }
  if (status === 403) return new ErroIA(`Esta chave não tem permissão para usar a API.${detalhe}`, { status: 400, tipo: 'chave' });
  if (m.includes('credit balance') || m.includes('billing') || m.includes('credits')) {
    return new ErroIA(`A organização dessa chave está sem créditos de API. Adicione créditos em console.anthropic.com → Billing (ou vincule os créditos mensais do plano Max/Team) e tente de novo.${detalhe}`, { status: 422, tipo: 'creditos' });
  }
  if (status === 404 || m.includes('model')) {
    return new ErroIA(`O modelo escolhido (${modelo ? nomeDoModelo(modelo) : MODELO_PADRAO}) não está disponível para esta chave.${detalhe}`, { status: 422, tipo: 'modelo' });
  }
  if (status === 429) return new ErroIA(`Limite de uso da API atingido; tente de novo em instantes.${detalhe}`, { status: 429, temporario: true, tipo: 'limite' });
  if (status >= 500) return new ErroIA(`A API da Anthropic está instável agora; tente de novo em alguns minutos.${detalhe}`, { status: 422, temporario: true, tipo: 'instavel' });
  return new ErroIA(`A API da Anthropic respondeu com erro ${status}.${detalhe}`, { status: 422 });
}

// Permite trocar a chamada real nos testes
let chamadaFalsa = null;
export function definirChamadaFalsa(fn) {
  chamadaFalsa = fn;
  recusaramDesligar.clear();
  recusaramEsforco.clear();
}

// Erro "cru" da API (antes de virar mensagem em português), para perguntarModelo poder ajustar o pedido e tentar de novo
export class RecusaDaApi extends Error {
  constructor(status, mensagem = '') {
    super(mensagem || `erro ${status}`);
    this.status = status;
    this.mensagemApi = mensagem;
  }
}

// Raciocínio (thinking) dos modelos 5.x: vem LIGADO por padrão e os tokens que o modelo gasta pensando contam no
// max_tokens. Com limite curto (900 nas respostas aos leads), uma mensagem que faz o modelo pensar mais — um áudio
// transcrito, por exemplo — esgotava o limite ANTES de ele escrever a resposta e voltava "cortada", nas duas tentativas.
// Nas respostas rápidas (pensar = false):
//  - Haiku 5.5, Opus 5 e Sonnet 5 aceitam desligar o raciocínio: vai thinking "disabled" e o limite fica o mesmo;
//  - Opus 5.6, Sonnet 5.6 e Fable 5.2 não deixam desligar: vai esforço baixo e o limite ganha uma folga para o raciocínio
//    (só se paga o que o modelo realmente usa).
// Se a API recusar um desses ajustes para algum modelo, ele é tirado do pedido e lembrado (não tenta de novo).
const DESLIGA_RACIOCINIO = /^claude-(haiku-5-5|opus-5|sonnet-5)(-\d{8})?$/;
export const FOLGA_RACIOCINIO = 3000;
const recusaramDesligar = new Set();
const recusaramEsforco = new Set();

function ajustarRaciocinio(corpo, maxTokens) {
  if (DESLIGA_RACIOCINIO.test(corpo.model) && !recusaramDesligar.has(corpo.model)) {
    corpo.thinking = { type: 'disabled' };
    corpo.max_tokens = maxTokens;
    return;
  }
  delete corpo.thinking;
  corpo.max_tokens = maxTokens + FOLGA_RACIOCINIO;
  if (!recusaramEsforco.has(corpo.model)) corpo.output_config = { effort: 'low' };
  else delete corpo.output_config;
}

async function enviar(corpo, tempoMs) {
  if (chamadaFalsa) return chamadaFalsa(corpo);
  const chave = chaveApi();
  if (!chave) throw new ErroIA('A chave da API da Anthropic não está configurada', { status: 400 });
  let resposta;
  try {
    resposta = await fetch(`${API_URL}/v1/messages`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json', 'x-api-key': chave, 'anthropic-version': '2023-06-01',
        ...(workspaceApi() ? { 'anthropic-workspace-id': workspaceApi() } : {}),
      },
      body: JSON.stringify(corpo),
      signal: AbortSignal.timeout(tempoMs),
    });
  } catch (err) {
    const tempo = err?.name === 'TimeoutError' ? 'a Anthropic demorou demais para responder' : err.message;
    throw new ErroIA(`O servidor do CRM não conseguiu falar com a API da Anthropic (${tempo}). Confira se a VPS tem acesso à internet.`, { status: 422, temporario: true, tipo: 'rede' });
  }
  let dados = null;
  try { dados = await resposta.json(); } catch { /* sem corpo */ }
  if (!resposta.ok) throw new RecusaDaApi(resposta.status, dados?.error?.message || '');
  const texto = (dados?.content || []).filter((b) => b.type === 'text').map((b) => b.text).join('').trim();
  return { texto, uso: dados?.usage || null, parada: dados?.stop_reason || null };
}

export function registrar(conversaId, tipo, detalhe = null, uso = null) {
  // Ambiente: o da conversa (ou o atual) — os limites e o gasto de cada ambiente contam separados
  run(`INSERT INTO ia_registro (conversa_id, tipo, detalhe, tokens_entrada, tokens_saida, tokens_cache, ambiente_id)
       VALUES (?, ?, ?, ?, ?, ?, COALESCE((SELECT ambiente_id FROM ia_conversas WHERE id = ?), ?))`, [
    conversaId || null,
    tipo,
    detalhe ? String(detalhe).slice(0, 1000) : null,
    uso?.input_tokens || 0,
    uso?.output_tokens || 0,
    (uso?.cache_read_input_tokens || 0) + (uso?.cache_creation_input_tokens || 0),
    conversaId || null,
    ambienteParaGravar(),
  ]);
}

/**
 * Manda o pedido ao modelo e devolve { texto, uso, parada }.
 *  sistema: texto fixo (cacheado) | mensagens: [{ role, content }] | maxTokens
 *  modelo: id do modelo (padrão: o escolhido na tela para responder os leads)
 *  pensar: liga o raciocínio do modelo antes de responder (análises longas, como o playbook)
 *  tempoMs: quanto esperar a resposta
 */
export async function perguntarModelo({ sistema, mensagens, maxTokens = 500, modelo = null, pensar = false, tempoMs = 45000 }) {
  const corpo = {
    model: modelo || lerConfig().modelo_atendimento || MODELO_PADRAO,
    max_tokens: maxTokens,
    system: [{ type: 'text', text: sistema, cache_control: { type: 'ephemeral' } }],
    messages: mensagens,
  };
  if (pensar) {
    corpo.thinking = { type: 'adaptive' };
    corpo.output_config = { effort: 'high' };
  } else {
    ajustarRaciocinio(corpo, maxTokens);
  }

  for (let volta = 0; ; volta++) {
    try {
      return await enviar(corpo, tempoMs);
    } catch (err) {
      if (!(err instanceof RecusaDaApi)) throw err;
      const msg = err.mensagemApi;
      // Resposta rápida em que a API recusou um dos ajustes de raciocínio: tira o ajuste, lembra e tenta de novo
      if (!pensar && err.status === 400 && volta < 2) {
        if (corpo.thinking?.type === 'disabled' && /thinking/i.test(msg)) {
          recusaramDesligar.add(corpo.model);
          ajustarRaciocinio(corpo, maxTokens);
          continue;
        }
        if (corpo.output_config && /effort|output_config/i.test(msg)) {
          recusaramEsforco.add(corpo.model);
          ajustarRaciocinio(corpo, maxTokens);
          continue;
        }
      }
      throw traduzirErro(err.status, msg, corpo.model);
    }
  }
}

/** Frase para a equipe quando o modelo não devolveu uma resposta legível nem na 2ª tentativa */
export function explicarFalha(parada, texto) {
  if (parada === 'refusal') return 'O modelo se recusou a responder (filtro de segurança da Anthropic), mesmo na 2ª tentativa';
  if (parada === 'max_tokens' && !String(texto || '').trim()) return 'O modelo gastou o limite de tokens raciocinando e não escreveu a resposta, mesmo na 2ª tentativa';
  if (parada === 'max_tokens') return 'A resposta do modelo veio cortada (longa demais), mesmo na 2ª tentativa';
  return 'O modelo não respondeu no formato combinado, mesmo na 2ª tentativa';
}

// Lê o objeto JSON da resposta. Tolera o que o modelo às vezes faz: texto em volta, bloco ```json,
// quebra de linha "crua" dentro das mensagens e a chave "mensagem" (singular) no lugar de "mensagens".
export function lerJsonDaResposta(texto) {
  const t = String(texto || '').replace(/```(?:json)?/gi, '');
  const ini = t.indexOf('{');
  const fim = t.lastIndexOf('}');
  if (ini < 0 || fim <= ini) return null;
  const bruto = t.slice(ini, fim + 1);
  let obj = null;
  try { obj = JSON.parse(bruto); } catch {
    try { obj = JSON.parse(escaparQuebrasNasStrings(bruto)); } catch { return null; }
  }
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return null;
  if (obj.mensagens === undefined && obj.mensagem !== undefined) obj.mensagens = obj.mensagem;
  if (typeof obj.mensagens === 'string') obj.mensagens = [obj.mensagens];
  if (!Array.isArray(obj.mensagens)) return null;
  obj.mensagens = obj.mensagens.map((m) => String(m ?? '').trim()).filter(Boolean);
  if (obj.acao !== 'passar_humano') obj.acao = obj.handoff === true ? 'passar_humano' : 'responder';
  return obj;
}

// Troca quebras de linha e tabs que estão DENTRO de strings por \n e \t (JSON não aceita crus)
function escaparQuebrasNasStrings(json) {
  let saida = '';
  let dentro = false;
  let escape = false;
  for (const c of json) {
    if (dentro) {
      if (escape) { escape = false; saida += c; continue; }
      if (c === '\\') { escape = true; saida += c; continue; }
      if (c === '"') dentro = false;
      else if (c === '\n') { saida += '\\n'; continue; }
      else if (c === '\r') continue;
      else if (c === '\t') { saida += '\\t'; continue; }
    } else if (c === '"') dentro = true;
    saida += c;
  }
  return saida;
}

// Pergunta ao modelo e garante o formato combinado: se a resposta não vier legível (cortada ou fora do JSON),
// pede de novo uma vez, avisando o modelo do problema. Devolve { resposta, texto, uso, parada, tentativas }.
export const LIMITE_TOKENS_RESPOSTA = 900;

export async function perguntarNoFormato({ sistema, mensagens, maxTokens = LIMITE_TOKENS_RESPOSTA }) {
  const primeira = await perguntarModelo({ sistema, mensagens, maxTokens });
  const resposta = lerJsonDaResposta(primeira.texto);
  if (resposta) return { ...primeira, resposta, tentativas: 1 };

  // Parou no limite sem escrever nada: o limite foi todo para o raciocínio. A 2ª tentativa ganha mais espaço.
  const semTexto = !String(primeira.texto || '').trim();
  const esgotouPensando = primeira.parada === 'max_tokens' && semTexto;
  const motivo = esgotouPensando
    ? 'Sua resposta anterior veio vazia.'
    : primeira.parada === 'max_tokens'
      ? 'Sua resposta anterior ficou longa demais e foi cortada.'
      : 'Sua resposta anterior não veio no formato combinado.';
  const segunda = await perguntarModelo({
    sistema,
    mensagens: [
      ...mensagens,
      { role: 'assistant', content: String(primeira.texto || '').slice(0, 4000) || '(vazio)' },
      { role: 'user', content: `${motivo} Responda de novo SOMENTE com o objeto JSON combinado, sem texto antes ou depois, com mensagens curtas e resumo de no máximo 2 frases.` },
    ],
    maxTokens: esgotouPensando ? maxTokens + FOLGA_RACIOCINIO : maxTokens,
  });
  const uso = somarUso(primeira.uso, segunda.uso);
  return { ...segunda, uso, resposta: lerJsonDaResposta(segunda.texto), tentativas: 2, primeiraParada: primeira.parada };
}

export function somarUso(a, b) {
  if (!a) return b;
  if (!b) return a;
  const r = { ...a };
  for (const k of ['input_tokens', 'output_tokens', 'cache_read_input_tokens', 'cache_creation_input_tokens']) r[k] = (a[k] || 0) + (b[k] || 0);
  return r;
}
