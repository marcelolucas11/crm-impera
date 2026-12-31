// Aba Instagram: Direct (como o WhatsApp, com a Alice), Comentários, Desempenho, Relatórios da IA, Conectar e Ajustes.
// Cada parte aparece só para quem tem a permissão dela (o servidor confere de novo). Com mais de um Instagram conectado, o
// seletor do topo escolhe o perfil (ou todos juntos) e vale para todas as abas.
import { Component, useCallback, useEffect, useState } from 'react';
import { MessageCircle, MessagesSquare, BarChart3, FileText, Settings, LogIn, Camera as IconeInstagram } from 'lucide-react';
import { api } from '../../api.js';
import { useT } from '../../i18n/index.jsx';
import { useEvento } from '../../tempoReal.js';
import { pode } from '../../permissoes.js';
import { rota } from '../../base.js';
import { ProvedorAvisos, Vazio } from '../disparos/comum.jsx';
import Direct from './Direct.jsx';
import Comentarios from './Comentarios.jsx';
import Desempenho from './Desempenho.jsx';
import Relatorios from './Relatorios.jsx';
import Ajustes from './Ajustes.jsx';
import Conectar from './Conectar.jsx';
import '../disparos/disparos.css';
import '../estatisticas/estatisticas.css';
import './instagram.css';

const ler = (k, padrao) => { try { return localStorage.getItem(k) || padrao; } catch { return padrao; } };
const gravar = (k, v) => { try { localStorage.setItem(k, v); } catch { /* sem armazenamento */ } };

export default function InstagramPagina(props) {
  return <ProvedorAvisos><Conteudo {...props} /></ProvedorAvisos>;
}

// Se uma parte da tela do Instagram quebrar, só ela mostra o aviso (o resto do CRM continua)
class Protecao extends Component {
  constructor(props) { super(props); this.state = { erro: null }; }
  static getDerivedStateFromError(erro) { return { erro }; }
  componentDidCatch(erro) { console.error('[instagram] tela:', erro); }
  componentDidUpdate(anteriores) { if (anteriores.chave !== this.props.chave && this.state.erro) this.setState({ erro: null }); }
  render() {
    if (!this.state.erro) return this.props.children;
    const { t } = this.props;
    return (
      <div className="pagina">
        <div className="cartao-secao ig-erro-tela">
          <b>{t('instagram.erroTela.titulo')}</b>
          <p className="suave">{t('instagram.erroTela.texto')}</p>
          <code>{String(this.state.erro?.message || this.state.erro).slice(0, 200)}</code>
          <button type="button" className="btn btn-ouro" onClick={() => this.setState({ erro: null })}>{t('instagram.erroTela.tentar')}</button>
        </div>
      </div>
    );
  }
}

function SeletorPerfil({ perfis, perfil, escolher, t }) {
  const [semFoto, setSemFoto] = useState({});
  return (
    <div className="ig-seletor-perfil" role="radiogroup" aria-label={t('instagram.perfis.seletor')}>
      <button type="button" role="radio" aria-checked={!perfil} className={!perfil ? 'ativo' : ''} onClick={() => escolher('')}>{t('instagram.perfis.todos')}</button>
      {perfis.map((p) => {
        const ativo = perfil === String(p.id);
        return (
          <button key={p.id} type="button" role="radio" aria-checked={ativo} className={ativo ? 'ativo' : ''} title={p.nome || ''} onClick={() => escolher(String(p.id))}>
            {p.foto && !semFoto[p.id]
              ? <img src={rota(`/api/instagram/perfis/${p.id}/foto`)} alt="" onError={() => setSemFoto((s) => ({ ...s, [p.id]: true }))} />
              : <IconeInstagram size={14} />}
            @{p.username}
            {p.nao_lidas > 0 && <span className="ig-bolinha">{p.nao_lidas}</span>}
          </button>
        );
      })}
    </div>
  );
}

