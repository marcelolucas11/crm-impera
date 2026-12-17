// Situações que viram contador no topo do kanban e filtro. Uma regra só para os dois: o filtro mostra exatamente a
// quantidade do botão. Fechado e Perdido não entram (igual às Estatísticas): ali não há resposta nem contato pendente.
export const SITUACOES = {
  semResposta: (l) => Boolean(l.sem_resposta),
  iaChamou: (l) => Boolean(l.ia_aguardando),
  aguardandoLead: (l) => Boolean(l.aguardando_lead_desde),
  aguardando: (l) => Boolean(l.waiting_since),
  fechando: (l) => Boolean(l.closing_since),
  nuncaContatado: (l) => !l.first_contact_at,
  atrasados: (l) => Boolean(l.followup_overdue),
};

export const naSituacao = (lead, situacao) => lead.stage_kind === 'open' && SITUACOES[situacao](lead);

export function contarSituacoes(leads) {
  const n = Object.fromEntries(Object.keys(SITUACOES).map((s) => [s, 0]));
  for (const l of leads) for (const s of Object.keys(SITUACOES)) if (naSituacao(l, s)) n[s]++;
  return n;
}
