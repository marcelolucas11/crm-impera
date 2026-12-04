// Lembretes de reunião para a equipe: notificação no celular/computador X tempo antes de cada reunião do Calendly.
//
//  - Lembretes prontos: 7 dias, 3 dias, 24 h, 12 h, 6 h, 3 h, 1 h e 30 min antes (cada um liga/desliga) e outros
//    criados à mão com qualquer tempo (de 5 min a 30 dias).
//  - Janelas: horários em que um lembrete pode sair (ex.: "Horário comercial" seg–sex 07–18, sáb 07–16). Cada
//    lembrete escolhe uma janela ou "qualquer horário".
//  - Lembrete que cairia fora da janela é adiantado ou atrasado para dentro dela (o que mexer menos, até 3/4 do
//    tempo do lembrete e sem passar da reunião) — ou pulado, se a opção "fora da janela" for "não enviar".
//  - Cada lembrete sai uma vez por reunião e horário (reagendou: valem de novo). Quem agendou depois do momento de
//    um lembrete não recebe aquele lembrete (já recebeu o aviso de "Nova reunião agendada").
//  - Dois lembretes que, ajustados, cairiam quase juntos (menos de 15 min) viram um só (fica o mais perto da reunião).
//  - Servidor desligado na hora: o lembrete ainda sai com um pequeno atraso (tolerância), depois disso é pulado;
//    e nunca sai um lembrete mais distante depois de um mais próximo.
//  - Quem recebe: os mesmos aparelhos do aviso de reunião agendada (pessoas ativas com acesso ao kanban).
import { get, all, run, agora } from '../../db.js';
import { ambienteAtual, paraCadaAmbiente } from '../../ambiente.js';
import { lerEstado, salvarEstado } from '../../estado.js';
import { ErroHttp } from '../../util.js';
import { lerConfig as lerConfigIa } from '../ia/config.js';
import { dentroDasFaixas, primeiroDentro, ultimoDentro } from '../ia/horario.js';
import { destinatarios, montarAvisoReuniao, enviarAviso } from './envio.js';

const ESTADO = 'notificacoes_lembretes';
const MIN = 60000;
const MIN_MINUTOS = 5;
const MAX_MINUTOS = 30 * 24 * 60;
const MAX_LEMBRETES = 20;
const MAX_JANELAS = 10;
// Dois lembretes da mesma reunião não saem com menos que isto de distância depois do ajuste (minutos)
const DISTANCIA_MIN = 15;
const HORA_TXT = /^([01]\d|2[0-3]):[0-5]\d$/;
const DIAS = [0, 1, 2, 3, 4, 5, 6];

// Lembretes prontos (minutos antes) e os que já nascem ligados
export const PRONTOS = [7 * 1440, 3 * 1440, 1440, 720, 360, 180, 60, 30];
const LIGADOS_PADRAO = new Set([1440, 180, 30]);
// Lembretes curtos nascem em "qualquer horário": a reunião em si já está marcada para quando a pessoa trabalha
const SEM_JANELA_PADRAO = new Set([60, 30]);

/** "7 dias", "24 h", "1 h 30 min", "30 min" */
export function rotuloTempo(minutos) {
  const m = Math.round(minutos);
  if (m >= 2 * 1440 && m % 1440 === 0) return `${m / 1440} dias`;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    const r = m % 60;
    return r ? `${h} h ${r} min` : `${h} h`;
  }
  return `${m} min`;
}

// Tempo que falta, para o título ("Reunião em 3 h", "Reunião em 2 dias")
export function faltaPorExtenso(ms) {
  const min = Math.max(1, Math.round(ms / MIN));
  if (min >= 36 * 60) return `${Math.round(min / 1440)} dias`;
  if (min >= 90) return `${Math.round(min / 60)} h`;
  if (min >= 60) return '1 h';
  return `${min} min`;
}

// Até quando um lembrete atrasado (servidor fora do ar) ainda vale: 10% do tempo, entre 5 min e 2 h
const tolerancia = (minutos) => Math.min(120, Math.max(5, Math.round(minutos * 0.1))) * MIN;
// Quanto um lembrete pode ser adiantado/atrasado para caber na janela: 3/4 do tempo dele (mín. 10 min)
const folgaAjuste = (minutos) => Math.max(10, Math.round(minutos * 0.75)) * MIN;

