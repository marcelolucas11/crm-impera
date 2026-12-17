import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api.js';
import { useEvento, useAtualizacaoPeriodica, itensDoAviso } from '../tempoReal.js';
import { SlidersHorizontal, Eye, Plus, Columns3, BellRing, ArrowDownWideNarrow, SquareCheckBig, Bot, CalendarDays, Send } from 'lucide-react';
import Kanban, { ORDENS } from './Kanban.jsx';
import FundoLogo3D from './FundoLogo3D.jsx';
import CamposVisiveis from './CamposVisiveis.jsx';
import LeadPanel from './LeadPanel.jsx';
import NovoLead from './NovoLead.jsx';
import EditorEtapas from './EditorEtapas.jsx';
import PainelFiltros, { FILTROS_VAZIOS, aplicarFiltros, contarFiltros } from './Filtros.jsx';
import { ChipResponsavel, ChipWhatsApp } from './SeletoresRapidos.jsx';
import { BarraSelecao, CriarPublico } from './SelecaoKanban.jsx';
import ListaReunioes from './reunioes/ListaReunioes.jsx';
import { useT } from '../i18n/index.jsx';
import { contarSituacoes } from '../situacoes.js';

const ATUALIZAR_A_CADA_MS = 30000;
const CHAVE_FILTROS = 'crm.filtros.kanban';
const CHAVE_ORDEM = 'crm.ordem.kanban';
// WhatsApp escolhido na barra do kanban: é o número que manda mensagem pela conversa dentro do cartão
const CHAVE_WHATSAPP = 'crm.whatsapp.kanban';

// Endereço #kanban/reunioes ou #kanban/reuniao/<lead> (toque na notificação, atalho do app): abre a lista de reuniões
// e, com o id, a ficha do lead por cima. Também aceita o pedido deixado em window.__crmReuniao pela tela principal.
function pedidoDeReuniao() {
  const pendente = window.__crmReuniao;
  if (pendente !== undefined) {
    window.__crmReuniao = undefined;
    return { lista: true, lead: Number(pendente) || null };
  }
  const m = /^#kanban\/reuni(?:ao|oes)(?:\/(\d+))?/.exec(window.location.hash);
  if (!m) return null;
  window.history.replaceState(window.history.state, '', `${window.location.pathname}#kanban`);
  return { lista: true, lead: m[1] ? Number(m[1]) : null };
}

function lerFiltrosSalvos() {
  try {
    return { ...FILTROS_VAZIOS, ...JSON.parse(localStorage.getItem(CHAVE_FILTROS) || '{}') };
  } catch {
    return FILTROS_VAZIOS;
  }
}