function Conteudo({ user, stages, users, horas, aoMudarAlgo, setErro, aoAbrirConversa }) {
  const t = useT();
  const [estado, setEstado] = useState(null);
  const admin = user.role === 'admin';

  const abas = [
    pode(user, 'instagram') && { id: 'direct', icone: MessageCircle },
    pode(user, 'instagram_comentarios') && estado?.comentarios_ativo && { id: 'comentarios', icone: MessagesSquare },
    pode(user, 'instagram_desempenho') && { id: 'desempenho', icone: BarChart3 },
    pode(user, 'instagram_desempenho') && { id: 'relatorios', icone: FileText },
    admin && { id: 'conectar', icone: LogIn },
    admin && { id: 'ajustes', icone: Settings },
  ].filter(Boolean);
  const [aba, setAbaEstado] = useState(() => ler('crm.igAba', 'direct'));
  const semPerfis = estado && !estado.perfis.length;
  const abaAtual = abas.some((a) => a.id === aba) ? aba : abas[0]?.id;
  const setAba = (a) => { setAbaEstado(a); gravar('crm.igAba', a); };
  // Perfil escolhido no topo ('' = todos). Se ele sair do CRM, volta para todos.
  const [escolhido, setEscolhido] = useState(() => ler('crm.igPerfil', ''));
  const perfil = estado?.perfis.length > 1 && estado.perfis.some((p) => String(p.id) === escolhido) ? escolhido : '';
  const escolherPerfil = (p) => { setEscolhido(p); gravar('crm.igPerfil', p); };
  // Sem nenhum perfil ainda, o administrador só tem o que fazer em Conectar (e Ajustes)
  useEffect(() => { if (semPerfis && admin && aba !== 'ajustes') setAbaEstado('conectar'); }, [semPerfis, admin, aba]);

  const carregar = useCallback(() => api('/instagram/estado').then(setEstado).catch((e) => setErro?.(e.message)), [setErro]);
  useEffect(() => { carregar(); }, [carregar]);
  useEvento('instagram', (d) => { if (d?.perfis || d?.comentarios || d?.conversas || d?.nova || d?.reconectou) carregar(); });

  // "Abrir conversa" vindo de outra tela (ficha do lead, aviso da Alice, assistente pessoal)
  useEffect(() => {
    const ir = () => { if (window.__igAbrir) setAba('direct'); };
    ir();
    window.addEventListener('ig-abrir', ir);
    return () => window.removeEventListener('ig-abrir', ir);
  }, []);

  if (!estado) return <div className="tela-cheia"><div className="carregando" /></div>;

  const doPerfil = estado.perfis.find((p) => String(p.id) === perfil);
  const naoLidas = (doPerfil || estado).nao_lidas;
  // Desempenho, Comentários e Relatórios vêm da Meta: sem o token (e sem números já guardados) não há o que mostrar
  const semNumeros = ['comentarios', 'desempenho', 'relatorios'].includes(abaAtual) && !(doPerfil ? [doPerfil] : estado.perfis).some((p) => p.estatisticas || p.sync_conta_em);
  return (
    <div className="ig-pagina">
      <div className="ig-subtopo">
        <h1 className="ig-titulo">{t('instagram.titulo')}</h1>
        <div className="segmentado" role="tablist" aria-label={t('instagram.titulo')}>
          {abas.map((a) => (
            <button key={a.id} role="tab" aria-selected={abaAtual === a.id} className={abaAtual === a.id ? 'ativo' : ''} onClick={() => setAba(a.id)}>
              <a.icone size={14} /> {t(`instagram.aba.${a.id}`)}
              {a.id === 'direct' && naoLidas > 0 && <span className="ig-bolinha">{naoLidas}</span>}
              {a.id === 'comentarios' && estado.comentarios > 0 && <span className="ig-bolinha">{estado.comentarios}</span>}
            </button>
          ))}
        </div>
        <span className="espaco" />
        {estado.perfis.length > 1
          ? <SeletorPerfil perfis={estado.perfis} perfil={perfil} escolher={escolherPerfil} t={t} />
          : <span className="ig-perfis-mini">{estado.perfis.map((p) => <span key={p.id} className="tag" title={p.nome || ''}><IconeInstagram size={11} /> @{p.username}</span>)}</span>}
      </div>

      {semPerfis && !admin ? (
        <div className="pagina">
          <div className="dp-vazio">
            <IconeInstagram size={34} strokeWidth={1.4} />
            <b>{t('instagram.semPerfis.titulo')}</b>
            <span>{t('instagram.semPerfis.texto')}</span>
          </div>
        </div>
      ) : semNumeros ? (
        <div className="pagina">
          {doPerfil
            ? <Vazio titulo={t('instagram.semNumeros.tituloPerfil', { perfil: doPerfil.username })}>{t('instagram.semNumeros.doPerfil')}</Vazio>
            : <Vazio titulo={t('instagram.semNumeros.titulo')}>{t(admin ? 'instagram.semNumeros.admin' : 'instagram.semNumeros.membro')}</Vazio>}
        </div>
      ) : (
        <Protecao chave={abaAtual} t={t}>
          {abaAtual === 'direct' && <Direct user={user} stages={stages} users={users} horas={horas} perfis={estado.perfis} perfil={perfil} aoMudarAlgo={() => { carregar(); aoMudarAlgo?.(); }} aoAbrirConversa={aoAbrirConversa} />}
          {abaAtual === 'comentarios' && <Comentarios user={user} perfis={estado.perfis} perfil={perfil} />}
          {abaAtual === 'desempenho' && <Desempenho perfil={perfil} />}
          {abaAtual === 'relatorios' && <Relatorios perfis={estado.perfis} perfil={perfil} modelos={estado.modelos} modeloPadrao={estado.relatorio_modelo} />}
          {abaAtual === 'conectar' && <Conectar perfil={perfil} aoMudar={carregar} irParaDirect={() => setAba('direct')} />}
          {abaAtual === 'ajustes' && <Ajustes key={perfil} temPerfis={!semPerfis} perfil={doPerfil} varios={estado.perfis.length > 1} aoMudar={carregar} />}
        </Protecao>
      )}
    </div>
  );
}
