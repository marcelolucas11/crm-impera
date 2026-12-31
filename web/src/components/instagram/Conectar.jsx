// Aba Conectar (só administrador), o único lugar da conexão do Instagram:
//  - @ e senha → o CRM entra no Instagram pela VPS, cria o perfil e liga o Direct sozinho. Se o Instagram pedir código ou
//    confirmação, a página dele aparece aqui (retratos + cliques e texto enviados para a VPS);
//  - perfis conectados: situação, Alice, atualizar e desconectar;
//  - estatísticas (opcional): um token da Meta.
import { useCallback, useEffect, useState } from 'react';
import {
  LogIn, ShieldAlert, X, ArrowDown, ArrowUp, Delete, CornerDownLeft, Bot, RefreshCw, Unplug, Plus, BarChart3, History, MessageCircle, Camera as IconeInstagram,
} from 'lucide-react';
import { api } from '../../api.js';
import { rota } from '../../base.js';
import { useT } from '../../i18n/index.jsx';
import { useEvento } from '../../tempoReal.js';
import { tempoDesde, dataHora } from '../../utils.js';
import { CampoSecreto } from '../Segredo.jsx';
import { Interruptor, useAviso } from '../disparos/comum.jsx';
import { numero } from './comum.jsx';

const ANDANDO = ['preparando', 'abrindo', 'entrando', 'conectando', 'tela'];

