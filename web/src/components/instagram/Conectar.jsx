// Aba Conectar: @ e senha → o CRM entra no Instagram pela VPS e liga o Direct sozinho.
// Se o Instagram pedir código ou confirmação, a página dele aparece aqui (retratos + cliques e texto enviados para a VPS).
import { useCallback, useEffect, useRef, useState } from 'react';
import { LogIn, CheckCircle2, ShieldAlert, X, ArrowDown, ArrowUp, Delete, CornerDownLeft } from 'lucide-react';
import { api } from '../../api.js';
import { rota } from '../../base.js';
import { useT } from '../../i18n/index.jsx';
import { useEvento } from '../../tempoReal.js';

const ANDANDO = ['preparando', 'abrindo', 'entrando', 'conectando', 'tela'];

export default function Conectar({ perfis, irParaDirect }) {
  const t = useT();
  const [estado, setEstado] = useState(null);
  const [logins, setLogins] = useState({});
  const [perfilId, setPerfilId] = useState(perfis[0]?.id);
  const perfil = perfis.find((p) => p.id === Number(perfilId)) || perfis[0];
  const [usuario, setUsuario] = useState(null);
  const [senha, setSenha] = useState('');
  const [erro, setErro] = useState('');
  const [refazer, setRefazer] = useState(false);

  const carregar = useCallback(() => Promise.all([api('/instagram/entrada'), api('/instagram/login')])
    .then(([e, l]) => { setEstado(e); setLogins(l.perfis || {}); }).catch((e) => setErro(e.message)), []);
  useEffect(() => { carregar(); }, [carregar]);
  useEvento('instagram', (d) => { if (d?.login) carregar(); });
  const andando = ANDANDO.includes(estado?.fase);
  useEffect(() => {
    if (!andando) return undefined;
    const r = setInterval(carregar, 3000);
    return () => clearInterval(r);
  }, [andando, carregar]);

  const entrar = async (ev) => {
    ev.preventDefault();
    setErro('');
    try {
      const e = await api(`/instagram/perfis/${perfil.id}/entrada`, { method: 'POST', body: { usuario: usuario ?? perfil.username, senha } });
      setRefazer(false);
      setEstado(e);
    } catch (e) { setErro(e.message); }
    setSenha('');
  };
  const cancelar = () => api('/instagram/entrada', { method: 'DELETE' }).then(setEstado).catch((e) => setErro(e.message));

  if (!estado) return <div className="pagina ig-aba">{erro ? <div className="erro">{erro}</div> : <div className="carregando" />}</div>;
  const login = logins[perfil.id];
  const ligado = login?.ligado && !login.parado;
  const mostrarPronto = !andando && !refazer && ligado && estado.fase !== 'erro';

  return (
    <div className="pagina ig-aba">
      <section className="cartao-secao ig-entrar">
        <h2><LogIn size={18} /> {t('instagram.entrar.titulo')}</h2>
        {erro && <div className="erro">{erro}</div>}
        {estado.fase === 'erro' && <div className="erro">{estado.erro}<br />{t('instagram.entrar.naoInsista')}</div>}
        {!andando && login?.parado && login.erro && estado.fase !== 'erro' && <div className="erro">{login.erro}</div>}
        {!andando && perfis.length > 1 && (
          <label>{t('instagram.entrar.perfil')}
            <select value={perfil.id} onChange={(e) => { setPerfilId(Number(e.target.value)); setUsuario(null); setSenha(''); }}>
              {perfis.map((p) => <option key={p.id} value={p.id}>@{p.username}</option>)}
            </select>
          </label>
        )}

        {mostrarPronto ? (
          <>
            <p className="ig-entrar-ok"><CheckCircle2 size={18} /> {t('instagram.entrar.pronto', { perfil: perfil.username })}</p>
            <p className="suave pequeno">{t('instagram.entrar.prontoExplica')}</p>
            <div className="acoes-linha">
              <button type="button" className="btn btn-ouro" onClick={irParaDirect}>{t('instagram.entrar.abrirDirect')}</button>
              <button type="button" className="btn" onClick={() => setRefazer(true)}>{t('instagram.entrar.deNovo')}</button>
            </div>
          </>
        ) : estado.fase === 'ocupado' ? <p>{t('instagram.entrar.ocupado')}</p>
          : estado.fase === 'tela' ? <TelaInstagram cancelar={cancelar} aoErro={setErro} />
            : andando ? (
              <div className="ig-entrar-espera" role="status">
                <div className="carregando" />
                <span>{t(`instagram.entrar.fase.${estado.fase}`)}</span>
                {estado.fase !== 'conectando' && <button type="button" className="btn btn-pequeno" onClick={cancelar}>{t('instagram.entrar.cancelar')}</button>}
              </div>
            ) : (
              <form onSubmit={entrar} autoComplete="off">
                <p className="suave">{t('instagram.entrar.explica')}</p>
                <label>{t('instagram.entrar.usuario')}
                  <input value={usuario ?? perfil.username ?? ''} onChange={(e) => setUsuario(e.target.value)} autoCapitalize="none" spellCheck={false} />
                </label>
                <label>{t('instagram.entrar.senha')}
                  <input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="off" />
                </label>
                <button type="submit" className="btn btn-ouro" disabled={!senha}><LogIn size={15} /> {t('instagram.entrar.botao')}</button>
                <p className="suave pequeno">{t('instagram.entrar.senhaNota')}</p>
                <p className="ig-login-risco pequeno"><ShieldAlert size={13} /> {t('instagram.entrar.risco')}</p>
              </form>
            )}
      </section>
    </div>
  );
}

