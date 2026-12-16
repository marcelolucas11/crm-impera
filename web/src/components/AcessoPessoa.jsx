import { useState } from 'react';
import { api } from '../api.js';
import { useT } from '../i18n/index.jsx';
import Modal from './Modal.jsx';
import CampoSenha from './CampoSenha.jsx';

// Administração → Equipe → Acesso: e-mail (por onde chega o código de senha), senha nova e dois fatores de uma pessoa.
// No próprio cadastro só muda o e-mail, com a senha atual; senha e dois fatores ficam em Minha conta.
export default function AcessoPessoa({ usuario, proprio, onFechar, onSalvo }) {
  const t = useT();
  const [email, setEmail] = useState(usuario.email);
  const [senha, setSenha] = useState('');
  const [senhaAtual, setSenhaAtual] = useState('');
  const [doisFatores, setDoisFatores] = useState(usuario.dois_fatores);
  const [erro, setErro] = useState('');
  const [enviando, setEnviando] = useState(false);
  const mudouEmail = email.trim().toLowerCase() !== usuario.email;

  const salvar = async (e) => {
    e.preventDefault();
    const body = {};
    if (mudouEmail) body.email = email;
    if (mudouEmail && proprio) body.senha_atual = senhaAtual;
    if (senha) body.senha = senha;
    if (!Object.keys(body).length) return onFechar();
    setErro(''); setEnviando(true);
    try {
      await api(`/users/${usuario.id}`, { method: 'PATCH', body });
      onSalvo(t('acesso.salvo', { nome: usuario.name }));
      return onFechar();
    } catch (err) { setErro(err.message); return undefined; } finally { setEnviando(false); }
  };
  const remover2fa = async () => {
    if (!confirm(t('acesso.confirmar2fa', { nome: usuario.name }))) return;
    setErro('');
    try {
      await api(`/users/${usuario.id}/2fa`, { method: 'DELETE' });
      setDoisFatores(false);
      onSalvo(t('acesso.removido2fa', { nome: usuario.name }));
    } catch (err) { setErro(err.message); }
  };

  return (
    <Modal titulo={t('acesso.titulo', { nome: usuario.name })} onFechar={onFechar}>
      <form className="form" onSubmit={salvar}>
        <label>{t('login.email')}
          <input type="email" autoComplete="off" value={email} onChange={(e) => setEmail(e.target.value)} required />
        </label>
        <p className="suave pequeno">{t('acesso.emailExplica')}</p>
        {proprio ? (
          <>
            {mudouEmail && (
              <label>{t('doisFatores.senhaAtual')}
                <CampoSenha autoComplete="current-password" value={senhaAtual} onChange={(e) => setSenhaAtual(e.target.value)} required />
              </label>
            )}
            <p className="suave pequeno">{t('acesso.proprio')}</p>
          </>
        ) : (
          <>
            <label>{t('acesso.senhaNova')}
              <CampoSenha autoComplete="new-password" value={senha} onChange={(e) => setSenha(e.target.value)} minLength={8} maxLength={200} placeholder={t('acesso.senhaVazia')} />
            </label>
            <div className="acesso-2fa">
              <span>{t('doisFatores.titulo')}: <b>{t(doisFatores ? 'doisFatores.ligado' : 'doisFatores.desligado')}</b></span>
              {doisFatores && <button type="button" className="btn btn-pequeno btn-perigo" onClick={remover2fa}>{t('acesso.remover2fa')}</button>}
            </div>
          </>
        )}
        {erro && <div className="erro">{erro}</div>}
        <button className="btn btn-ouro" disabled={enviando}>{t('acesso.salvar')}</button>
      </form>
    </Modal>
  );
}
