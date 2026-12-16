import { useEffect, useState } from 'react';
import { Mail, Send } from 'lucide-react';
import { api } from '../api.js';
import { dataHora } from '../utils.js';
import { useT } from '../i18n/index.jsx';
import { CampoSecreto } from './Segredo.jsx';

// Servidores de envio mais comuns (todos na porta 465, criptografada desde o início)
const PROVEDORES = [
  { id: 'gmail', nome: 'Gmail / Google Workspace', host: 'smtp.gmail.com', porta: 465 },
  { id: 'hostinger', nome: 'Hostinger', host: 'smtp.hostinger.com', porta: 465 },
  { id: 'titan', nome: 'Titan', host: 'smtp.titan.email', porta: 465 },
];
const provedorDe = (host) => PROVEDORES.find((p) => p.host === host)?.id || (host ? 'outro' : 'gmail');

// Administração → E-mail do CRM (só ADM): a caixa que manda os códigos de "esqueci minha senha" e os avisos de segurança
export default function EmailCrm({ aoMensagem, aoErro }) {
  const t = useT();
  const [cfg, setCfg] = useState(null);
  const [f, setF] = useState(null); // formulário aberto
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => { api('/email').then((d) => setCfg(d.config)).catch((e) => aoErro(e.message)); }, [aoErro]);

  const abrir = () => setF({
    provedor: provedorDe(cfg.host), host: cfg.host || PROVEDORES[0].host, porta: cfg.porta || 465, usuario: cfg.usuario, remetente: cfg.remetente === cfg.usuario ? '' : cfg.remetente, senha: '',
  });
  const escolher = (id) => {
    const p = PROVEDORES.find((x) => x.id === id);
    setF({ ...f, provedor: id, host: p ? p.host : '', porta: p ? p.porta : 465, senha: '' });
  };
  const executar = async (fn) => {
    aoErro(''); aoMensagem(''); setOcupado(true);
    try { await fn(); } catch (e) { aoErro(e.message); api('/email').then((d) => setCfg(d.config)).catch(() => {}); } finally { setOcupado(false); }
  };
  const salvar = (e) => {
    e.preventDefault();
    executar(async () => {
      const { provedor, ...body } = f;
      setCfg((await api('/email', { method: 'PUT', body })).config);
      setF(null);
      aoMensagem(t('email.salvo'));
    });
  };
  const testar = () => executar(async () => {
    const d = await api('/email/teste', { method: 'POST' });
    setCfg(d.config);
    aoMensagem(t('email.testeEnviado', { para: d.para }));
  });
  const remover = () => {
    if (!confirm(t('email.confirmarRemover'))) return;
    executar(async () => { setCfg((await api('/email', { method: 'DELETE' })).config); aoMensagem(t('email.removido')); });
  };

  if (!cfg) return null;
  return (
    <section className="cartao-secao">
      <h2><Mail size={16} /> {t('email.titulo')}</h2>
      <p className="suave">{t('email.explica')}</p>
      {!f && (
        <>
          <p>
            {cfg.configurado ? <>{t('email.enviaPor')} <b>{cfg.remetente}</b> <span className="suave">({cfg.host}{cfg.origem === 'env' ? t('email.doEnv') : ''})</span></>
              : <span className="alerta">{t(cfg.senha_perdida ? 'email.senhaPerdida' : 'email.semConfig')}</span>}
          </p>
          {cfg.ultimo_erro ? <div className="erro">{t('email.ultimoErro', { erro: cfg.ultimo_erro })}</div>
            : cfg.ultimo_envio_em && <p className="suave pequeno">{t('email.ultimoEnvio', { quando: dataHora(cfg.ultimo_envio_em) })}</p>}
          <div className="acoes-linha acoes-esquerda">
            <button type="button" className={`btn ${cfg.configurado ? '' : 'btn-ouro'}`} onClick={abrir}>{t(cfg.configurado ? 'email.trocar' : 'email.configurar')}</button>
            {cfg.configurado && <button type="button" className="btn" onClick={testar} disabled={ocupado}><Send size={14} /> {t(ocupado ? 'email.enviando' : 'email.testar')}</button>}
            {cfg.origem === 'tela' && <button type="button" className="btn btn-perigo" onClick={remover} disabled={ocupado}>{t('email.remover')}</button>}
          </div>
        </>
      )}
      {f && (
        <form className="form email-form" onSubmit={salvar}>
          <label>{t('email.provedor')}
            <select value={f.provedor} onChange={(e) => escolher(e.target.value)}>
              {PROVEDORES.map((p) => <option key={p.id} value={p.id}>{p.nome}</option>)}
              <option value="outro">{t('email.outro')}</option>
            </select>
          </label>
          {f.provedor === 'outro' && (
            <div className="email-servidor">
              <label>{t('email.servidor')}<input value={f.host} placeholder="smtp.exemplo.com" onChange={(e) => setF({ ...f, host: e.target.value })} required /></label>
              <label>{t('email.porta')}
                <select value={f.porta} onChange={(e) => setF({ ...f, porta: Number(e.target.value) })}>{[465, 587, 2525].map((p) => <option key={p}>{p}</option>)}</select>
              </label>
            </div>
          )}
          <label>{t('email.usuario')}<input type="email" autoComplete="off" value={f.usuario} onChange={(e) => setF({ ...f, usuario: e.target.value })} required /></label>
          <label>{t(f.provedor === 'gmail' ? 'email.senhaApp' : 'email.senha')}
            <CampoSecreto value={f.senha} onChange={(e) => setF({ ...f, senha: e.target.value })} placeholder={cfg.origem === 'tela' && cfg.configurado ? t('email.senhaMantida') : ''} required={!(cfg.origem === 'tela' && cfg.configurado)} />
          </label>
          {f.provedor === 'gmail' && <p className="suave pequeno">{t('email.ajudaGmail')}</p>}
          <label>{t('email.remetente')}<input type="email" autoComplete="off" value={f.remetente} placeholder={f.usuario} onChange={(e) => setF({ ...f, remetente: e.target.value })} /></label>
          <div className="acoes-linha acoes-esquerda">
            <button className="btn btn-ouro" disabled={ocupado}>{t(ocupado ? 'email.conferindo' : 'email.salvar')}</button>
            <button type="button" className="btn" onClick={() => setF(null)}>{t('ambientes.cancelar')}</button>
          </div>
        </form>
      )}
    </section>
  );
}