function TelaInstagram({ cancelar, aoErro }) {
  const t = useT();
  const [foto, setFoto] = useState(null);
  const [texto, setTexto] = useState('');
  const vivo = useRef(true);

  useEffect(() => {
    vivo.current = true;
    let url = null;
    let relogio;
    const buscar = async () => {
      try {
        const r = await fetch(rota('/api/instagram/entrada/tela'), { credentials: 'same-origin' });
        if (r.ok && vivo.current) {
          const nova = URL.createObjectURL(await r.blob());
          setFoto(nova);
          if (url) URL.revokeObjectURL(url);
          url = nova;
        }
      } catch { /* tenta de novo */ }
      if (vivo.current) relogio = setTimeout(buscar, 600);
    };
    buscar();
    return () => { vivo.current = false; clearTimeout(relogio); if (url) URL.revokeObjectURL(url); };
  }, []);

  const agir = (corpo) => api('/instagram/entrada/acao', { method: 'POST', body: corpo }).catch((e) => aoErro(e.message));
  const clicar = (e) => {
    const c = e.currentTarget.getBoundingClientRect();
    agir({ tipo: 'clique', x: (e.clientX - c.left) / c.width, y: (e.clientY - c.top) / c.height });
  };
  const escrever = async (e) => { e.preventDefault(); if (!texto) return; const v = texto; setTexto(''); await agir({ tipo: 'texto', texto: v }); };

  return (
    <div className="ig-entrar-tela">
      <b>{t('instagram.entrar.telaTitulo')}</b>
      <p className="suave pequeno">{t('instagram.entrar.telaExplica')}</p>
      {foto ? <img src={foto} alt={t('instagram.entrar.telaAlt')} onClick={clicar} draggable={false} /> : <div className="carregando" />}
      <form className="ig-entrar-digitar" onSubmit={escrever} autoComplete="off">
        <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder={t('instagram.entrar.digitar')} aria-label={t('instagram.entrar.digitar')} autoCapitalize="none" spellCheck={false} />
        <button type="submit" className="btn btn-ouro btn-pequeno" disabled={!texto}>{t('instagram.entrar.enviar')}</button>
      </form>
      <div className="acoes-linha">
        <button type="button" className="btn btn-pequeno" onClick={() => agir({ tipo: 'tecla', tecla: 'Enter' })}><CornerDownLeft size={13} /> {t('instagram.entrar.confirmar')}</button>
        <button type="button" className="btn btn-pequeno" onClick={() => agir({ tipo: 'tecla', tecla: 'Backspace' })}><Delete size={13} /> {t('instagram.entrar.apagar')}</button>
        <button type="button" className="btn btn-pequeno" onClick={() => agir({ tipo: 'rolar', dy: 400 })}><ArrowDown size={13} /> {t('instagram.entrar.descer')}</button>
        <button type="button" className="btn btn-pequeno" onClick={() => agir({ tipo: 'rolar', dy: -400 })}><ArrowUp size={13} /> {t('instagram.entrar.subir')}</button>
        <button type="button" className="btn btn-pequeno btn-perigo-leve" onClick={cancelar}><X size={13} /> {t('instagram.entrar.cancelar')}</button>
      </div>
    </div>
  );
}
