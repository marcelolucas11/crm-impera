// Configuração do Instagram (integration_state 'instagram'), editada na aba Instagram → Ajustes.
import path from 'node:path';
import { config } from '../../config.js';
import { lerEstado, salvarEstado } from '../../estado.js';
import { ErroHttp } from '../../util.js';
import { MODELOS, modeloAtual, lerConfig as lerConfigIa } from '../ia/config.js';

const ESTADO = 'instagram';
/** Fotos, mídias do Direct e miniaturas guardadas */
export const PASTA = () => path.join(config.filesDir, 'instagram');

const PROMPT_SDR_PADRAO = [
  'Entrevista curta (uma pergunta por vez, no ritmo da conversa; pule o que a pessoa já respondeu):',
  '1. Qual é o negócio ou nicho dela (ex.: rifas, sorteios, ações premiadas, e-commerce, outro).',
  '2. Há quanto tempo atua e se já anuncia no Meta Ads (Facebook e Instagram).',
  '3. O que está buscando agora (começar, escalar, resolver bloqueio de conta, melhorar resultados…).',
  '4. Quando pretende começar.',
  'Depois disso (ou antes, se a pessoa já demonstrar interesse claro em contratar), peça o WhatsApp com DDD para um especialista continuar o atendimento por lá.',
  'Se a pessoa não quiser passar o WhatsApp, respeite: diga que a equipe continua por aqui mesmo e passe para o humano.',
].join('\n');

const PROMPT_ANALISTA_PADRAO = [
  'Você é o analista de Instagram da Impera Services (agência de tráfego pago no Meta Ads para nichos como rifas, sorteios e ações premiadas).',
  'Para a Impera, bom resultado no Instagram é: crescer seguidores, aumentar visualizações e engajamento (curtidas, comentários, salvamentos, compartilhamentos) e, principalmente, gerar conversas no Direct e leads (Direct e formulário do Yay! Forms).',
  'Analise os números do período comparando com o período anterior. Diga o que cresceu, o que caiu e o motivo provável, apontando as publicações que puxaram (ou derrubaram) o resultado.',
  'Mostre qual formato (Reels, carrossel, foto, Stories) e quais horários funcionaram melhor, o que repetir, o que cortar e o que testar na próxima semana.',
  'Quando houver anúncios, separe o orgânico do pago e diga quanto custou cada conversa e cada lead.',
  'Seja direto e use números. Termine com uma lista curta de ações para a próxima semana.',
].join('\n');

export const PADRAO = {
  // Direct: busca as mensagens novas a cada N segundos
  direct_ativo: true,
  intervalo_direct_seg: 45,
  // Quantos dias de conversas antigas trazer do Instagram
  historico_dias: 90,
  // Comentários (vem desligado de fábrica)
  comentarios_ativo: false,
  comentarios_intervalo_min: 10,
  comentarios_dias: 14,
  // Alice (SDR) no Direct — a mesma Alice da tela IA; aqui só o que é do Instagram
  prompt_sdr: PROMPT_SDR_PADRAO,
  // Como ela se apresenta no Direct (vazio = a apresentação da tela IA)
  alice_apresentacao: '',
  // Quem ela atende: 'interessados' (lê, entende quem é e só responde possível cliente) ou 'todos' que escrevem pela 1ª vez
  alice_quem: 'interessados',
  // 'igual' ao modo da tela IA, ou um modo só do Direct: 'copiloto' (sugere e a equipe aprova) ou 'automatico'
  alice_modo: 'igual',
  // Quantas mensagens a Alice manda numa conversa antes de passar para a equipe (a entrevista precisa de mais que no WhatsApp)
  alice_max_mensagens: 14,
  // Quando a Alice pega o WhatsApp: a IA de primeiro contato do WhatsApp também manda a primeira mensagem por lá
  alice_continuar_whatsapp: false,
  // Relatórios da IA
  relatorio_semanal: true,
  // 0 = domingo … 6 = sábado
  relatorio_dia: 1,
  relatorio_hora: '08:00',
  relatorio_modelo: 'claude-sonnet-5-6',
  prompt_analista: PROMPT_ANALISTA_PADRAO,
  // Teto de gasto por dia com relatórios (US$)
  teto_relatorios_dia: 3,
  // Coleta das métricas
  coleta_hora: '04:30',
  anuncios_ativo: true,
  // Quantos dias para trás buscar os números dos anúncios na primeira vez
  anuncios_dias: 365,
  // Publicações com até N dias guardam a evolução dia a dia
  posts_diario_dias: 90,
};

