// Quedas de 50 em 50 minutos ("Stream Errored (ack)", código 500).
//
// O WhatsApp passou a entregar os status (stories) dos contatos num pacote próprio, <status>, em vez de <message>.
// O Baileys 7.0.0-rc14 não conhece esse pacote e nunca confirma que recebeu: depois de ~50 minutos o WhatsApp encerra a
// conexão reclamando do recibo que faltou, manda o mesmo status de novo na volta e o ciclo se repete. Enquanto espera o
// recibo, ele também pode segurar mensagens novas. Relato e correção: https://github.com/WhiskeySockets/Baileys/issues/2858
//
// Aqui o CRM só confirma o recebimento (não abre nem guarda o status). As versões novas do Baileys já tratam o pacote:
// se houver quem cuide dele, isto não faz nada.

/** Recibo simples de um pacote <status>. Sem código de erro: com erro, o WhatsApp deixa o status pendente. */
export function reciboDoStatus({ attrs = {} }) {
  const recibo = { id: attrs.id, to: attrs.from, class: 'status' };
  for (const campo of ['participant', 'recipient', 'type']) if (attrs[campo]) recibo[campo] = attrs[campo];
  return { tag: 'ack', attrs: recibo };
}

export function confirmarStatusDosContatos(sock, aoFalhar = () => {}) {
  if (typeof sock?.ws?.on !== 'function' || typeof sock.sendNode !== 'function') return false;
  if (sock.ws.listenerCount?.('CB:status')) return false; // o Baileys já cuida
  sock.ws.on('CB:status', (pacote) => {
    if (!pacote?.attrs?.id || !pacote.attrs.from) return;
    Promise.resolve().then(() => sock.sendNode(reciboDoStatus(pacote))).catch(aoFalhar);
  });
  return true;
}
