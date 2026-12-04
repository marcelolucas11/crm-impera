// Modelo base da Impera e cópia de configuração entre ambientes.
//
// Ambiente novo escolhe a base: o MODELO BASE (mantido pelo ADM em Administração) ou COPIAR de outro ambiente, marcando
// o que copiar. Nunca vão junto: leads, conversas, números, Calendly, chaves de API. A IA sempre nasce desligada.
import { get, all, run, tx, agora } from '../../db.js';
import { lerEstado, substituirEstado } from '../../estado.js';
import { lerJson } from '../../events.js';
import { ambientePrincipal, noAmbiente, auditar } from '../../ambiente.js';
import { ErroHttp } from '../../util.js';

const ESTADO_MODELO = 'ambientes_modelo';

// Partes que podem ir para um ambiente (modelo ou cópia)
export const PARTES = [
  { chave: 'etapas', nome: 'Colunas do kanban' },
  { chave: 'ia', nome: 'Alice SDR: apresentação, empresa, horários, modo, modelo e travas anti-ban' },
  { chave: 'diretrizes', nome: 'Diretrizes (prompts) da Alice' },
  { chave: 'playbook', nome: 'Playbook e jeito de fazer follow-up (o jeito de falar de quem é o dono)' },
  { chave: 'followup', nome: 'Follow-up (toques e janelas)' },
  { chave: 'lembretes', nome: 'Lembretes de reunião para o lead' },
  { chave: 'organizador', nome: 'Organizador do kanban por IA' },
];
const CHAVES_PARTES = new Set(PARTES.map((p) => p.chave));

// Campos da IA que são de cada pessoa ou da conexão (nunca vão para outro ambiente)
const IA_FORA = ['ativo', 'api_key_painel', 'workspace_id_painel', 'api_key_propria', 'chave_modo', 'numero_ids', 'numero_primeiro_contato',
  'link_agenda', 'playbook', 'playbook_historico', 'playbook_lido_ate', 'playbook_atualizado_em', 'playbook_tarefa', 'estudo_formulario'];
const IA_PLAYBOOK = ['playbook', 'playbook_lido_ate', 'playbook_atualizado_em'];
const FOLLOWUP_FORA = ['ativo', 'estilo', 'estilo_atualizado_em', 'estilo_lido_ate', 'estilo_info', 'estudo_tarefa'];
const FOLLOWUP_ESTILO = ['estilo', 'estilo_atualizado_em', 'estilo_lido_ate', 'estilo_info'];
const ORGANIZADOR_FORA = ['ativo', 'inicio_msg_id', 'cursor_msg_id', 'cursor_evento_id', 'ultima_varredura', 'organizar_tarefa', 'gerar_tarefa'];

const sem = (obj, campos) => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => !campos.includes(k)));
const so = (obj, campos) => Object.fromEntries(Object.entries(obj || {}).filter(([k]) => campos.includes(k)));

/** Partes válidas a partir do que veio da tela (lista ou objeto { etapas: true, ... }) */
export function partesValidas(entrada, padrao = PARTES.map((p) => p.chave)) {
  if (entrada === undefined || entrada === null) return padrao;
  const lista = Array.isArray(entrada) ? entrada : Object.entries(entrada).filter(([, v]) => v).map(([k]) => k);
  return lista.filter((k) => CHAVES_PARTES.has(k));
}

// ------------------------------------------------------------------ fotografia de um ambiente

function etapasDoAmbiente(ambienteId) {
  return all('SELECT id, name, color, kind, role, position FROM stages WHERE ambiente_id = ? ORDER BY position, id', [ambienteId]);
}

/** O que um ambiente tem configurado hoje (base para o modelo ou para a cópia) */
export function fotografar(ambienteId, { comPlaybook = false } = {}) {
  const ia = lerEstado('ia', { ambienteId });
  const fu = lerEstado('ia_followup', { ambienteId });
  const org = lerEstado('organizador', { ambienteId });
  const etapas = etapasDoAmbiente(ambienteId);
  const papelDaEtapa = new Map(etapas.map((e) => [e.id, { role: e.role, name: e.name, position: e.position }]));
  return {
    etapas: etapas.map(({ name, color, kind, role, position }) => ({ name, color, kind, role, position })),
    ia: sem(ia, IA_FORA),
    playbook: comPlaybook ? { ia: so(ia, IA_PLAYBOOK), followup: so(fu, FOLLOWUP_ESTILO) } : null,
    diretrizes: all('SELECT titulo, conteudo, ativa, ordem FROM ia_diretrizes WHERE ambiente_id = ? ORDER BY ordem, id', [ambienteId]),
    followup: sem(fu, FOLLOWUP_FORA),
    lembretes: sem(lerEstado('ia_lembretes', { ambienteId }), ['ativo']),
    // Critérios do organizador apontam para colunas pelo ID: guarda o papel/nome para achar a coluna certa no destino
    organizador: {
      ...sem(org, ORGANIZADOR_FORA),
      criterios: (Array.isArray(org.criterios) ? org.criterios : []).map((c) => ({ ...c, etapa_ref: c.etapa_id ? papelDaEtapa.get(Number(c.etapa_id)) || null : null })),
    },
  };
}

