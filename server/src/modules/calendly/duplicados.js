// Cartão duplicado pelo Calendly: a pessoa marca a reunião no fim do formulário e, às vezes, a reunião chega ao CRM
// antes do formulário. Sem o lead do formulário para ligar, o CRM criava um cartão "Calendly" e, logo depois, outro para
// o formulário. O ID da resposta do Yay! Forms (calendly_events.yay_response_id) diz que os dois são a mesma pessoa.
import { get, all, run, tx, agora } from '../../db.js';
import { registrarEvento } from '../../events.js';
import { atualizarEntrada } from '../leads/service.js';

/** Lead criado só pelo Calendly a partir desta resposta do formulário (no ambiente atual), ou null */
export function leadSoDoCalendly(respostaId) {
  if (!respostaId) return null;
  return get(
    `SELECT l.id, l.ambiente_id FROM calendly_events e JOIN leads l ON l.id = e.lead_id
      WHERE e.yay_response_id = ? AND l.source = 'calendly' AND amb_ok(l.ambiente_id) ORDER BY e.created_at LIMIT 1`,
    [String(respostaId)]
  ) || null;
}

/**
 * Passa as reuniões e o e-mail do cartão que nasceu no Calendly para o lead do formulário. O cartão que sobra não é
 * apagado: fica com uma nota dizendo para onde foram. Não dispara mensagem, aviso nem muda etapa.
 */
export function passarReunioes(deId, paraId) {
  return tx(() => {
    const de = get('SELECT id, email, name FROM leads WHERE id = ?', [deId]);
    const para = get('SELECT id, email FROM leads WHERE id = ?', [paraId]);
    if (!de || !para || de.id === para.id) return 0;
    const n = run('UPDATE calendly_events SET lead_id = ? WHERE lead_id = ?', [paraId, deId]).changes;
    if (!n) return 0;
    // O e-mail sai do cartão que sobra: senão a próxima reunião desta pessoa voltaria a cair nele
    if (de.email && !para.email) run('UPDATE leads SET email = ?, updated_at = ? WHERE id = ?', [de.email, agora(), paraId]);
    if (de.email && (!para.email || para.email.toLowerCase() === de.email.toLowerCase())) run('UPDATE leads SET email = NULL, updated_at = ? WHERE id = ?', [agora(), deId]);
    registrarEvento({ leadId: deId, type: 'note', data: { texto: `Cartão duplicado: a reunião e o e-mail passaram para o lead #${paraId}, que veio do formulário (mesma pessoa).` } });
    registrarEvento({ leadId: paraId, type: 'note', data: { texto: `Reunião do Calendly trazida do cartão duplicado #${deId}.` } });
    atualizarEntrada(paraId);
    return Number(n);
  });
}

/**
 * Duplicados de antes da versão 0.46: cartão do Calendly cuja reunião tem o ID de uma resposta que virou outro lead.
 * Roda ao ligar o CRM; depois de passar a reunião, o par deixa de existir (pode repetir sem efeito).
 */
export function unirDuplicadosAntigos() {
  const pares = all(
    `SELECT DISTINCT c.id AS calendly, f.id AS formulario
       FROM calendly_events e JOIN leads c ON c.id = e.lead_id AND c.source = 'calendly'
       JOIN webhook_events w ON w.source = 'yayforms' AND w.resposta_id = e.yay_response_id AND w.lead_id IS NOT NULL
       JOIN leads f ON f.id = w.lead_id AND f.id <> c.id AND f.ambiente_id IS c.ambiente_id
      WHERE e.yay_response_id IS NOT NULL ORDER BY c.id`
  );
  const unidos = [];
  for (const p of pares) if (passarReunioes(p.calendly, p.formulario)) unidos.push(p);
  if (unidos.length) {
    console.log(`[calendly] reunião passada do cartão duplicado para o lead do formulário: ${unidos.map((p) => `#${p.calendly} → #${p.formulario}`).join(', ')} (os cartões que sobraram não foram apagados)`);
  }
  return unidos;
}