function janelaPadrao() {
  let horario = null;
  try { horario = lerConfigIa().horario; } catch { /* sem config da IA: usa o padrão abaixo */ }
  const dias = {};
  for (const d of DIAS) {
    const f = horario?.[d];
    dias[d] = f && HORA_TXT.test(f.inicio) && HORA_TXT.test(f.fim) && f.inicio < f.fim ? { inicio: f.inicio, fim: f.fim } : null;
  }
  if (!DIAS.some((d) => dias[d])) {
    for (const d of [1, 2, 3, 4, 5]) dias[d] = { inicio: '07:00', fim: '18:00' };
    dias[6] = { inicio: '07:00', fim: '16:00' };
  }
  return { id: 'comercial', nome: 'Horário comercial', dias };
}

function padrao() {
  return {
    ativo: false,
    fora_janela: 'ajustar',
    lembretes: PRONTOS.map((minutos) => ({ minutos, ativo: LIGADOS_PADRAO.has(minutos), janela: SEM_JANELA_PADRAO.has(minutos) ? null : 'comercial' })),
    janelas: [janelaPadrao()],
  };
}

/** Configuração dos lembretes da equipe, com os padrões. Os prontos sempre aparecem (mesmo desligados). */
export function lerConfigLembretesEquipe() {
  const salvo = lerEstado(ESTADO);
  const base = padrao();
  if (!salvo || !Array.isArray(salvo.lembretes)) return { ...base, prontos: PRONTOS };
  const janelas = Array.isArray(salvo.janelas) ? salvo.janelas : base.janelas;
  const ids = new Set(janelas.map((j) => j.id));
  const lembretes = [...salvo.lembretes];
  for (const m of PRONTOS) if (!lembretes.some((l) => l.minutos === m)) lembretes.push({ minutos: m, ativo: false, janela: null });
  return {
    ativo: Boolean(salvo.ativo),
    fora_janela: salvo.fora_janela === 'pular' ? 'pular' : 'ajustar',
    lembretes: lembretes
      .map((l) => ({ minutos: l.minutos, ativo: Boolean(l.ativo), janela: l.janela && ids.has(l.janela) ? l.janela : null }))
      .sort((a, b) => b.minutos - a.minutos),
    janelas,
    prontos: PRONTOS,
  };
}

const slug = (s) => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 30);

