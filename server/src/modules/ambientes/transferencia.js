// Lead em mais de um ambiente e transferência de lead entre ambientes.
//
//  - O mesmo contato pode ser lead em dois ambientes (cada um falou pelo seu número): cada um tem o seu cartão.
//    A ficha mostra o selo "também está no ambiente de X" só para quem tem acesso aos dois.
//  - Transferir: o cartão vai inteiro (formulário, observações, histórico, reuniões, temperatura). A conversa do número
//    de origem aparece no destino como "histórico anterior", só leitura. Na origem: o lead sai do kanban, a conversa
//    continua na caixa de entrada do número (sem lead), e follow-up / fila da Alice da origem para esse lead param.
import { get, all, run, tx, agora } from '../../db.js';
import { registrarEvento } from '../../events.js';
import { variantesTelefone, ErroHttp } from '../../util.js';
import { emitir } from '../../tempoReal.js';
import {
  semAmbiente, noAmbiente, ambienteAtual, dadosDoAmbiente, nomeDoAmbiente, auditar, ambientePrincipal,
} from '../../ambiente.js';
import { permissoesNoAmbiente } from '../auth/permissoes.js';

/** Leads com o mesmo telefone ou e-mail em OUTROS ambientes que a pessoa pode abrir: [{ ambiente_id, ambiente, lead_id }] */
export function mesmoContatoEmOutros(user, leadId) {
  const lead = semAmbiente(() => get('SELECT id, phone, email, ambiente_id FROM leads WHERE id = ?', [leadId]));
  if (!lead || (!lead.phone && !lead.email)) return [];
  const doLead = lead.ambiente_id ?? ambientePrincipal();
  const conds = [];
  const params = [];
  const v = variantesTelefone(lead.phone);
  if (v.length) { conds.push(`phone IN (${v.map(() => '?').join(',')})`); params.push(...v); }
  if (lead.email) { conds.push('lower(email) = ?'); params.push(String(lead.email).toLowerCase()); }
  const outros = semAmbiente(() => all(
    `SELECT id, ambiente_id FROM leads WHERE (${conds.join(' OR ')}) AND id <> ? ORDER BY created_at DESC LIMIT 20`,
    [...params, leadId]
  ));
  const vistos = new Set();
  const lista = [];
  for (const o of outros) {
    const amb = o.ambiente_id ?? ambientePrincipal();
    if (amb === doLead || vistos.has(amb) || !permissoesNoAmbiente(user, amb)) continue;
    vistos.add(amb);
    lista.push({ ambiente_id: amb, ambiente: nomeDoAmbiente(amb), lead_id: o.id });
  }
  return lista;
}

// Coluna equivalente no destino: mesmo papel, mesmo nome, ou a de entrada
function etapaNoDestino(destinoId, stageId) {
  const origem = semAmbiente(() => get('SELECT name, role, kind FROM stages WHERE id = ?', [stageId]));
  const lista = semAmbiente(() => all('SELECT id, name, role, kind FROM stages WHERE ambiente_id = ? ORDER BY position, id', [destinoId]));
  if (!lista.length) throw new ErroHttp(400, 'O ambiente de destino ainda não tem colunas no kanban');
  return (origem?.role && lista.find((e) => e.role === origem.role))
    || (origem && lista.find((e) => e.name.toLowerCase() === origem.name.toLowerCase()))
    || (origem && origem.kind !== 'open' && lista.find((e) => e.kind === origem.kind))
    || lista.find((e) => e.role === 'entrada')
    || lista.find((e) => e.kind === 'open')
    || lista[0];
}

/**
 * Transfere o lead do ambiente atual para outro. Devolve { lead_id, destino, etapa, primeiro_contato }.
 *  primeiroContato: a Alice do destino faz o 1º contato pelo número do destino
 */