export default function Conectar({ perfil, aoMudar, irParaDirect }) {
  const t = useT();
  const aviso = useAviso();
  const [d, setD] = useState(null);
  const [erro, setErro] = useState('');
  const [conta, setConta] = useState(null); // @ no formulário; null = formulário fechado (quando já há perfil)
  const [ocupado, setOcupado] = useState('');

  const carregar = useCallback(() => api('/instagram/conexao').then(setD).catch((e) => setErro(e.message)), []);
  useEffect(() => { carregar(); }, [carregar]);
  useEvento('instagram', (x) => { if (x?.login || x?.perfis || x?.erro) carregar(); });
  const fase = d?.entrada.fase;
  const andando = ANDANDO.includes(fase);
  useEffect(() => {
    if (!andando) return undefined;
    const r = setInterval(carregar, 3000);
    return () => clearInterval(r);
  }, [andando, carregar]);
  // Terminou de entrar: fecha o formulário e mostra o perfil
  useEffect(() => { if (fase === 'pronto') { setConta(null); aoMudar(); } }, [fase]); // eslint-disable-line react-hooks/exhaustive-deps

  const executar = async (chave, fn, ok) => {
    setOcupado(chave);
    try {
      const r = await fn();
      if (ok) aviso(typeof ok === 'function' ? ok(r) : ok);
      await carregar();
      aoMudar();
      return true;
    } catch (e) { aviso(e.message, 'erro'); return false; } finally { setOcupado(''); }
  };

  if (!d) return <div className="pagina ig-aba">{erro ? <div className="erro">{erro}</div> : <div className="carregando" />}</div>;
  const formulario = conta !== null || !d.perfis.length || andando || fase === 'erro' || fase === 'ocupado';

  return (
    <div className="pagina ig-aba ig-conectar">
      {d.perfis.filter((p) => !perfil || String(p.id) === perfil).map((p) => (
        <Perfil key={p.id} p={p} comToken={d.estatisticas.ligado} ocupado={ocupado} executar={executar} irParaDirect={irParaDirect} entrarDeNovo={() => setConta(p.username)} />
      ))}

      {formulario ? (
        <section className="cartao-secao ig-entrar">
          <h2><LogIn size={18} /> {t('instagram.entrar.titulo')}</h2>
          {fase === 'erro' && <div className="erro">{d.entrada.erro}<br />{t('instagram.entrar.naoInsista')}</div>}
          {fase === 'ocupado' ? <p>{t('instagram.entrar.ocupado')}</p>
            : fase === 'tela' ? <TelaInstagram cancelar={() => executar('cancelar', () => api('/instagram/entrada', { method: 'DELETE' }))} />
              : andando ? (
                <div className="ig-entrar-espera" role="status">
                  <div className="carregando" />
                  <span>{t(`instagram.entrar.fase.${fase}`)}</span>
                  {fase !== 'conectando' && <button type="button" className="btn btn-pequeno" onClick={() => executar('cancelar', () => api('/instagram/entrada', { method: 'DELETE' }))}>{t('instagram.entrar.cancelar')}</button>}
                </div>
              ) : <Formulario key={conta} conta={conta || ''} executar={executar} ocupado={ocupado} fechar={d.perfis.length ? () => setConta(null) : null} aoConectar={() => setConta(null)} />}
        </section>
      ) : (
        <button type="button" className="btn ig-botao-sozinho" onClick={() => setConta('')}><Plus size={15} /> {t('instagram.entrar.outro')}</button>
      )}

      <Estatisticas e={d.estatisticas} executar={executar} ocupado={ocupado} />

      {d.registro.length > 0 && (
        <details className="tabela-dados">
          <summary>{t('instagram.entrar.registro')}</summary>
          <table className="tabela">
            <tbody>
              {d.registro.map((r) => (
                <tr key={r.id} className={r.tipo === 'erro' ? 'ig-linha-erro' : ''}>
                  <td className="ig-quando">{dataHora(r.criado_em)}</td>
                  <td>{r.username ? `@${r.username}` : '—'}</td>
                  <td>{r.detalhe}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </details>
      )}
    </div>
  );
}

function Formulario({ conta, executar, ocupado, fechar, aoConectar }) {
  const t = useT();
  const [usuario, setUsuario] = useState(conta);
  const [senha, setSenha] = useState('');
  const [cookies, setCookies] = useState('');
  const entrar = (e) => {
    e.preventDefault();
    const corpo = { usuario, senha };
    setSenha('');
    executar('entrar', () => api('/instagram/entrada', { method: 'POST', body: corpo }));
  };
  const usarCookies = async (e) => {
    e.preventDefault();
    const corpo = { cookies };
    setCookies('');
    if (await executar('cookies', () => api('/instagram/entrada/cookies', { method: 'POST', body: corpo }))) aoConectar();
  };
  return (
    <>
      <form onSubmit={entrar} autoComplete="off">
        <p className="suave">{t('instagram.entrar.explica')}</p>
        <label>{t('instagram.entrar.usuario')}
          <input value={usuario} onChange={(e) => setUsuario(e.target.value)} autoCapitalize="none" spellCheck={false} placeholder="@" />
        </label>
        <label>{t('instagram.entrar.senha')}
          <input type="password" value={senha} onChange={(e) => setSenha(e.target.value)} autoComplete="off" />
        </label>
        <div className="acoes-linha ig-acoes-esq">
          <button type="submit" className="btn btn-ouro" disabled={!usuario.trim() || !senha || Boolean(ocupado)}><LogIn size={15} /> {t('instagram.entrar.botao')}</button>
          {fechar && <button type="button" className="btn" onClick={fechar}>{t('instagram.entrar.cancelar')}</button>}
        </div>
        <p className="suave pequeno">{t('instagram.entrar.senhaNota')}</p>
        <p className="ig-risco pequeno"><ShieldAlert size={13} /> {t('instagram.entrar.risco')}</p>
      </form>
      <details className="ig-plano-b">
        <summary>{t('instagram.entrar.planoB')}</summary>
        <form onSubmit={usarCookies} autoComplete="off">
          <p className="suave pequeno">{t('instagram.entrar.planoBExplica')}</p>
          <CampoSecreto value={cookies} onChange={(e) => setCookies(e.target.value)} placeholder={t('instagram.entrar.cookies')} />
          <button type="submit" className="btn btn-pequeno" disabled={!cookies.trim() || Boolean(ocupado)}>{ocupado === 'cookies' ? t('instagram.entrar.fase.conectando') : t('instagram.entrar.usarSessao')}</button>
        </form>
      </details>
    </>
  );
}

function FotoPerfil({ perfil }) {
  const [erro, setErro] = useState(false);
  return (
    <span className="ig-foto">
      {perfil.foto && !erro ? <img src={rota(`/api/instagram/perfis/${perfil.id}/foto`)} alt="" onError={() => setErro(true)} /> : <IconeInstagram size={22} />}
    </span>
  );
}

function Perfil({ p, comToken, ocupado, executar, irParaDirect, entrarDeNovo }) {
  const t = useT();
  const s = p.login;
  const parado = s.parado || !s.conectado;
  const situacao = parado ? t('instagram.perfil.parado')
    : s.pausado_ate ? t('instagram.perfil.pausado', { hora: dataHora(s.pausado_ate) })
      : s.historico_em ? t('instagram.perfil.direct', { quando: tempoDesde(s.ultima_busca_em) }) : t('instagram.perfil.importando');
  const h = s.historico;
  const historico = h.concluido_em ? t('instagram.perfil.historicoPronto', { dias: h.dias, n: numero(h.total) }) : t('instagram.perfil.historicoAndando', { dias: h.dias, feitas: numero(h.feitas), total: numero(h.total) });
  const estatisticas = p.sync_conta_em ? t('instagram.perfil.estatisticas', { quando: tempoDesde(p.sync_conta_em) })
    : p.estatisticas ? t('instagram.perfil.estatisticasBuscando')
      : comToken ? t('instagram.perfil.estatisticasSemPagina') : t('instagram.perfil.estatisticasDesligadas');
  const mudar = (body, ok) => executar(`perfil-${p.id}`, () => api(`/instagram/perfis/${p.id}`, { method: 'PATCH', body }), ok);
  const desconectar = () => {
    if (confirm(t('instagram.perfil.desconectarConfirma', { perfil: p.username }))) executar(`sair-${p.id}`, () => api(`/instagram/perfis/${p.id}`, { method: 'DELETE' }), t('instagram.perfil.desconectado'));
  };
  return (
    <section className="cartao-secao ig-perfil">
      <div className="ig-perfil-topo">
        <FotoPerfil perfil={p} />
        <div className="ig-perfil-nome">
          <b>@{p.username}</b>
          <small className="suave">{[p.nome, p.seguidores !== null && t('instagram.perfil.seguidores', { n: numero(p.seguidores) })].filter(Boolean).join(' · ')}</small>
        </div>
        <span className="espaco" />
        <Interruptor ligado={p.alice_ativa} disabled={ocupado === `perfil-${p.id}`} rotulo={<><Bot size={14} /> {t('instagram.perfil.alice')}</>}
          aoMudar={(v) => mudar({ alice_ativa: v }, t(v ? 'instagram.perfil.aliceLigada' : 'instagram.perfil.aliceDesligada', { perfil: p.username }))} />
      </div>
      <p className="ig-perfil-status">
        <span className={parado ? 'erro' : s.pausado_ate ? 'aviso' : 'ok'}><MessageCircle size={13} /> {situacao}</span>
        {!parado && s.historico_em && <span title={t('instagram.perfil.historicoDica')}><History size={13} /> {historico}</span>}
        <span><BarChart3 size={13} /> {estatisticas}</span>
      </p>
      {s.erro && <div className="erro pequeno">{s.erro}</div>}
      {s.pastas_falhando.map((x) => <p key={x} className="ig-risco pequeno"><ShieldAlert size={13} /> {t(`instagram.perfil.pastaFalhando.${x}`)}</p>)}
      {p.ultimo_erro && <div className="erro pequeno">{p.ultimo_erro} <small>({tempoDesde(p.ultimo_erro_em)})</small></div>}
      <div className="acoes-linha ig-acoes-esq">
        {parado
          ? <button type="button" className="btn btn-ouro btn-pequeno" onClick={entrarDeNovo}><LogIn size={13} /> {t('instagram.perfil.entrarDeNovo')}</button>
          : <button type="button" className="btn btn-ouro btn-pequeno" onClick={irParaDirect}><MessageCircle size={13} /> {t('instagram.perfil.abrirDirect')}</button>}
        <button type="button" className="btn btn-pequeno" disabled={parado || Boolean(ocupado)} onClick={() => executar(`sync-${p.id}`, () => api(`/instagram/perfis/${p.id}/sincronizar`, { method: 'POST' }), t('instagram.perfil.atualizando'))}>
          <RefreshCw size={13} /> {t('instagram.perfil.atualizar')}
        </button>
        <button type="button" className="btn btn-pequeno btn-perigo-leve" disabled={Boolean(ocupado)} onClick={desconectar}><Unplug size={13} /> {t('instagram.perfil.desconectar')}</button>
      </div>
      <label className="ig-utm">{t('instagram.perfil.utm')}
        <input defaultValue={p.config.utm_contem || ''} placeholder="instagram, ig"
          onBlur={(e) => e.target.value !== (p.config.utm_contem || '') && mudar({ config: { utm_contem: e.target.value } }, t('instagram.perfil.utmSalvo'))} />
      </label>
    </section>
  );
}

function Estatisticas({ e, executar, ocupado }) {
  const t = useT();
  const [token, setToken] = useState('');
  const salvar = (ev) => {
    ev.preventDefault();
    const corpo = { token };
    setToken('');
    executar('token', () => api('/instagram/token', { method: 'PUT', body: corpo }), (r) => t(r.ligados ? 'instagram.estatisticas.ligadas' : 'instagram.estatisticas.salvo', { n: r.ligados }));
  };
  const remover = () => { if (confirm(t('instagram.estatisticas.removerConfirma'))) executar('token', () => api('/instagram/token', { method: 'DELETE' }), t('instagram.estatisticas.removido')); };
  return (
    <details className="cartao-secao ig-estatisticas">
      <summary><BarChart3 size={16} /> <b>{t('instagram.estatisticas.titulo')}</b> <small className="suave">{e.ligado ? t('instagram.estatisticas.ligado', { conta: e.conta || 'Meta' }) : t('instagram.estatisticas.opcional')}</small></summary>
      <p className="suave pequeno">{t('instagram.estatisticas.explica')}</p>
      <form className="ig-linha-token" onSubmit={salvar} autoComplete="off">
        <CampoSecreto value={token} onChange={(ev) => setToken(ev.target.value)} placeholder={t(e.ligado ? 'instagram.estatisticas.trocar' : 'instagram.estatisticas.token')} />
        <button type="submit" className="btn btn-ouro" disabled={!token.trim() || Boolean(ocupado)}>{t('instagram.estatisticas.salvar')}</button>
      </form>
      {e.ligado && <button type="button" className="link-botao pequeno" onClick={remover}>{t('instagram.estatisticas.remover')}</button>}
    </details>
  );
}

function TelaInstagram({ cancelar }) {
  const t = useT();
  const aviso = useAviso();
  const [foto, setFoto] = useState(null);
  const [texto, setTexto] = useState('');

  useEffect(() => {
    let vivo = true;
    let url = null;
    let relogio;
    const buscar = async () => {
      try {
        const r = await fetch(rota('/api/instagram/entrada/tela'), { credentials: 'same-origin' });
        if (r.ok && vivo) {
          const nova = URL.createObjectURL(await r.blob());
          setFoto(nova);
          if (url) URL.revokeObjectURL(url);
          url = nova;
        }
      } catch { /* tenta de novo */ }
      if (vivo) relogio = setTimeout(buscar, 600);
    };
    buscar();
    return () => { vivo = false; clearTimeout(relogio); if (url) URL.revokeObjectURL(url); };
  }, []);

  const agir = (corpo) => api('/instagram/entrada/acao', { method: 'POST', body: corpo }).catch((e) => aviso(e.message, 'erro'));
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