const HORA = /^([01]\d|2[0-3]):[0-5]\d$/;
const textoLimpo = (v, max) => String(v ?? '').replace(/\r/g, '').trim().slice(0, max);
const inteiro = (v, min, max, padrao) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : padrao;
};
const numero = (v, min, max, padrao) => {
  const n = Number(String(v ?? '').replace(',', '.'));
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : padrao;
};

export function lerConfig() {
  const cfg = { ...PADRAO, ...lerEstado(ESTADO) };
  cfg.relatorio_modelo = modeloAtual(cfg.relatorio_modelo);
  return cfg;
}

/** Fuso usado nos dias das métricas e nos horários dos relatórios (o mesmo da IA) */
export function fuso() {
  try { return lerConfigIa().fuso || 'America/Sao_Paulo'; } catch { return 'America/Sao_Paulo'; }
}

/** O que a aba Ajustes recebe */
export const configPublica = () => ({ ...lerConfig(), modelos: MODELOS, fuso: fuso() });

function validarModelo(id, padrao) {
  const m = modeloAtual(String(id || '').trim());
  if (!m) return padrao;
  if (!MODELOS.some((x) => x.id === m)) throw new ErroHttp(400, `Modelo desconhecido: ${m}`);
  return m;
}

/** Os ajustes da Alice que cada perfil pode ter só dele (os outros valem para todos) */
export function validarAlice(entrada = {}, atual = lerConfig()) {
  const v = (k) => (entrada[k] === undefined ? atual[k] : entrada[k]);
  const umDe = (k, opcoes) => (opcoes.includes(v(k)) ? v(k) : PADRAO[k]);
  return {
    alice_apresentacao: textoLimpo(v('alice_apresentacao'), 1000),
    alice_quem: umDe('alice_quem', ['interessados', 'todos']),
    alice_modo: umDe('alice_modo', ['igual', 'copiloto', 'automatico']),
    prompt_sdr: textoLimpo(v('prompt_sdr'), 6000) || PROMPT_SDR_PADRAO,
    alice_max_mensagens: inteiro(v('alice_max_mensagens'), 2, 40, 14),
  };
}

/** Ajustes do dia a dia (aba Instagram → Ajustes) */
export function salvarAjustes(entrada = {}) {
  const atual = lerConfig();
  const v = (k) => (entrada[k] === undefined ? atual[k] : entrada[k]);
  const hora = (k) => {
    const h = String(v(k) || '').trim();
    if (!HORA.test(h)) throw new ErroHttp(400, 'Horário no formato HH:MM');
    return h;
  };
  const novo = {
    ...validarAlice(entrada, atual),
    direct_ativo: Boolean(v('direct_ativo')),
    intervalo_direct_seg: inteiro(v('intervalo_direct_seg'), 20, 600, 45),
    historico_dias: inteiro(v('historico_dias'), 7, 365, 90),
    comentarios_ativo: Boolean(v('comentarios_ativo')),
    comentarios_intervalo_min: inteiro(v('comentarios_intervalo_min'), 5, 240, 10),
    comentarios_dias: inteiro(v('comentarios_dias'), 1, 90, 14),
    alice_continuar_whatsapp: Boolean(v('alice_continuar_whatsapp')),
    relatorio_semanal: Boolean(v('relatorio_semanal')),
    relatorio_dia: inteiro(v('relatorio_dia'), 0, 6, 1),
    relatorio_hora: hora('relatorio_hora'),
    relatorio_modelo: validarModelo(v('relatorio_modelo'), PADRAO.relatorio_modelo),
    prompt_analista: textoLimpo(v('prompt_analista'), 8000) || PROMPT_ANALISTA_PADRAO,
    teto_relatorios_dia: numero(v('teto_relatorios_dia'), 0.05, 200, 3),
    coleta_hora: hora('coleta_hora'),
    anuncios_ativo: Boolean(v('anuncios_ativo')),
    anuncios_dias: inteiro(v('anuncios_dias'), 7, 1095, 365),
    posts_diario_dias: inteiro(v('posts_diario_dias'), 7, 730, 90),
  };
  salvarEstado(ESTADO, novo);
  return configPublica();
}