export async function transferirLead({ leadId, destinoId, userId = null, primeiroContato = false }) {
  const origem = ambienteAtual();
  const lead = get('SELECT * FROM leads WHERE id = ? AND amb_ok(ambiente_id)', [leadId]);
  if (!lead) throw new ErroHttp(404, 'Lead não encontrado');
  const destino = Number(destinoId);
  const dadosDestino = dadosDoAmbiente(destino);
  if (!dadosDestino) throw new ErroHttp(404, 'Ambiente de destino não existe');
  if (dadosDestino.arquivado_em) throw new ErroHttp(400, 'O ambiente de destino está arquivado');
  const deAmb = lead.ambiente_id ?? ambientePrincipal();
  if (deAmb === destino) throw new ErroHttp(400, 'O lead já está nesse ambiente');
  const etapa = etapaNoDestino(destino, lead.stage_id);
  const momento = agora();

  tx(() => {
    run('UPDATE leads SET ambiente_id = ?, stage_id = ?, stage_changed_at = ?, owner_id = COALESCE(?, owner_id), updated_at = ? WHERE id = ?', [
      destino, etapa.id, momento, dadosDestino.user_id || null, momento, leadId,
    ]);
    // A Alice da origem para de falar com ele (a conversa dela fica guardada com outra chave, para o destino começar do zero)
    const conversas = all("SELECT id, status FROM ia_conversas WHERE lead_id = ? AND ambiente_id IS ?", [leadId, deAmb]);
    for (const c of conversas) {
      run(`UPDATE ia_conversas SET chave = chave || '@' || COALESCE(ambiente_id, 0) || '#' || id,
             status = CASE WHEN status IN ('ativa', 'erro', 'aguardando_humano') THEN 'pausada' ELSE status END,
             motivo = CASE WHEN status IN ('ativa', 'erro', 'aguardando_humano') THEN ? ELSE motivo END,
             proxima_em = NULL, atualizada_em = ? WHERE id = ?`, [`Lead transferido para ${nomeDoAmbiente(destino)}`, momento, c.id]);
      run("UPDATE ia_sugestoes SET status = 'expirada', decidida_em = ? WHERE conversa_id = ? AND status = 'pendente'", [momento, c.id]);
    }
    // Follow-up da origem termina (o histórico fica)
    run(`UPDATE ia_followups SET status = 'removido', motivo = ?, proximo_em = NULL, encerrado_em = ?, encerrado_por = ?
          WHERE lead_id = ? AND status = 'ativo'`, [`Lead transferido para ${nomeDoAmbiente(destino)}`, momento, userId, leadId]);
    registrarEvento({
      leadId, userId, type: 'transferido',
      data: { de: nomeDoAmbiente(deAmb), para: nomeDoAmbiente(destino), de_id: deAmb, para_id: destino, etapa: etapa.name, primeiro_contato: Boolean(primeiroContato) },
    });
  });
  auditar({ userId, ambienteId: origem, acao: 'lead_transferido', detalhe: { lead: leadId, de: deAmb, para: destino } });

  let primeiro = null;
  if (primeiroContato) {
    primeiro = await noAmbiente(destino, async () => {
      const { iniciarPrimeiroContato } = await import('../ia/motor.js');
      return iniciarPrimeiroContato(leadId, { origem: 'transferencia', registro: `Lead transferido de ${nomeDoAmbiente(deAmb)}` });
    });
  }
  emitir('leads', { transferido: leadId });
  noAmbiente(destino, () => emitir('leads', { recebido: leadId }));
  return { lead_id: leadId, destino: { id: destino, nome: nomeDoAmbiente(destino) }, etapa: etapa.name, primeiro_contato: primeiro };
}

/**
 * Conversa do lead pelos números que este ambiente não usa (ex.: o lead foi transferido): só leitura.
 * Devolve [{ numero, mensagens: [...] }] com as últimas mensagens de cada número.
 */
export function historicoAnterior(leadId, { limite = 200 } = {}) {
  if (!get('SELECT 1 AS ok FROM leads WHERE id = ? AND amb_ok(ambiente_id)', [leadId])) throw new ErroHttp(404, 'Lead não encontrado');
  const linhas = all(
    `SELECT * FROM (SELECT m.id, m.instance_id, m.from_me, m.type, m.body, m.legenda, m.timestamp, m.media_name, m.transcricao,
            i.name AS numero_nome
       FROM wa_messages m LEFT JOIN wa_instances i ON i.id = m.instance_id
      WHERE m.lead_id = ? AND NOT num_ok(m.instance_id) AND m.deleted_at IS NULL AND m.hidden_at IS NULL AND m.type <> 'chamada'
      ORDER BY m.timestamp DESC, m.id DESC LIMIT ?) ORDER BY timestamp, id`,
    [leadId, limite]
  );
  const porNumero = new Map();
  for (const m of linhas) {
    const chave = m.instance_id || 0;
    if (!porNumero.has(chave)) porNumero.set(chave, { numero: m.numero_nome || 'Outro número', mensagens: [] });
    porNumero.get(chave).mensagens.push({
      id: m.id, from_me: Boolean(m.from_me), tipo: m.type, texto: m.body || m.legenda || m.transcricao || (m.media_name ? `📎 ${m.media_name}` : ''), timestamp: m.timestamp,
    });
  }
  return [...porNumero.values()];
}