// ------------------------------------------------------------------ modelo base

export function lerModelo() {
  const salvo = lerEstado(ESTADO_MODELO);
  if (salvo?.etapas?.length) return salvo;
  // Sem modelo ainda: nasce do ambiente principal (sem o playbook, que é o jeito de falar do Marcelo)
  const p = ambientePrincipal();
  if (!p) return { etapas: [], ia: {}, diretrizes: [], followup: {}, lembretes: {}, organizador: {} };
  const modelo = { ...fotografar(p), playbook: null, criado_de: p, atualizado_em: agora() };
  substituirEstado(ESTADO_MODELO, modelo);
  return modelo;
}

/** ADM salva o modelo a partir de um ambiente (o dele, normalmente), sem o playbook */
export function salvarModeloDoAmbiente(ambienteId, userId = null) {
  const modelo = { ...fotografar(ambienteId), playbook: null, criado_de: Number(ambienteId), atualizado_em: agora(), atualizado_por: userId };
  if (!modelo.etapas.length) throw new ErroHttp(400, 'Esse ambiente não tem colunas no kanban para virar modelo');
  substituirEstado(ESTADO_MODELO, modelo);
  auditar({ userId, ambienteId, acao: 'modelo_base_salvo' });
  return resumoModelo();
}

export function resumoModelo() {
  const m = lerModelo();
  return {
    etapas: (m.etapas || []).map((e) => e.name),
    diretrizes: (m.diretrizes || []).length,
    nome_atendente: m.ia?.nome_atendente || null,
    criado_de: m.criado_de || null,
    atualizado_em: m.atualizado_em || null,
  };
}

// ------------------------------------------------------------------ aplicar no ambiente

function aplicarEtapas(ambienteId, etapas) {
  if (!etapas?.length) return { criadas: 0 };
  const atuais = all('SELECT id FROM stages WHERE ambiente_id = ?', [ambienteId]);
  const comLeads = atuais.length ? get('SELECT count(*) AS n FROM leads WHERE ambiente_id = ?', [ambienteId]).n : 0;
  // Ambiente com leads: não mexe nas colunas (os leads perderiam a etapa). Só cria quando não há colunas.
  if (atuais.length && comLeads) return { criadas: 0, mantidas: true };
  for (const { id } of atuais) run('DELETE FROM stages WHERE id = ? AND ambiente_id = ?', [id, ambienteId]);
  const ordenadas = [...etapas].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  if (!ordenadas.some((e) => e.kind === 'open')) ordenadas.unshift({ name: 'Novo lead', color: '#d7b870', kind: 'open', role: 'entrada' });
  const papeisUsados = new Set();
  ordenadas.forEach((e, i) => {
    const papel = e.role && e.kind === 'open' && !papeisUsados.has(e.role) ? e.role : null;
    if (papel) papeisUsados.add(papel);
    run('INSERT INTO stages (name, position, color, kind, role, ambiente_id) VALUES (?, ?, ?, ?, ?, ?)', [
      String(e.name || 'Etapa').slice(0, 60), i + 1, e.color || '#d7b870', ['open', 'won', 'lost'].includes(e.kind) ? e.kind : 'open', papel, ambienteId,
    ]);
  });
  if (!papeisUsados.has('entrada')) {
    run("UPDATE stages SET role = 'entrada' WHERE id = (SELECT id FROM stages WHERE ambiente_id = ? AND kind = 'open' AND role IS NULL ORDER BY position LIMIT 1)", [ambienteId]);
  }
  return { criadas: ordenadas.length };
}

function etapaNoDestino(ambienteId, ref) {
  if (!ref) return null;
  const etapas = etapasDoAmbiente(ambienteId);
  return (ref.role && etapas.find((e) => e.role === ref.role))
    || etapas.find((e) => e.name.toLowerCase() === String(ref.name || '').toLowerCase())
    || null;
}

