// Ambiente de quem saiu da equipe: desativar a pessoa ARQUIVA o ambiente dela (nada é apagado).
//  - A Alice e o rodízio param nos números dela; follow-ups e disparos dela pausam.
//  - Opcional: os leads em aberto vão para outro ambiente (transferência normal, com histórico anterior).
//  - Os ADMs continuam vendo o ambiente arquivado (Administração → Ambientes) e podem reativá-lo.
import { get, all, run, tx, agora } from '../../db.js';
import { ErroHttp } from '../../util.js';
import { emitir } from '../../tempoReal.js';
import {
  ambienteDoUsuario, dadosDoAmbiente, recarregarAmbientes, auditar, noAmbiente, nomeDoAmbiente, semAmbiente,
} from '../../ambiente.js';

/** Arquiva o ambiente da pessoa. transferirPara: id do ambiente que recebe os leads em aberto (opcional). */
export async function arquivarAmbienteDoUsuario(userId, { porUserId = null, transferirPara = null } = {}) {
  const amb = ambienteDoUsuario(userId);
  if (!amb) return null;
  const dados = dadosDoAmbiente(amb);
  if (!dados) return null;
  const destino = transferirPara ? Number(transferirPara) : null;
  if (destino) {
    if (destino === amb) throw new ErroHttp(400, 'Escolha outro ambiente para receber os leads');
    const d = dadosDoAmbiente(destino);
    if (!d || d.arquivado_em) throw new ErroHttp(400, 'O ambiente que recebe os leads não existe ou está arquivado');
  }
  const momento = agora();
  tx(() => {
    run('UPDATE ambientes SET arquivado_em = COALESCE(arquivado_em, ?), arquivado_por = ? WHERE id = ?', [momento, porUserId, amb]);
    // Nenhuma IA atende pelos números de quem saiu (o número continua conectado; um ADM pode passar o número para outro ambiente)
    run('UPDATE wa_instances SET ia_atende = 0, rodizio = 0 WHERE ambiente_id = ?', [amb]);
    run(`UPDATE ia_conversas SET status = 'pausada', motivo = 'Ambiente arquivado', proxima_em = NULL, atualizada_em = ?
          WHERE ambiente_id = ? AND status IN ('ativa', 'erro', 'aguardando_humano')`, [momento, amb]);
    run(`UPDATE ia_followups SET status = 'pulado', motivo = 'Ambiente arquivado', proximo_em = NULL, encerrado_em = ?, encerrado_por = ?
          WHERE ambiente_id = ? AND status = 'ativo'`, [momento, porUserId, amb]);
    run("UPDATE disparo_campanhas SET status = 'pausada' WHERE ambiente_id = ? AND status IN ('executando', 'agendada')", [amb]);
  });
  recarregarAmbientes();
  auditar({ userId: porUserId, ambienteId: amb, acao: 'ambiente_arquivado', detalhe: { usuario: userId, transferir_para: destino } });

  let transferidos = 0;
  if (destino) {
    const { transferirLead } = await import('./transferencia.js');
    const leads = semAmbiente(() => all(
      `SELECT l.id FROM leads l JOIN stages s ON s.id = l.stage_id WHERE l.ambiente_id = ? AND s.kind = 'open'`, [amb]
    ));
    for (const { id } of leads) {
      try {
        await noAmbiente(amb, () => transferirLead({ leadId: id, destinoId: destino, userId: porUserId }));
        transferidos++;
      } catch (err) {
        console.error(`[ambientes] transferir lead #${id} de ${nomeDoAmbiente(amb)}:`, err.message);
      }
    }
  }
  emitir('ambientes', { arquivado: amb, ambiente_id: null });
  return { ambiente_id: amb, transferidos };
}

/** Reativa o ambiente (a pessoa voltou). A Alice continua desligada até alguém ligar de novo. */
export function reativarAmbienteDoUsuario(userId, { porUserId = null } = {}) {
  const amb = ambienteDoUsuario(userId);
  if (!amb) return null;
  run('UPDATE ambientes SET arquivado_em = NULL, arquivado_por = NULL WHERE id = ?', [amb]);
  recarregarAmbientes();
  auditar({ userId: porUserId, ambienteId: amb, acao: 'ambiente_reativado', detalhe: { usuario: userId } });
  emitir('ambientes', { reativado: amb, ambiente_id: null });
  return { ambiente_id: amb };
}

/** Quantos leads em aberto o ambiente da pessoa tem (para a pergunta "transferir para quem?") */
export function leadsAbertosDoUsuario(userId) {
  const amb = ambienteDoUsuario(userId);
  if (!amb) return 0;
  return semAmbiente(() => get("SELECT count(*) AS n FROM leads l JOIN stages s ON s.id = l.stage_id WHERE l.ambiente_id = ? AND s.kind = 'open'", [amb]).n);
}
