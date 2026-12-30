// Por que um envio pelo WhatsApp falhou: a conexão caiu (passa sozinho, vale tentar de novo) ou é definitivo
// ("este telefone não tem WhatsApp", número de outro ambiente...). Usado pela Alice, pelo follow-up e pelos lembretes.

// Códigos de desconexão do Baileys que se resolvem reconectando
const CODIGOS_DE_CONEXAO = new Set([408, 428, 503, 515]);
const RE_CONEXAO = new RegExp([
  'connection (closed|terminated|lost|was lost|failure|errored)', 'stream errored', 'websocket', 'socket hang up', 'timed? ?-?out',
  'ECONNRESET', 'ECONNREFUSED', 'EPIPE', 'ETIMEDOUT', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH',
  'número não está conectado', 'nenhum número de whatsapp conectado', 'não respondeu ao envio a tempo',
].join('|'), 'i');

/** A falha é da conexão do número (caiu, reconectando, sem resposta)? Então a mensagem pode ser mandada de novo quando ele voltar. */
export function ehFalhaDeConexao(err) {
  if (!err || err.bloqueado) return false;
  if (CODIGOS_DE_CONEXAO.has(Number(err.output?.statusCode))) return true;
  return RE_CONEXAO.test(String(err.message || ''));
}

const RE_SEM_WHATSAPP = /telefone não tem whatsapp|lead não tem telefone/i;

/**
 * O problema é o telefone do contato (sem WhatsApp, em branco)? Tentar de novo não adianta, e não é sinal de que o
 * WhatsApp está limitando o nosso número: não conta para o freio que pausa a IA inteira.
 */
export function ehFalhaDoContato(err) {
  return Boolean(err) && RE_SEM_WHATSAPP.test(String(err.message || ''));
}
