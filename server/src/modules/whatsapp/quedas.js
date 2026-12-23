// Registro das quedas de cada número: quanto tempo ficou conectado, o que o CRM estava pedindo ao celular e o que o
// WhatsApp disse ao fechar. Serve para achar a causa e para comparar um dia com o outro. Nada de conteúdo nem telefone.
import { lerEstado, salvarEstado } from '../../estado.js';
import { agora } from '../../db.js';

const GUARDAR = 300;
const DIA = 86400000;
const nome = (id) => `whatsapp_quedas_${id}`;

/** Marca o último pedido feito pelo CRM neste número ('historico', 'mensagem', 'foto', 'grupos') */
export function anotarPedido(e, tipo) {
  if (e) e.ultimoPedido = { tipo, em: Date.now() };
}

// O que o WhatsApp mandou ao fechar, sem dados pessoais: só o nome do pacote, a classe e o tipo ("ack class=status type=media")
export function motivoSemDados(erro) {
  const pacote = erro?.data;
  if (!pacote || typeof pacote !== 'object' || !/^[\w:-]{1,40}$/.test(String(pacote.tag || ''))) return null;
  const dentro = pacote.tag === 'stream:error' && Array.isArray(pacote.content) && pacote.content[0]?.tag ? pacote.content[0] : pacote;
  const seguros = ['class', 'type', 'code', 'reason'].filter((k) => /^[\w:-]{1,40}$/.test(String(dentro.attrs?.[k] ?? '')))
    .map((k) => `${k}=${dentro.attrs[k]}`);
  return [dentro.tag, ...seguros].join(' ').slice(0, 120);
}

/** Dados da queda para o log */
export function retratoDaQueda(e, erro, agoraMs = Date.now()) {
  return {
    minutos_conectado: e.conectadoEm ? Math.round((agoraMs - e.conectadoEm) / 6000) / 10 : null,
    importando_historico: Boolean(e.importando),
    ultimo_pedido: e.ultimoPedido?.tipo || null,
    segundos_desde_o_pedido: e.ultimoPedido ? Math.round((agoraMs - e.ultimoPedido.em) / 1000) : null,
    motivo_do_whatsapp: motivoSemDados(erro),
  };
}

export function guardarQueda(id, { codigo = null, ...retrato }) {
  const lista = [...(lerEstado(nome(id)).lista || []), {
    em: agora(), codigo, minutos: retrato.minutos_conectado, importando: retrato.importando_historico, motivo: retrato.motivo_do_whatsapp,
  }];
  salvarEstado(nome(id), { lista: lista.slice(-GUARDAR) });
}

/** Quedas nas últimas 24 h e nas 24 h anteriores. null = ainda não há registro nenhum */
export function resumoDasQuedas(id, agoraMs = Date.now()) {
  const lista = lerEstado(nome(id)).lista;
  if (!lista?.length) return null;
  const entre = (de, ate) => lista.filter((q) => { const t = Date.parse(q.em); return t > agoraMs - de && t <= agoraMs - ate; }).length;
  const desde = Date.parse(lista[0].em);
  return { hoje: entre(DIA, 0), ontem: desde <= agoraMs - DIA ? entre(2 * DIA, DIA) : null };
}