/** Garante que o ambiente tem colunas no kanban (ambiente novo nasce com as do modelo base) */
export function garantirEtapas(ambienteId) {
  if (!ambienteId) return;
  if (get('SELECT 1 FROM stages WHERE ambiente_id = ? LIMIT 1', [ambienteId])) return;
  tx(() => aplicarEtapas(ambienteId, lerModelo().etapas));
}

/**
 * Aplica um pacote (modelo base ou fotografia de outro ambiente) num ambiente.
 * partes: quais partes aplicar. Devolve o que foi feito.
 */
export function aplicarPacote(ambienteId, pacote, partes, { userId = null, origem = 'modelo' } = {}) {
  const amb = Number(ambienteId);
  const feito = {};
  tx(() => {
    if (partes.includes('etapas')) feito.etapas = aplicarEtapas(amb, pacote.etapas);
    if (partes.includes('ia') || partes.includes('playbook')) {
      const atual = lerEstado('ia', { ambienteId: amb });
      let novo = { ...atual };
      if (partes.includes('ia')) novo = { ...novo, ...sem(pacote.ia, IA_FORA), ativo: false };
      if (partes.includes('playbook') && pacote.playbook?.ia) novo = { ...novo, ...pacote.playbook.ia };
      substituirEstado('ia', novo, { ambienteId: amb });
      feito.ia = true;
    }
    if (partes.includes('diretrizes')) {
      run('UPDATE ia_diretrizes SET ativa = 0 WHERE ambiente_id = ?', [amb]);
      for (const d of pacote.diretrizes || []) {
        run('INSERT INTO ia_diretrizes (titulo, conteudo, ativa, ordem, ambiente_id, criada_por, atualizada_por) VALUES (?, ?, ?, ?, ?, ?, ?)', [
          d.titulo, d.conteudo || '', d.ativa ? 1 : 0, d.ordem || 0, amb, userId, userId,
        ]);
      }
      feito.diretrizes = (pacote.diretrizes || []).length;
    }
    if (partes.includes('followup') || partes.includes('playbook')) {
      const atual = lerEstado('ia_followup', { ambienteId: amb });
      let novo = { ...atual };
      if (partes.includes('followup')) novo = { ...novo, ...sem(pacote.followup, FOLLOWUP_FORA), ativo: false };
      if (partes.includes('playbook') && pacote.playbook?.followup) novo = { ...novo, ...pacote.playbook.followup };
      substituirEstado('ia_followup', novo, { ambienteId: amb });
      feito.followup = true;
    }
    if (partes.includes('lembretes')) {
      substituirEstado('ia_lembretes', { ...lerEstado('ia_lembretes', { ambienteId: amb }), ...pacote.lembretes, ativo: false }, { ambienteId: amb });
      feito.lembretes = true;
    }
    if (partes.includes('organizador')) {
      const org = pacote.organizador || {};
      const criterios = (org.criterios || []).map(({ etapa_ref, ...c }) => ({ ...c, etapa_id: etapa_ref ? etapaNoDestino(amb, etapa_ref)?.id || null : null }));
      substituirEstado('organizador', { ...sem(org, ORGANIZADOR_FORA), criterios, ativo: false }, { ambienteId: amb });
      feito.organizador = true;
    }
    run('UPDATE ambientes SET origem = ? WHERE id = ?', [origem, amb]);
  });
  auditar({ userId, ambienteId: amb, acao: origem === 'modelo' ? 'modelo_aplicado' : 'configuracao_copiada', detalhe: { partes, origem } });
  return feito;
}

export function aplicarModelo(ambienteId, partes, opcoes = {}) {
  return aplicarPacote(ambienteId, lerModelo(), partes, { ...opcoes, origem: 'modelo' });
}

export function copiarDoAmbiente(origemId, destinoId, partes, opcoes = {}) {
  if (Number(origemId) === Number(destinoId)) throw new ErroHttp(400, 'Escolha outro ambiente para copiar');
  const pacote = fotografar(Number(origemId), { comPlaybook: partes.includes('playbook') });
  return aplicarPacote(destinoId, pacote, partes, { ...opcoes, origem: `copia:${origemId}` });
}

// Para os testes e para rotinas que precisam do JSON cru
export const _interno = { fotografar, etapasDoAmbiente, lerJson, noAmbiente };