export default function KanbanPagina({ user, stages, users, carregarEtapas, aoMudarAlgo, setErro, usarPublico }) {
  const [leads, setLeads] = useState([]);
  const [horas, setHoras] = useState(24);
  const [busca, setBusca] = useState('');
  const [filtros, setFiltrosEstado] = useState(lerFiltrosSalvos);
  const [mostrarFiltros, setMostrarFiltros] = useState(false);
  const [mostrarCampos, setMostrarCampos] = useState(false);
  const [ocultos, setOcultosEstado] = useState(() => { try { return JSON.parse(localStorage.getItem('crm.camposOcultos') || '[]'); } catch { return []; } });
  const setOcultos = (o) => { setOcultosEstado(o); try { localStorage.setItem('crm.camposOcultos', JSON.stringify(o)); } catch { /* sem armazenamento */ } };
  const [ordem, setOrdemEstado] = useState(() => {
    try { const o = localStorage.getItem(CHAVE_ORDEM); return ORDENS.some(([k]) => k === o) ? o : 'formulario'; } catch { return 'formulario'; }
  });
  const setOrdem = (o) => { setOrdemEstado(o); try { localStorage.setItem(CHAVE_ORDEM, o); } catch { /* sem armazenamento */ } };
  const [aberto, setAberto] = useState(null);
  const t = useT();
  // Lista rápida de reuniões (botão "Reuniões"): a ficha aberta a partir dela fica por cima da lista
  const [reunioesAbertas, setReunioesAbertas] = useState(false);
  useEffect(() => {
    const atender = () => {
      const p = pedidoDeReuniao();
      if (!p) return;
      setReunioesAbertas(true);
      if (p.lead) setAberto(p.lead);
    };
    atender();
    window.addEventListener('crm-abrir-reuniao', atender);
    window.addEventListener('hashchange', atender);
    return () => {
      window.removeEventListener('crm-abrir-reuniao', atender);
      window.removeEventListener('hashchange', atender);
    };
  }, []);
  const [criando, setCriando] = useState(false);
  const [editandoEtapas, setEditandoEtapas] = useState(false);
  const buscaRef = useRef(busca);
  buscaRef.current = busca;

  // WhatsApp que manda mensagem pelo cartão ('' = automático: o último número usado com o lead)
  const [numeros, setNumeros] = useState([]);
  const [numeroWa, setNumeroWaEstado] = useState(() => { try { return localStorage.getItem(CHAVE_WHATSAPP) || ''; } catch { return ''; } });
  const setNumeroWa = (v) => { setNumeroWaEstado(v); try { localStorage.setItem(CHAVE_WHATSAPP, v); } catch { /* sem armazenamento */ } };
  const carregarNumeros = useCallback(() => api('/whatsapp/numeros').then((d) => setNumeros(d.numeros)).catch(() => {}), []);
  useEffect(() => { carregarNumeros(); }, [carregarNumeros]);
  useEvento('whatsapp', (d) => { if (d?.numeros || d?.reconectou) carregarNumeros(); });

  // Seleção em massa: null = desligada; Set de ids = ligada (clicar no cartão marca/desmarca)
  const [selecionados, setSelecionados] = useState(null);
  const [criandoPublico, setCriandoPublico] = useState(false);
  const [emMassa, setEmMassa] = useState(false);
  const [avisoMassa, setAvisoMassa] = useState('');

  const setFiltros = (f) => {
    setFiltrosEstado(f);
    try { localStorage.setItem(CHAVE_FILTROS, JSON.stringify(f)); } catch { /* sem armazenamento */ }
  };

  // Colunas finais em que a pessoa pediu "Ver antigos" (vale até sair do kanban)
  const antigosRef = useRef([]);
  const [antigosFora, setAntigosFora] = useState({});
  const cacheLeads = useRef(new Map());
  const carregarLeads = useCallback(async () => {
    const params = new URLSearchParams();
    if (buscaRef.current.trim()) params.set('q', buscaRef.current.trim());
    if (antigosRef.current.length) params.set('antigos', antigosRef.current.join(','));
    try {
      const d = await api(`/leads?${params}`);
      // Reaproveita o objeto de cada lead que não mudou: os cartões iguais não são redesenhados
      setLeads((antes) => {
        const mapa = cacheLeads.current;
        const novo = new Map();
        const lista = d.leads.map((l) => {
          const json = JSON.stringify(l);
          const velho = mapa.get(l.id);
          const obj = velho && velho.json === json ? velho.obj : l;
          novo.set(l.id, { json, obj });
          return obj;
        });
        cacheLeads.current = novo;
        const igual = antes.length === lista.length && antes.every((x, i) => x === lista[i]);
        return igual ? antes : lista;
      });
      setHoras(d.followup_horas);
      // Quantos leads antigos de Fechado/Perdido ficaram de fora em cada coluna (a busca já procura em todos)
      const fora = {};
      if (!buscaRef.current.trim()) {
        for (const [id, total] of Object.entries(d.totais || {})) {
          const vieram = d.leads.filter((l) => l.stage_id === Number(id)).length;
          if (total > vieram) fora[id] = { n: total - vieram, total };
        }
      }
      setAntigosFora((antes) => (JSON.stringify(antes) === JSON.stringify(fora) ? antes : fora));
    } catch (e) {
      setErro(e.message);
    }
  }, [setErro]);

  useEffect(() => {
    const t = setTimeout(carregarLeads, 250);
    return () => clearTimeout(t);
  }, [busca, carregarLeads]);

  // Rede de segurança: o tempo real já avisa as mudanças (a cada 3 min com ele de pé, 30 s se ele cair)
  useAtualizacaoPeriodica(carregarLeads, { semTempoReal: ATUALIZAR_A_CADA_MS, comTempoReal: 180000 });

  // Mensagem nova no WhatsApp: atualiza os cartões (contador de mensagens), no máximo a cada 3 s
  const ultimaAtualizacao = useRef(0);
  const agendada = useRef(null);
  const pendente = useRef(false);
  useEvento('whatsapp', (d) => {
    if (!d?.chat && !d?.historico && !d?.reconectou) return;
    // Mensagem de grupo nunca é de lead: não mexe no kanban (grupos movimentados recarregavam tudo a cada 3 s)
    if (!d?.historico && !d?.reconectou && itensDoAviso(d).every((x) => !x?.chat || String(x.chat).endsWith('@g.us'))) return;
    // Aba escondida: recarrega uma vez só, quando a pessoa voltar
    if (document.hidden) { pendente.current = true; return; }
    if (agendada.current) return;
    const espera = Math.max(0, 3000 - (Date.now() - ultimaAtualizacao.current));
    agendada.current = setTimeout(() => {
      agendada.current = null;
      ultimaAtualizacao.current = Date.now();
      carregarLeads();
    }, espera);
  });
  useEffect(() => () => clearTimeout(agendada.current), []);
  useEffect(() => {
    const aoVoltar = () => { if (!document.hidden && pendente.current) { pendente.current = false; carregarLeads(); } };
    document.addEventListener('visibilitychange', aoVoltar);
    return () => document.removeEventListener('visibilitychange', aoVoltar);
  }, [carregarLeads]);
  // O organizador por IA moveu leads (ou alguém desfez): recarrega o kanban
  useEvento('organizador', (d) => { if (d?.varredura || d?.movidos) carregarLeads(); });

  const visiveis = useMemo(() => aplicarFiltros(leads, filtros, user), [leads, filtros, user]);
  const { atrasados, aguardando, nuncaContatado: nuncaContatados, fechando, semResposta, iaChamou, aguardandoLead } = useMemo(() => contarSituacoes(leads), [leads]);
  // Reuniões que ainda vão acontecer hoje (para o número no botão "Reuniões")
  const reunioesHoje = useMemo(() => {
    const hoje = new Date().toDateString();
    return leads.filter((l) => l.next_meeting_at && new Date(l.next_meeting_at).toDateString() === hoje).length;
  }, [leads]);
  const qtdFiltros = contarFiltros(filtros);

  // Quantos leads de cada responsável (para a lista do chip "Responsável")
  const porResponsavel = useMemo(() => {
    const c = { todos: leads.length, ninguem: 0 };
    for (const l of leads) {
      if (!l.owner_id) c.ninguem++;
      else c[String(l.owner_id)] = (c[String(l.owner_id)] || 0) + 1;
    }
    return c;
  }, [leads]);

  // A seleção fica só com o que está visível (mudar filtro/busca tira da seleção quem sumiu da tela)
  useEffect(() => {
    if (!selecionados?.size) return;
    const ids = new Set(visiveis.map((l) => l.id));
    if ([...selecionados].some((id) => !ids.has(id))) setSelecionados(new Set([...selecionados].filter((id) => ids.has(id))));
  }, [visiveis]); // eslint-disable-line react-hooks/exhaustive-deps

  const alternarSelecao = (id) => setSelecionados((atual) => {
    const s = new Set(atual || []);
    if (s.has(id)) s.delete(id); else s.add(id);
    return s;
  });
  const marcarVarios = (ids, marcar) => setSelecionados((atual) => {
    const s = new Set(atual || []);
    ids.forEach((id) => (marcar ? s.add(id) : s.delete(id)));
    return s;
  });
  const sairDaSelecao = useCallback(() => { setSelecionados(null); setAvisoMassa(''); }, []);
  const leadsSelecionados = useMemo(() => (selecionados ? leads.filter((l) => selecionados.has(l.id)) : []), [leads, selecionados]);

  // Esc sai da seleção (quando não há ficha ou janela aberta por cima)
  useEffect(() => {
    if (!selecionados || aberto || criandoPublico) return undefined;
    const tecla = (e) => { if (e.key === 'Escape') sairDaSelecao(); };
    window.addEventListener('keydown', tecla);
    return () => window.removeEventListener('keydown', tecla);
  }, [selecionados, aberto, criandoPublico, sairDaSelecao]);

  const aplicarEmMassa = async (dados, descricao) => {
    if (!selecionados?.size) return;
    setEmMassa(true);
    try {
      const d = await api('/leads/em-massa', { method: 'POST', body: { ids: [...selecionados], ...dados } });
      setAvisoMassa(`${descricao} — ${d.alterados} lead${d.alterados === 1 ? '' : 's'} alterado${d.alterados === 1 ? '' : 's'}.`);
      await carregarLeads();
      if (dados.stage_id) carregarEtapas();
      aoMudarAlgo();
    } catch (e) {
      setErro(e.message);
    } finally {
      setEmMassa(false);
    }
  };

  // Marcadores em massa (aguardando resposta, aguardando fechar, não compareceu, follow-up da Alice)
  const aplicarMarcadorEmMassa = async (marcador, ativo, descricao) => {
    if (!selecionados?.size) return;
    const n = selecionados.size;
    if (marcador === 'followup' && ativo && !confirm(t('kanban.massa.confirmarFollowup', { n }))) return;
    if (marcador === 'noshow' && ativo && !confirm(t('kanban.massa.confirmarNoShow', { n }))) return;
    setEmMassa(true);
    try {
      const d = await api('/leads/em-massa/marcador', { method: 'POST', body: { ids: [...selecionados], marcador, ativo } });
      let aviso = t(d.alterados === 1 ? 'kanban.massa.feito1' : 'kanban.massa.feito', { acao: descricao, n: d.alterados });
      const sem = n - d.alterados - d.pulados.length;
      if (sem > 0) aviso += ` ${t(sem === 1 ? 'kanban.massa.jaEstava1' : 'kanban.massa.jaEstava', { n: sem })}`;
      if (d.pulados.length) {
        const motivos = [...new Set(d.pulados.map((p) => p.motivo))].slice(0, 3).join(' · ');
        aviso += ` ${t('kanban.massa.pulados', { n: d.pulados.length, motivos })}`;
      }
      setAvisoMassa(aviso);
      await carregarLeads();
      if (marcador === 'noshow') carregarEtapas();
      aoMudarAlgo();
    } catch (e) {
      setErro(e.message);
    } finally {
      setEmMassa(false);
    }
  };

  // Foto do responsável no cartão: troca na hora
  const mudarResponsavel = async (leadId, ownerId) => {
    const anterior = leads;
    const dono = users.find((u) => u.id === ownerId);
    setLeads((ls) => ls.map((l) => (l.id === leadId ? { ...l, owner_id: ownerId, owner_name: dono?.name || null, owner_foto: dono?.foto || null } : l)));
    try {
      const d = await api(`/leads/${leadId}`, { method: 'PATCH', body: { owner_id: ownerId } });
      setLeads((ls) => ls.map((l) => (l.id === leadId ? d.lead : l)));
    } catch (e) {
      setLeads(anterior);
      setErro(e.message);
    }
  };

  const mover = async (leadId, stageId) => {
    const anterior = leads;
    const etapa = stages.find((s) => s.id === stageId);
    setLeads((ls) => ls.map((l) => (l.id === leadId ? { ...l, stage_id: stageId, stage_name: etapa?.name, stage_kind: etapa?.kind } : l)));
    try {
      const d = await api(`/leads/${leadId}`, { method: 'PATCH', body: { stage_id: stageId } });
      setLeads((ls) => ls.map((l) => (l.id === leadId ? d.lead : l)));
      carregarEtapas();
    } catch (e) {
      setLeads(anterior);
      setErro(e.message);
    }
  };

  // Botão do cartão: apaga a notificação de mensagem sem resposta (volta se o lead mandar outra mensagem)
  const limparNotificacao = async (leadId) => {
    const anterior = leads;
    setLeads((ls) => ls.map((l) => (l.id === leadId ? { ...l, sem_resposta: false } : l)));
    try {
      const d = await api(`/leads/${leadId}/notificacao/limpar`, { method: 'POST' });
      setLeads((ls) => ls.map((l) => (l.id === leadId ? d.lead : l)));
    } catch (e) {
      setLeads(anterior);
      setErro(e.message);
    }
  };

  const aoAtualizar = (lead) => {
    if (!lead) return carregarLeads();
    setLeads((ls) => (ls.some((l) => l.id === lead.id) ? ls.map((l) => (l.id === lead.id ? lead : l)) : [lead, ...ls]));
    aoMudarAlgo();
  };

  const verAntigos = (stageId) => {
    antigosRef.current = [...new Set([...antigosRef.current, stageId])];
    return carregarLeads();
  };

  const alternar = (campo) => setFiltros({ ...filtros, [campo]: !filtros[campo] });

  return (
    <>
      <FundoLogo3D modo="kanban" />
      <div className="barra-ferramentas">
        {/* Computador: 1ª linha = buscar e filtrar (esquerda) + ações da tela (direita); 2ª linha = situação dos leads
            (atalhos de filtro com contagem) + ordem dos cartões. Tablet e celular: busca + Reuniões + Novo lead em
            cima e o resto numa faixa só que rola para o lado (os grupos somem com display: contents). */}
        <div className="barra-principal">
          <input
            className="busca"
            type="search"
            enterKeyHint="search"
            placeholder="Buscar nome, telefone, e-mail ou formulário…"
            value={busca}
            onChange={(e) => setBusca(e.target.value)}
          />
          <button type="button" className={`chip chip-reunioes ${reunioesAbertas ? 'ativo' : ''}`} onClick={() => setReunioesAbertas(true)}
            title={t('kanban.reunioes.botaoDica')}>
            <CalendarDays size={14} strokeWidth={2.2} /> <span className="chip-reunioes-texto">{t('kanban.reunioes.botao')}</span>
            {reunioesHoje > 0 && <span className="chip-reunioes-contador" title={t('kanban.reunioes.hojeDica', { n: reunioesHoje })}>{reunioesHoje}</span>}
          </button>
          <button className="btn btn-ouro so-celular botao-novo-lead-celular" onClick={() => setCriando(true)} aria-label="Novo lead" title="Novo lead">
            <Plus size={18} strokeWidth={2.4} />
          </button>
        </div>
        <div className="barra-chips">
          <div className="barra-grupo grupo-filtros">
            <button className={`chip ${mostrarFiltros || qtdFiltros ? 'ativo' : ''}`} onClick={() => setMostrarFiltros(!mostrarFiltros)}>
              <SlidersHorizontal size={14} /> Filtros{qtdFiltros ? ` (${qtdFiltros})` : ''}
            </button>
            <ChipResponsavel valor={filtros.responsavel} aoMudar={(v) => setFiltros({ ...filtros, responsavel: v })} users={users} user={user} contagem={porResponsavel} />
            <ChipWhatsApp numeros={numeros} valor={numeroWa} aoMudar={setNumeroWa} textoVazio="Automático"
              detalheVazio="Usa o último número que falou com o lead" titulo="WhatsApp que manda mensagem pelo cartão do lead" />
          </div>
          <div className="barra-grupo grupo-acoes">
            <button className={`chip ${mostrarCampos ? 'ativo' : ''}`} onClick={() => setMostrarCampos(!mostrarCampos)} title="Escolher o que aparece nos cartões">
              <Eye size={14} /> <span className="rotulo-acao">Campos{ocultos.length ? ` (${ocultos.length} ocultos)` : ''}</span>
            </button>
            <button className={`chip ${selecionados ? 'ativo' : ''}`} onClick={() => (selecionados ? sairDaSelecao() : setSelecionados(new Set()))}
              title="Selecionar vários cartões (também: Ctrl/⌘ + clique no cartão)">
              <SquareCheckBig size={14} /> <span className="rotulo-acao">{selecionados ? 'Selecionando' : 'Selecionar'}</span>
            </button>
            {user.role === 'admin' && (
              <button className="chip" onClick={() => setEditandoEtapas(true)} title="Editar etapas (colunas) do kanban">
                <Columns3 size={14} /> <span className="rotulo-acao">Editar etapas</span>
              </button>
            )}
            <button className="btn btn-ouro so-computador botao-novo-lead" onClick={() => setCriando(true)}><Plus size={16} strokeWidth={2.4} /> Novo lead</button>
          </div>
          <div className="barra-grupo grupo-status" role="group" aria-label={t('kanban.barra.status')}>
            <button className={`chip chip-led chip-notif ${filtros.semResposta ? 'ativo' : ''}`} onClick={() => alternar('semResposta')} title="Leads que mandaram mensagem e ainda não foram respondidos">
              <BellRing size={13} strokeWidth={2.2} /> <b className="chip-n">{semResposta}</b> sem resposta
            </button>
            <button className={`chip chip-led chip-ia ${filtros.iaChamou ? 'ativo' : ''}`} onClick={() => alternar('iaChamou')}
              title="Conversas em que a IA passou o atendimento para você e está aguardando um humano responder o lead">
              <Bot size={13} strokeWidth={2.2} /> <b className="chip-n">{iaChamou}</b> IA chamou você
            </button>
            <button className={`chip chip-led chip-aguardando-lead ${filtros.aguardandoLead ? 'ativo' : ''}`}
              onClick={() => setFiltros({ ...filtros, aguardandoLead: !filtros.aguardandoLead, semResposta: filtros.aguardandoLead ? filtros.semResposta : false })}
              title={t('kanban.filtro.aguardandoLeadDica')}>
              <Send size={13} strokeWidth={2.2} /> {t('kanban.filtro.aguardandoLeadChip', { n: aguardandoLead })}
            </button>
            <button className={`chip chip-led chip-ambar ${filtros.aguardando ? 'ativo' : ''}`} onClick={() => alternar('aguardando')} title="Leads esperando a sua resposta">
              <i className="led led-ambar" /> <b className="chip-n">{aguardando}</b> aguardando resposta
            </button>
            <button className={`chip chip-led chip-verde ${filtros.fechando ? 'ativo' : ''}`} onClick={() => alternar('fechando')} title="Leads que vão fechar — esperando a decisão deles">
              <i className="led led-verde" /> <b className="chip-n">{fechando}</b> aguardando fechar
            </button>
            <button className={`chip chip-led chip-azul ${filtros.nuncaContatado ? 'ativo' : ''}`} onClick={() => alternar('nuncaContatado')} title="Leads com quem ninguém falou ainda">
              <i className="led led-azul" /> <b className="chip-n">{nuncaContatados}</b> nunca contatado{nuncaContatados === 1 ? '' : 's'}
            </button>
            <button
              className={`chip chip-led ${atrasados ? 'chip-vermelho' : 'chip-ok'} ${filtros.atrasados ? 'ativo' : ''}`}
              onClick={() => alternar('atrasados')}
              title={`Leads sem contato há mais de ${horas} h`}
            >
              <i className={`led ${atrasados ? 'led-vermelho' : 'led-apagado'}`} /> {atrasados ? <><b className="chip-n">{atrasados}</b> sem contato</> : 'Follow-up em dia'}
            </button>
          </div>
          <div className="barra-grupo grupo-ordem">
            <div className="seletor-ordem" role="radiogroup" aria-label="Ordem dos cartões" title="Ordem dos cartões em todas as etapas (mais recente em cima)">
              <ArrowDownWideNarrow size={14} className="seletor-ordem-icone" />
              {ORDENS.map(([k, rotulo]) => (
                <button key={k} type="button" role="radio" aria-checked={ordem === k} className={ordem === k ? 'ativo' : ''} onClick={() => setOrdem(k)}>
                  {rotulo}
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>

      {mostrarFiltros && (
        <PainelFiltros filtros={filtros} setFiltros={setFiltros} leads={leads} users={users} total={leads.length} visiveis={visiveis.length} />
      )}
      {!mostrarFiltros && qtdFiltros > 0 && (
        <div className="faixa-filtros">
          Filtros ativos — mostrando {visiveis.length} de {leads.length} leads.
          <button className="link" onClick={() => setFiltros(FILTROS_VAZIOS)}>Limpar</button>
        </div>
      )}

      {mostrarCampos && <CamposVisiveis leads={leads} ocultos={ocultos} setOcultos={setOcultos} onFechar={() => setMostrarCampos(false)} />}

      {avisoMassa && selecionados && <div className="faixa-filtros faixa-sucesso">{avisoMassa} <button className="link" onClick={() => setAvisoMassa('')}>OK</button></div>}

      <Kanban
        stages={stages} leads={visiveis} ocultos={ocultos} antigosFora={antigosFora} onVerAntigos={verAntigos} ordem={ordem} onMover={mover} onAbrir={(l) => setAberto(l.id)} onLimparNotificacao={limparNotificacao}
        users={users} onMudarResponsavel={mudarResponsavel}
        selecionados={selecionados} onAlternarSelecao={alternarSelecao} onMarcarVarios={marcarVarios}
      />

      {selecionados && (
        <BarraSelecao
          selecionados={selecionados}
          totalVisiveis={visiveis.length}
          onSelecionarTodos={() => setSelecionados(new Set(visiveis.map((l) => l.id)))}
          onLimpar={() => setSelecionados(new Set())}
          onSair={sairDaSelecao}
          onCriarPublico={() => setCriandoPublico(true)}
          onEmMassa={aplicarEmMassa}
          onMarcador={aplicarMarcadorEmMassa}
          users={users}
          stages={stages}
          ocupado={emMassa}
        />
      )}
      {criandoPublico && (
        <CriarPublico leads={leadsSelecionados} onFechar={() => setCriandoPublico(false)} usarPublico={usarPublico} />
      )}

      {reunioesAbertas && (
        <ListaReunioes
          onFechar={() => setReunioesAbertas(false)}
          onAbrirLead={(id) => setAberto(id)}
          fichaAberta={Boolean(aberto)}
        />
      )}

      {aberto && (
        <LeadPanel
          key={aberto}
          sobreLista={reunioesAbertas}
          leadId={aberto}
          numeroPreferido={numeroWa}
          stages={stages}
          users={users}
          user={user}
          horas={horas}
          onFechar={() => { setAberto(null); carregarLeads(); aoMudarAlgo(); }}
          onAtualizado={aoAtualizar}
          onExcluido={() => { setAberto(null); carregarLeads(); carregarEtapas(); }}
        />
      )}
      {criando && (
        <NovoLead
          stages={stages}
          users={users}
          user={user}
          onFechar={() => setCriando(false)}
          onCriado={(lead) => { setCriando(false); aoAtualizar(lead); setAberto(lead.id); carregarEtapas(); }}
        />
      )}
      {editandoEtapas && (
        <EditorEtapas
          stages={stages}
          aoMudar={() => { carregarEtapas(); }}
          onFechar={() => { setEditandoEtapas(false); carregarEtapas(); carregarLeads(); }}
        />
      )}
    </>
  );
}
