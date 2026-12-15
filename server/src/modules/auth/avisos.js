// Avisos de segurança por e-mail ("sua senha foi trocada"). Se alguém mexer na conta, o dono fica sabendo na hora.
// Nunca atrasam nem derrubam a ação: sem e-mail configurado, não faz nada; falha no envio vai para os Logs.
import { get } from '../../db.js';
import { emailConfigurado, enviarEmail } from '../email/envio.js';
import { emailAviso } from '../email/mensagens.js';

export function avisarConta(userId, tipo, { para = null } = {}) {
  if (!emailConfigurado()) return;
  const u = get('SELECT name, email FROM users WHERE id = ?', [userId]);
  if (!u) return;
  enviarEmail({ para: para || u.email, ...emailAviso(u.name, tipo) })
    .catch((err) => console.error(`[e-mail] aviso "${tipo}" para o usuário #${userId} não saiu: ${err.message}`));
}
