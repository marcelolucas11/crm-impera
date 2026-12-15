// Regras da senha num lugar só: cadastro, troca, recuperação por e-mail e redefinição pelo administrador
import bcrypt from 'bcryptjs';
import rateLimit from 'express-rate-limit';
import { get } from '../../db.js';
import { ErroHttp } from '../../util.js';

export function conferirSenhaNova(senha, email = '') {
  const s = String(senha ?? '');
  if (s.length > 200) throw new ErroHttp(400, 'Senha longa demais (máximo 200 caracteres)');
  if (s.length < 8) throw new ErroHttp(400, 'A senha precisa ter pelo menos 8 caracteres');
  if (email && s.trim().toLowerCase() === String(email).toLowerCase()) throw new ErroHttp(400, 'A senha não pode ser igual ao e-mail');
  return s;
}

// Pessoa logada confirmando a senha atual (trocar senha ou e-mail, ligar ou desligar os dois fatores): quem achar uma sessão
// aberta não consegue ficar testando senhas
export const limiteConfirmar = rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 10,
  skipSuccessfulRequests: true,
  keyGenerator: (req) => `confirma:${req.user.id}`,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  message: { erro: 'Muitas tentativas. Aguarde 15 minutos.' },
});

/** Confirmação de quem já está logado, antes de mexer na própria segurança */
export async function conferirSenhaAtual(userId, senha) {
  const { password_hash } = get('SELECT password_hash FROM users WHERE id = ?', [userId]);
  if (!(await bcrypt.compare(String(senha || '').slice(0, 200), password_hash))) throw new ErroHttp(400, 'Senha atual incorreta');
}