function validarJanelas(lista) {
  if (!Array.isArray(lista)) throw new ErroHttp(400, 'Janelas inválidas');
  if (lista.length > MAX_JANELAS) throw new ErroHttp(400, `No máximo ${MAX_JANELAS} janelas`);
  const usados = new Set();
  return lista.map((j, i) => {
    const nome = String(j?.nome ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
    if (!nome) throw new ErroHttp(400, `Dê um nome para a janela ${i + 1}`);
    let id = slug(j?.id) || slug(nome) || `janela-${i + 1}`;
    while (usados.has(id)) id = `${id}-${i + 1}`;
    usados.add(id);
    const dias = {};
    for (const d of DIAS) {
      const f = j?.dias?.[d] ?? j?.dias?.[String(d)];
      if (!f) { dias[d] = null; continue; }
      const inicio = String(f.inicio || '').trim();
      const fim = String(f.fim || '').trim();
      if (!HORA_TXT.test(inicio) || !HORA_TXT.test(fim) || inicio >= fim) {
        throw new ErroHttp(400, `Janela "${nome}": horário inválido (use HH:MM e o fim depois do início)`);
      }
      dias[d] = { inicio, fim };
    }
    if (!DIAS.some((d) => dias[d])) throw new ErroHttp(400, `Janela "${nome}": escolha ao menos um dia da semana`);
    return { id, nome, dias };
  });
}

export function salvarConfigLembretesEquipe(entrada = {}) {
  const atual = lerConfigLembretesEquipe();
  const janelas = entrada.janelas === undefined ? atual.janelas : validarJanelas(entrada.janelas);
  const ids = new Set(janelas.map((j) => j.id));
  let lembretes = atual.lembretes;
  if (entrada.lembretes !== undefined) {
    if (!Array.isArray(entrada.lembretes)) throw new ErroHttp(400, 'Lembretes inválidos');
    const vistos = new Map();
    for (const l of entrada.lembretes) {
      const minutos = Math.round(Number(l?.minutos));
      if (!Number.isFinite(minutos) || minutos < MIN_MINUTOS || minutos > MAX_MINUTOS) {
        throw new ErroHttp(400, `Tempo de lembrete inválido: use de ${MIN_MINUTOS} minutos a 30 dias antes`);
      }
      if (vistos.has(minutos)) throw new ErroHttp(400, `Já existe um lembrete de ${rotuloTempo(minutos)} antes`);
      vistos.set(minutos, { minutos, ativo: Boolean(l.ativo), janela: l.janela && ids.has(l.janela) ? l.janela : null });
    }
    for (const m of PRONTOS) if (!vistos.has(m)) vistos.set(m, { minutos: m, ativo: false, janela: null });
    if (vistos.size > MAX_LEMBRETES) throw new ErroHttp(400, `No máximo ${MAX_LEMBRETES} lembretes`);
    lembretes = [...vistos.values()].sort((a, b) => b.minutos - a.minutos);
  } else {
    // Janela apagada: os lembretes que usavam ela passam para "qualquer horário"
    lembretes = lembretes.map((l) => ({ ...l, janela: l.janela && ids.has(l.janela) ? l.janela : null }));
  }
  const novo = {
    ativo: entrada.ativo === undefined ? atual.ativo : Boolean(entrada.ativo),
    fora_janela: (entrada.fora_janela ?? atual.fora_janela) === 'pular' ? 'pular' : 'ajustar',
    lembretes,
    janelas,
  };
  salvarEstado(ESTADO, novo);
  return lerConfigLembretesEquipe();
}

const fusoAtual = () => {
  try { return lerConfigIa().fuso || 'America/Sao_Paulo'; } catch { return 'America/Sao_Paulo'; }
};

/**
 * Quando cada lembrete de uma reunião sai. Vai do mais perto da reunião para o mais distante: cada um fica no horário
 * certo se estiver dentro da janela; senão é ajustado (ou pulado). Nunca encosta no lembrete seguinte.
 * Devolve { [minutos]: { ideal, em, motivo } } — em = null quando não vai sair;
 * motivo: null | 'ajustado' | 'agendou_depois' | 'fora_janela' | 'junto_de_outro'.
 */
export function planoDaReuniao({ inicioMs, agendouMs = 0, lembretes, janelas, foraJanela = 'ajustar', fuso }) {
  const porId = new Map((janelas || []).map((j) => [j.id, j.dias]));
  const plano = {};
  let seguinte = null;
  for (const l of [...lembretes].sort((a, b) => a.minutos - b.minutos)) {
    const ideal = inicioMs - l.minutos * MIN;
    if (agendouMs && agendouMs >= ideal) { plano[l.minutos] = { ideal, em: null, motivo: 'agendou_depois' }; continue; }
    const piso = agendouMs ? agendouMs + MIN : -Infinity;
    const teto = Math.min(inicioMs - 2 * MIN, seguinte === null ? Infinity : seguinte - DISTANCIA_MIN * MIN);
    const cabe = (t) => t !== null && t !== undefined && t >= piso && t <= teto;
    const faixas = l.janela ? porId.get(l.janela) : null;
    let em = null;
    let motivo = null;
    if (!faixas || dentroDasFaixas(faixas, fuso, ideal)) {
      if (cabe(ideal)) em = ideal;
      else motivo = 'junto_de_outro';
    } else if (foraJanela === 'ajustar') {
      const folga = folgaAjuste(l.minutos);
      const antes = ultimoDentro(faixas, fuso, Math.min(ideal, teto), Math.max(piso, ideal - folga));
      const depois = primeiroDentro(faixas, fuso, ideal, Math.min(teto, ideal + folga));
      const opcoes = [antes, depois].filter(cabe).sort((a, b) => Math.abs(a - ideal) - Math.abs(b - ideal) || a - b);
      em = opcoes[0] ?? null;
      motivo = em === null ? 'fora_janela' : 'ajustado';
    } else {
      motivo = 'fora_janela';
    }
    plano[l.minutos] = { ideal, em, motivo };
    if (em !== null) seguinte = em;
  }
  return plano;
}

// ------------------------------------------------------------------ dependências (trocadas nos testes)

const deps = {
  agora: () => Date.now(),
  enviar: (aviso, aparelhos, opcoes) => enviarAviso(aviso, aparelhos, opcoes),
};
export function _definirDependencias(novas) { Object.assign(deps, novas); }

function eventosProximos(agoraMs, ateMs, limite = 500) {
  return all(
    `SELECT e.uri, e.lead_id, e.start_time, e.booked_at, e.created_at, e.invitee_name, e.invitee_email, l.name
       FROM calendly_events e LEFT JOIN leads l ON l.id = e.lead_id
      WHERE e.status = 'active' AND COALESCE(e.no_show, 0) = 0 AND e.start_time > ? AND e.start_time <= ? AND amb_ok(e.ambiente_id)
      ORDER BY e.start_time LIMIT ${Number(limite) || 500}`,
    [new Date(agoraMs).toISOString(), new Date(ateMs).toISOString()]
  );
}

const agendouDe = (ev) => Date.parse(ev.booked_at || ev.created_at || '') || 0;

function pular(ev, minutos, detalhe) {
  run('INSERT INTO push_lembretes (evento_uri, inicio, minutos, lead_id, status, detalhe) VALUES (?, ?, ?, ?, \'pulado\', ?) ON CONFLICT DO NOTHING',
    [ev.uri, ev.start_time, minutos, ev.lead_id || null, detalhe]);
}

/** Lembretes que devem sair agora: [{ evento, minutos, momento }]. Marca como pulados os que perderam a vez. */
export function lembretesVencidos(cfg = lerConfigLembretesEquipe(), agoraMs = deps.agora()) {
  const ativos = cfg.lembretes.filter((l) => l.ativo);
  if (!ativos.length) return [];
  const maior = Math.max(...ativos.map((l) => l.minutos + folgaAjuste(l.minutos) / MIN));
  const fuso = fusoAtual();
  const saida = [];
  for (const ev of eventosProximos(agoraMs, agoraMs + (maior + 60) * MIN)) {
    const inicio = Date.parse(ev.start_time);
    const ja = new Set(all('SELECT minutos FROM push_lembretes WHERE evento_uri = ? AND inicio = ?', [ev.uri, ev.start_time]).map((r) => r.minutos));
    const plano = planoDaReuniao({ inicioMs: inicio, agendouMs: agendouDe(ev), lembretes: ativos, janelas: cfg.janelas, foraJanela: cfg.fora_janela, fuso });
    // Do mais perto da reunião para o mais distante: só sai o mais perto que venceu; os mais distantes viram "pulado"
    let jaSaiuMaisPerto = false;
    for (const l of [...ativos].sort((a, b) => a.minutos - b.minutos)) {
      if (ja.has(l.minutos)) { jaSaiuMaisPerto = true; continue; }
      const p = plano[l.minutos];
      if (p.em === null || agoraMs < p.em) continue;
      if (jaSaiuMaisPerto) { pular(ev, l.minutos, 'Já saiu um lembrete mais perto da reunião'); continue; }
      if (agoraMs > p.em + tolerancia(l.minutos) || agoraMs > inicio - MIN) { pular(ev, l.minutos, 'Passou da hora (servidor fora do ar?)'); continue; }
      jaSaiuMaisPerto = true;
      saida.push({ evento: ev, minutos: l.minutos, momento: p.em });
    }
  }
  return saida;
}

/** Aviso de lembrete de uma reunião (mesmo formato do aviso de reunião agendada, com outro título) */
export function montarAvisoLembrete({ uri, minutos, agoraMs = deps.agora(), teste = false }) {
  const ev = get('SELECT lead_id, start_time FROM calendly_events WHERE uri = ?', [uri]);
  if (!ev) return null;
  const aviso = montarAvisoReuniao({ leadId: ev.lead_id, uri, teste });
  if (!aviso) return null;
  const falta = teste ? rotuloTempo(minutos) : faltaPorExtenso(Date.parse(ev.start_time) - agoraMs);
  return {
    ...aviso,
    lembrete: rotuloTempo(minutos),
    titulo: `${teste ? 'Teste · ' : ''}Lembrete: reunião em ${falta}`,
    rotulo: `lembrete ${rotuloTempo(minutos)}`,
    // Um lembrete novo da mesma reunião substitui o anterior na central de notificações
    tag: teste ? `teste-${Date.now()}` : `lembrete-${uri.split('/').pop()}`,
  };
}

export async function enviarLembreteEquipe({ evento, minutos }) {
  // Reserva antes de enviar: dois ciclos ao mesmo tempo (ou servidor caindo no meio) não mandam duas vezes
  const reserva = run('INSERT INTO push_lembretes (evento_uri, inicio, minutos, lead_id, status) VALUES (?, ?, ?, ?, \'enviando\') ON CONFLICT DO NOTHING',
    [evento.uri, evento.start_time, minutos, evento.lead_id || null]);
  if (!reserva.changes) return { feito: 'ja_enviado' };
  const fechar = (status, detalhe = null) => run('UPDATE push_lembretes SET status = ?, detalhe = ?, created_at = ? WHERE evento_uri = ? AND inicio = ? AND minutos = ?',
    [status, detalhe, agora(), evento.uri, evento.start_time, minutos]);
  const aviso = montarAvisoLembrete({ uri: evento.uri, minutos });
  if (!aviso) { fechar('pulado', 'Reunião não encontrada'); return { feito: 'pulado' }; }
  const aparelhos = destinatarios();
  if (!aparelhos.length) { fechar('sem_aparelhos', 'Nenhum aparelho com notificações ligadas'); return { feito: 'sem_aparelhos' }; }
  try {
    const resultados = await deps.enviar(aviso, aparelhos, { origem: aviso.rotulo });
    const ok = resultados.filter((r) => r.ok).length;
    fechar(ok ? 'enviado' : 'erro', `${ok} de ${resultados.length} aparelho(s)`);
    console.log(`[notificações] ${aviso.rotulo} de ${aviso.nome}: avisados ${ok} de ${resultados.length} aparelho(s)`);
    return { feito: ok ? 'enviado' : 'erro', resultados };
  } catch (err) {
    fechar('erro', String(err.message || err).slice(0, 300));
    return { feito: 'erro', motivo: err.message };
  }
}

// Lembrete "enviando" de um servidor que caiu no meio: vira erro (não repete; pode ter saído)
function limparPresos(agoraMs) {
  run("UPDATE push_lembretes SET status = 'erro', detalhe = 'O servidor reiniciou durante o envio (pode ter saído)' WHERE status = 'enviando' AND created_at < ?",
    [new Date(agoraMs - 10 * MIN).toISOString()]);
}

/** Próximas reuniões com o horário em que cada lembrete vai sair (para conferir as janelas na tela) */
export function proximosLembretes({ limite = 15 } = {}) {
  const cfg = lerConfigLembretesEquipe();
  const agoraMs = deps.agora();
  const ativos = cfg.lembretes.filter((l) => l.ativo);
  const fuso = fusoAtual();
  const eventos = eventosProximos(agoraMs, agoraMs + 60 * 1440 * MIN, limite);
  return {
    fuso,
    reunioes: eventos.map((ev) => {
      const inicio = Date.parse(ev.start_time);
      const feitos = Object.fromEntries(all('SELECT minutos, status FROM push_lembretes WHERE evento_uri = ? AND inicio = ?', [ev.uri, ev.start_time]).map((r) => [r.minutos, r.status]));
      const plano = planoDaReuniao({ inicioMs: inicio, agendouMs: agendouDe(ev), lembretes: ativos, janelas: cfg.janelas, foraJanela: cfg.fora_janela, fuso });
      return {
        lead_id: ev.lead_id,
        nome: ev.name || ev.invitee_name || ev.invitee_email || 'Lead sem nome',
        inicio: ev.start_time,
        lembretes: ativos.map((l) => {
          const p = plano[l.minutos];
          let status = feitos[l.minutos];
          if (!status) {
            if (p.em === null) status = p.motivo;
            else status = agoraMs > p.em + tolerancia(l.minutos) ? 'passou' : 'agendado';
          }
          return { minutos: l.minutos, rotulo: rotuloTempo(l.minutos), em: p.em === null ? null : new Date(p.em).toISOString(), ideal: new Date(p.ideal).toISOString(), ajustado: p.motivo === 'ajustado', status };
        }),
      };
    }),
  };
}

// ------------------------------------------------------------------ relógio

let relogio = null;
const rodando = new Set();

// Cada ambiente avisa a sua gente das reuniões do Calendly dele (com a configuração de lembretes dele)
export async function verificarLembretesEquipe() {
  await paraCadaAmbiente(() => verificarLembretesDoAmbiente());
}

async function verificarLembretesDoAmbiente() {
  const amb = ambienteAtual() || 0;
  if (rodando.has(amb)) return;
  const cfg = lerConfigLembretesEquipe();
  if (!cfg.ativo) return;
  rodando.add(amb);
  try {
    limparPresos(deps.agora());
    for (const item of lembretesVencidos(cfg)) await enviarLembreteEquipe(item);
  } catch (err) {
    console.error('[notificações] lembretes:', err.message);
  } finally {
    rodando.delete(amb);
  }
}

export function iniciarRelogioLembretesEquipe() {
  if (relogio) return;
  relogio = setInterval(() => verificarLembretesEquipe().catch(() => {}), 30000);
  relogio.unref?.();
}

export function pararRelogioLembretesEquipe() {
  if (relogio) clearInterval(relogio);
  relogio = null;
}
