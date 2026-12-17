import { lazy, Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { api, definirAoDeslogar } from './api.js';
import { definirAmbienteDaAba } from './base.js';
import FaixaAmbiente from './components/ambientes/FaixaAmbiente.jsx';
import { useEvento, encerrarTempoReal, useAtualizacaoPeriodica } from './tempoReal.js';
import Login from './components/Login.jsx';
import Topo from './components/Topo.jsx';
import KanbanPagina from './components/KanbanPagina.jsx';
import WhatsAppPagina from './components/WhatsAppPagina.jsx';
import ChamadaRecebida from './components/ChamadaRecebida.jsx';
import AvisoPassagem from './components/ia/AvisoPassagem.jsx';
import AvisoInstagram from './components/instagram/AvisoInstagram.jsx';
import { renovarInscricao } from './pwa.js';
import { entradaDeJanelaFechada } from './voltar.js';

// Telas menos usadas são baixadas só quando alguém abre: o CRM abre mais rápido e o navegador processa menos código
const Estatisticas = lazy(() => import('./components/Estatisticas.jsx'));
const DisparosPagina = lazy(() => import('./components/disparos/DisparosPagina.jsx'));
const Equipe = lazy(() => import('./components/Equipe.jsx'));
const IaPagina = lazy(() => import('./components/ia/IaPagina.jsx'));
const InstagramPagina = lazy(() => import('./components/instagram/InstagramPagina.jsx'));
import { pode, podeVer, primeiraPagina } from './permissoes.js';

const PAGINAS = new Set(['kanban', 'whatsapp', 'instagram', 'disparos', 'ia', 'estatisticas', 'equipe']);
const paginaInicial = (user) => {
  const p = window.location.hash.replace('#', '').split('/')[0];
  return PAGINAS.has(p) && podeVer(user, p) ? p : primeiraPagina(user);
};

export default function App() {
  const [user, setUser] = useState(undefined); // undefined = carregando, null = deslogado
  // Ambiente aberto nesta aba: { ativo: { id, nome, ... }, meu, proprio, lista: [...] } (null em banco antigo)
  const [ambiente, setAmbiente] = useState(null);

  const carregarEu = useCallback(() => api('/auth/me').then((d) => {
    // O servidor diz em qual ambiente a aba ficou (se o pedido não era permitido, volta para o da pessoa)
    definirAmbienteDaAba(d.ambiente?.ativo?.id || null);
    setAmbiente(d.ambiente || null);
    setUser(d.user);
  }), []);

  useEffect(() => {
    definirAoDeslogar(() => { encerrarTempoReal(); setUser(null); });
    carregarEu().catch(() => setUser(null));
  }, [carregarEu]);

  const sair = () => { encerrarTempoReal(); definirAmbienteDaAba(null); setUser(null); setAmbiente(null); };
  if (user === undefined) return <div className="tela-cheia"><div className="carregando" /></div>;
  if (!user) return <Login aoEntrar={(u) => { setUser(u); carregarEu().catch(() => {}); }} />;
  return <Sistema key={ambiente?.ativo?.id || 0} user={user} ambiente={ambiente} aoMudarUser={setUser} aoSair={sair} />;
}

// Estrutura comum: barra do topo com as abas + a tela escolhida (tudo dentro do CRM, sem abrir abas no navegador)
function Sistema({ user, ambiente, aoMudarUser, aoSair }) {
  const [pagina, setPaginaEstado] = useState(() => paginaInicial(user));
  const [stages, setStages] = useState([]);
  const [users, setUsers] = useState([]);
  const [resumo, setResumo] = useState(null);
  const [erro, setErro] = useState('');
  const [pedidoDisparo, setPedidoDisparo] = useState(null);

  const paginaRef = useRef(pagina);
  paginaRef.current = pagina;
  const setPagina = (p) => {
    // Tela sem permissão (link antigo, permissão retirada): vai para a primeira liberada
    const destino = podeVer(user, p) ? p : primeiraPagina(user);
    const endereco = `${window.location.pathname}#${destino}`;
    if (destino === paginaRef.current) {
      window.history.replaceState(window.history.state, '', endereco);
    } else if (window.history.state?.crmCamada) {
      // Havia uma ficha ou lista por cima: a tela nova ocupa a entrada dela no histórico
      window.history.replaceState(null, '', endereco);
    } else {
      window.history.pushState(null, '', endereco);
    }
    paginaRef.current = destino;
    setPaginaEstado(destino);
  };

  // Botão voltar/avançar do navegador (e endereço digitado): mostra a tela do endereço. O #kanban/reuniao/ID é lido
  // pelo kanban, que também escuta a mudança; aqui só se escolhe a tela.
  useEffect(() => {
    const seguirEndereco = () => setPaginaEstado(paginaInicial(user));
    // Um "voltar" entre telas dispara popstate e hashchange: só o popstate pula a entrada morta (senão voltaria duas)
    const aoVoltar = () => { if (entradaDeJanelaFechada()) window.history.back(); else seguirEndereco(); };
    window.addEventListener('popstate', aoVoltar);
    window.addEventListener('hashchange', seguirEndereco);
    return () => {
      window.removeEventListener('popstate', aoVoltar);
      window.removeEventListener('hashchange', seguirEndereco);
    };
  }, [user]);

  const carregarEtapas = useCallback(() => api('/stages').then((d) => setStages(d.stages)).catch((e) => setErro(e.message)), []);
  const carregarResumo = useCallback(() => api('/followup/resumo').then(setResumo).catch(() => {}), []);
  const carregarUsuarios = useCallback(() => api('/users').then((d) => setUsers(d.users)).catch(() => {}), []);

  useEffect(() => {
    carregarEtapas();
    carregarUsuarios();
    carregarResumo();
  }, [carregarEtapas, carregarResumo, carregarUsuarios]);
  // O tempo real já avisa das mensagens novas; esta conferência é só a rede de segurança (e para o follow-up que vence
  // com o tempo): a cada 2 min com o tempo real de pé, 30 s se ele cair, nada com a aba escondida
  useAtualizacaoPeriodica(carregarResumo, { semTempoReal: 30000, comTempoReal: 120000 });

  // Mensagem nova: atualiza o contador da aba WhatsApp (no máximo a cada 3 s, mesmo com muitas mensagens chegando)
  const resumoAgendado = useRef(null);
  const ultimoResumo = useRef(0);
  useEvento('whatsapp', (d) => {
    if (!d?.chat && !d?.reconectou) return;
    if (resumoAgendado.current) return;
    const espera = Math.max(0, 3000 - (Date.now() - ultimoResumo.current));
    resumoAgendado.current = setTimeout(() => {
      resumoAgendado.current = null;
      ultimoResumo.current = Date.now();
      carregarResumo();
    }, espera);
  });
  useEffect(() => () => clearTimeout(resumoAgendado.current), []);

  // Abre uma conversa: WhatsApp (chamada recebida, aviso da IA, lista da tela IA) ou Instagram (chave ig:<id>)
  const abrirConversa = useCallback((chave) => {
    if (String(chave || '').startsWith('ig:')) {
      window.__igAbrir = Number(String(chave).slice(3));
      setPagina('instagram');
      setTimeout(() => window.dispatchEvent(new CustomEvent('ig-abrir', { detail: window.__igAbrir })), 50);
      return;
    }
    window.__waAbrir = chave;
    setPagina('whatsapp');
    setTimeout(() => window.dispatchEvent(new CustomEvent('wa-abrir', { detail: chave })), 50);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // App no celular: confere a inscrição das notificações deste aparelho ao entrar (renova se o servidor perdeu)
  useEffect(() => { renovarInscricao(); }, []);

  // Toque numa notificação com o CRM aberto: vai para o kanban e abre a lista de reuniões com a ficha do lead
  useEffect(() => {
    const ouvir = (e) => {
      const leadId = Number(e.detail?.lead_id) || null;
      if (!podeVer(user, 'kanban')) return;
      window.__crmReuniao = leadId || 0;
      setPagina('kanban');
      setTimeout(() => window.dispatchEvent(new CustomEvent('crm-abrir-reuniao')), 60);
    };
    window.addEventListener('crm-notificacao', ouvir);
    return () => window.removeEventListener('crm-notificacao', ouvir);
  }, [user]); // eslint-disable-line react-hooks/exhaustive-deps

  // Outras telas (ficha do lead no kanban) pedem para abrir uma conversa
  useEffect(() => {
    const ouvir = (e) => abrirConversa(e.detail);
    window.addEventListener('crm-abrir-conversa', ouvir);
    return () => window.removeEventListener('crm-abrir-conversa', ouvir);
  }, [abrirConversa]);

  const sair = async () => {
    await api('/auth/logout', { method: 'POST' }).catch(() => {});
    aoSair();
  };

  const comum = { user, ambiente, stages, users, horas: resumo?.horas || 24, carregarEtapas, aoMudarAlgo: carregarResumo, setErro };
  // Público criado no kanban → abre Disparos com ele já escolhido
  const usarPublico = (lista) => { setPedidoDisparo(lista); setPagina('disparos'); };
  // Minha foto mudou (seção Minha conta): atualiza o topo e a lista da equipe (fotos nos cartões)
  const aoMudarMinhaFoto = (u) => { aoMudarUser({ ...user, foto: u.foto }); carregarUsuarios(); };

  return (
    <div className="app">
      <Topo user={user} ambiente={ambiente} pagina={pagina} setPagina={setPagina} resumo={resumo} sair={sair} />
      <FaixaAmbiente ambiente={ambiente} />
      {erro && <div className="faixa-erro" onClick={() => setErro('')}>{erro} <span>×</span></div>}
      {pagina === 'kanban' && <KanbanPagina {...comum} usarPublico={usarPublico} />}
      {pagina === 'whatsapp' && <WhatsAppPagina {...comum} />}
      <Suspense fallback={<div className="tela-cheia"><div className="carregando" /></div>}>
        {pagina === 'instagram' && <InstagramPagina {...comum} aoAbrirConversa={abrirConversa} />}
        {pagina === 'disparos' && <DisparosPagina pedidoLista={pedidoDisparo} aoConsumirPedido={() => setPedidoDisparo(null)} />}
        {pagina === 'ia' && <IaPagina user={user} ambiente={ambiente} aoAbrirConversa={abrirConversa} />}
        {pagina === 'estatisticas' && <Estatisticas {...comum} ambiente={ambiente} />}
        {pagina === 'equipe' && <Equipe user={user} ambiente={ambiente} aoMudarMinhaFoto={aoMudarMinhaFoto} aoMudarUsuarios={(lista) => {
          setUsers(lista);
          const eu = lista.find((u) => u.id === user.id);
          if (eu && eu.foto !== user.foto) aoMudarUser({ ...user, foto: eu.foto });
        }} />}
      </Suspense>
      {podeVer(user, 'whatsapp') && <ChamadaRecebida aoAbrirConversa={abrirConversa} />}
      <AvisoPassagem aoAbrir={abrirConversa} />
      {pode(user, 'instagram') && <AvisoInstagram aoAbrir={abrirConversa} />}
    </div>
  );
}
