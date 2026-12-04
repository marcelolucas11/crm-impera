// Avisos entre ambientes: "Fulano agendou com Marcelo, mas está no ambiente de Rodrigo".
// Vai para os donos dos dois ambientes e para os ADMs (notificação no celular + aviso na tela). Nada muda de ambiente
// sozinho: a ficha mostra o botão Transferir.
import { all } from '../../db.js';
import { emitir } from '../../tempoReal.js';
import { ambienteAtual, nomeDoAmbiente, dadosDoAmbiente, auditar } from '../../ambiente.js';

export async function avisarConflito({ leadId, ev, outros }) {
  const daqui = ambienteAtual();
  const nome = ev?.invitee_name || ev?.name || 'O lead';
  const comQuem = nomeDoAmbiente(daqui) || 'este ambiente';
  const onde = [...new Set(outros.map((o) => nomeDoAmbiente(o.ambiente_id)).filter(Boolean))].join(', ');
  const texto = `${nome} agendou com ${comQuem}, mas também está no ambiente de ${onde}. Abra a ficha para transferir, se for o caso.`;
  auditar({ ambienteId: daqui, acao: 'calendly_conflito', detalhe: { lead: leadId, outros: outros.map((o) => o.ambiente_id), evento: ev?.uri || null } });
  emitir('ambientes', { conflito: true, lead_id: leadId, texto });
  // Notificação no celular: donos dos ambientes envolvidos e ADMs
  try {
    const { enviarAviso } = await import('../notificacoes/envio.js');
    const donos = new Set([daqui, ...outros.map((o) => o.ambiente_id)].map((a) => dadosDoAmbiente(a)?.user_id).filter(Boolean));
    const aparelhos = all(
      `SELECT p.*, u.name AS usuario FROM push_inscricoes p JOIN users u ON u.id = p.user_id
        WHERE u.active = 1 AND (u.role = 'admin' OR u.id IN (${[...donos].map(() => '?').join(',') || 'NULL'}))`,
      [...donos]
    );
    if (aparelhos.length) {
      await enviarAviso({
        tipo: 'ambientes', titulo: 'Reunião de lead de outro ambiente', nome, corpo: texto, lead_id: leadId,
        url: leadId ? `./#kanban/reuniao/${leadId}` : './#kanban', tag: `conflito-${leadId}-${Date.now()}`, enviado_em: new Date().toISOString(),
      }, aparelhos, { origem: 'ambientes' });
    }
  } catch (err) {
    console.error('[ambientes] aviso de conflito:', err.message);
  }
}
