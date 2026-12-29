import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useEvento } from '../tempoReal.js';
import { formatarTelefone, linkWhatsApp, tempoDesde, dataHora, dataCurta } from '../utils.js';
import Conversa from './Conversa.jsx';
import { preencherMensagem } from './chat/Compositor.jsx';
import { Hourglass, Handshake, TriangleAlert, CalendarDays, CircleDashed, PhoneCall, Camera as IconeInstagram, ExternalLink, CalendarX2, Repeat, BellRing, CircleX, MapPin } from 'lucide-react';
import Avatar from './Avatar.jsx';
import { useT } from '../i18n/index.jsx';
import { pode } from '../permissoes.js';
import { trocarAmbiente } from '../base.js';
import Modal from './Modal.jsx';
import { ArrowRightLeft, Layers, History as IconeHistorico } from 'lucide-react';
import './ambientes/ambientes.css';

const DESCRICAO = {
  transferido: (d, t) => t('ambientes.evento.transferido', { de: d.de || '?', para: d.para || '?', etapa: d.etapa || '' }),
  distribuido: (d, t) => t('ambientes.evento.distribuido', { ambiente: d.ambiente || '?', motivo: d.motivo || '' }),
  ambiente_conflito: (d, t) => t('ambientes.evento.conflito', { outros: (d.outros || []).map((o) => o.ambiente).join(', ') }),
  created: (d) => `Lead criado${d.origem && d.origem !== 'manual' ? ` (${{ yayforms: 'Yay! Forms', whatsapp: 'WhatsApp', calendly: 'Calendly', instagram: 'Instagram' }[d.origem] || d.origem})` : ''}`,
  form_submitted: (d) => `Respondeu o formulário${d.formulario ? ` “${d.formulario}”` : ''}`,
  form_resubmitted: (d) => `Respondeu de novo${d.formulario ? ` “${d.formulario}”` : ''}${d.parcial ? ' (sem terminar)' : ''}`,
  form_partial: (d) => `Começou o formulário${d.formulario ? ` “${d.formulario}”` : ''} e parou (resposta parcial)`,
  form_completed: (d) => `Terminou o formulário${d.formulario ? ` “${d.formulario}”` : ''}`,
  form_updated: (d) => `Respondeu mais perguntas${d.formulario ? ` do formulário “${d.formulario}”` : ''}`,
  stage_changed: (d) => `Etapa: ${d.de} → ${d.para}${d.motivo ? ` (${d.motivo})` : ''}`,
  owner_changed: (d) => (d.para ? `Responsável: ${d.para}` : 'Responsável removido'),
  contact: (d) => `Contato registrado (${d.canal})${d.nota ? `: ${d.nota}` : ''}`,
  note: (d) => d.texto,
  updated: (d) => `Editou ${d.campos?.join(', ')}`,
  meeting_scheduled: (d, t) => (d.origem === 'yayforms' ? t('kanban.ficha.evento.agendouFormulario') : `Agendou “${d.evento}” para ${dataHora(d.inicio)}`),
  meeting_time_set: (d, t) => t('kanban.ficha.evento.horarioDaReuniao', { evento: d.evento, quando: dataHora(d.inicio) }),
  meeting_rescheduled: (d) => `Reagendou “${d.evento}” para ${dataHora(d.inicio)}`,
  meeting_canceled: (d) => `Cancelou “${d.evento}”${d.motivo ? ` (${d.motivo})` : ''}`,
  waiting_on: (d) => `Marcado como aguardando resposta${d.nota ? `: ${d.nota}` : ''}`,
  waiting_off: () => 'Aguardando resposta resolvido',
  closing_on: (d) => `Marcado como aguardando para fechar${d.nota ? `: ${d.nota}` : ''}`,
  closing_off: () => 'Aguardando para fechar removido',
  no_show_on: (d, t) => (d.evento ? t('kanban.ficha.evento.noShowOnReuniao', { evento: d.evento, quando: dataHora(d.inicio) }) : t('kanban.ficha.evento.noShowOn')),
  no_show_off: (d, t) => (d.motivo === 'reagendou' && d.inicio ? t('kanban.ficha.evento.noShowReagendou', { quando: dataHora(d.inicio) }) : t('kanban.ficha.evento.noShowOff')),
  whatsapp_duplicado: (d) => `Outro lead tem o mesmo telefone (${(d.outros || []).map((i) => `#${i}`).join(', ')}). A conversa de WhatsApp foi ligada a este, o mais recente.`,
  whatsapp_call: (d) => {
    const tipo = d.video ? 'Chamada de vídeo' : 'Chamada de voz';
    const tempo = d.duracao ? ` (${Math.floor(d.duracao / 60)} min ${String(d.duracao % 60).padStart(2, '0')} s)` : '';
    const r = { perdida: d.de_mim ? 'não atendida' : 'perdida', recusada: 'recusada', atendida_em_outro_aparelho: 'atendida no celular', atendida: 'atendida', falhou: 'não completada', silenciada: 'silenciada' }[d.resultado] || d.resultado;
    return `${tipo} ${r}${tempo}`;
  },
  instagram_ligado: (d, t) => t('kanban.ficha.evento.instagramLigado', { username: d.username ? `@${d.username}` : t('kanban.ficha.instagram.semUsername'), perfil: d.perfil || '' }),
  ia_handoff: (d, t) => t(d.canal === 'instagram' ? 'kanban.ficha.evento.iaHandoffInstagram' : 'kanban.ficha.evento.iaHandoff', { motivo: d.motivo || '' }),
  followup_on: (d, t) => t(d.reinicio ? 'kanban.ficha.evento.followupReinicio' : 'kanban.ficha.evento.followupOn'),
  followup_toque: (d, t) => t('kanban.ficha.evento.followupToque', { toque: d.toque, total: d.total, texto: d.texto || '' }),
  followup_off: (d, t) => t(`kanban.ficha.evento.followupOff.${d.status}`, { motivo: d.motivo || '' }),
  lembrete_reuniao: (d, t) => t('kanban.ficha.evento.lembrete', { marco: t(`ia.lembretes.marco.${d.marco}`), quando: dataHora(d.inicio) }),
};

// Bloco do Instagram na ficha: @ da pessoa, perfil da Impera com quem ela falou, entrevista da Alice e "Abrir no Direct"
function BlocoInstagram({ lead, user }) {
  const t = useT();
  const [conversas, setConversas] = useState(null);
  const ig = lead.extra?.instagram || null;
  const entrevista = lead.extra?.entrevista_instagram || null;
  const podeDirect = pode(user, 'instagram');
  useEffect(() => {
    if (!podeDirect || (!ig && lead.source !== 'instagram')) return;
    api(`/instagram/leads/${lead.id}/conversas`).then((d) => setConversas(d.conversas)).catch(() => setConversas([]));
  }, [lead.id, podeDirect, ig, lead.source]);
  if (!ig && !entrevista && lead.source !== 'instagram') return null;
  const campos = ['nicho', 'experiencia', 'anuncia', 'objetivo', 'quando_comecar', 'observacoes'].filter((k) => entrevista?.[k]);
  const abrir = (id) => window.dispatchEvent(new CustomEvent('crm-abrir-conversa', { detail: `ig:${id}` }));
  return (
    <section className="ficha-instagram">
      <h4><IconeInstagram size={14} /> {t('kanban.ficha.instagram.titulo')}</h4>
      {ig && (
        <p className="pequeno">
          {ig.username ? <a href={`https://instagram.com/${ig.username}`} target="_blank" rel="noreferrer">@{ig.username} <ExternalLink size={11} /></a> : t('kanban.ficha.instagram.semUsername')}
          {ig.perfil ? <span className="suave"> · {t('kanban.ficha.instagram.perfil', { perfil: ig.perfil })}</span> : null}
        </p>
      )}
      {podeDirect && conversas?.length > 0 && (
        <div className="acoes-linha ficha-instagram-acoes">
          {conversas.map((c) => (
            <button key={c.id} type="button" className="btn btn-pequeno" onClick={() => abrir(c.id)}>
              <IconeInstagram size={13} /> {conversas.length > 1 ? t('kanban.ficha.instagram.abrirNo', { perfil: c.perfil_username }) : t('kanban.ficha.instagram.abrir')}
            </button>
          ))}
        </div>
      )}
      {podeDirect && conversas && !conversas.length && <p className="suave pequeno">{t('kanban.ficha.instagram.semConversa')}</p>}
      {entrevista && (campos.length > 0 || entrevista.resumo) && (
        <>
          <b className="pequeno">{t('kanban.ficha.instagram.entrevista')}</b>
          {entrevista.resumo && <p className="pequeno suave">{entrevista.resumo}</p>}
          {campos.length > 0 && (
            <dl className="respostas">
              {campos.map((k) => <div key={k}><dt>{t(`instagram.painel.campo.${k}`)}</dt><dd>{entrevista[k]}</dd></div>)}
            </dl>
          )}
        </>
      )}
    </section>
  );
}

const valoresIniciais = (l) => ({
  name: l.name || '',
  phone: formatarTelefone(l.phone),
  email: l.email || '',
  company: l.company || '',
});

// Anotações permanentes do lead: salvam sozinhas (ao parar de digitar, ao sair do campo e ao fechar a ficha)
function ObservacoesFixas({ leadId, inicial }) {
  const [texto, setTexto] = useState(inicial || '');
  const [estado, setEstado] = useState('');
  const salvo = useRef(inicial || '');
  const atual = useRef(inicial || '');
  const timer = useRef(null);

  const gravar = useCallback(async ({ silencioso = false } = {}) => {
    clearTimeout(timer.current);
    const valor = atual.current;
    if (valor === salvo.current) return;
    if (!silencioso) setEstado('salvando');
    try {
      await api(`/leads/${leadId}`, { method: 'PATCH', body: { notes: valor } });
      salvo.current = valor;
      if (!silencioso) setEstado(atual.current === valor ? 'salvo' : '');
    } catch {
      if (!silencioso) setEstado('erro');
    }
  }, [leadId]);

  // Fechou a ficha com algo ainda sem gravar: grava na saída
  useEffect(() => () => { gravar({ silencioso: true }); }, [gravar]);

  const mudar = (e) => {
    atual.current = e.target.value;
    setTexto(e.target.value);
    setEstado('');
    clearTimeout(timer.current);
    timer.current = setTimeout(() => gravar(), 1200);
  };

  return (
    <section className="obs-fixas">
      <div className="obs-fixas-topo">
        <h4>Observações fixas</h4>
        <span className={`obs-fixas-estado ${estado === 'erro' ? 'erro-salvar' : ''}`} aria-live="polite">
          {estado === 'salvando' ? 'Salvando…' : estado === 'salvo' ? 'Salvo' : estado === 'erro' ? 'Não salvou — tente de novo' : ''}
        </span>
      </div>
      <textarea
        rows={4}
        value={texto}
        onChange={mudar}
        onBlur={() => gravar()}
        maxLength={5000}
        placeholder="Anotações rápidas e permanentes sobre este lead (salvam sozinhas)…"
      />
    </section>
  );
}

const dataHoraLonga = (d) => new Date(d).toLocaleString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

// Ficha completa do lead. Usada no painel lateral do kanban e ao lado da conversa na tela de WhatsApp.
export default function LeadFicha({
  leadId, stages, users, user, horas, onAtualizado, onExcluido, acaoTopo = null, comConversa = false, haNumeroConectado = true, numeroPreferido = '',
  dentroDoDirect = false,
}) {
  const t = useT();
  const [lead, setLead] = useState(null);
  const [eventos, setEventos] = useState([]);
  const [reunioes, setReunioes] = useState([]);
  const [form, setForm] = useState({});
  const [nota, setNota] = useState('');
  const [notaAguardando, setNotaAguardando] = useState('');
  const [marcandoAguardando, setMarcandoAguardando] = useState(false);
  const [notaFechando, setNotaFechando] = useState('');
  const [marcandoFechando, setMarcandoFechando] = useState(false);
  const [erro, setErro] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [followup, setFollowup] = useState(null);
  // Ambientes: o mesmo contato em outros ambientes que eu abro, conversa por números de outro ambiente e transferência
  const [outros, setOutros] = useState([]);
  const [anterior, setAnterior] = useState([]);
  const [verAnterior, setVerAnterior] = useState(false);
  const [transferir, setTransferir] = useState(null); // { destinos, destino, primeiro }

  // Edições ainda não salvas nos campos de dados são mantidas ao recarregar, a não ser que resetarForm seja pedido
  const leadAtual = useRef(null);
  const formAtual = useRef(form);
  formAtual.current = form;

  const carregar = useCallback(async ({ resetarForm = false } = {}) => {
    try {
      const d = await api(`/leads/${leadId}`);
      const anterior = leadAtual.current?.id === d.lead.id ? leadAtual.current : null;
      const sujo = anterior && Object.entries(valoresIniciais(anterior)).some(([k, v]) => (formAtual.current[k] || '') !== v);
      leadAtual.current = d.lead;
      setLead(d.lead);
      setEventos(d.eventos);
      setOutros(d.outros_ambientes || []);
      if (resetarForm || !sujo) setForm(valoresIniciais(d.lead));
      api(`/leads/${leadId}/historico-anterior`).then((r) => setAnterior(r.numeros || [])).catch(() => setAnterior([]));
      api(`/leads/${leadId}/reunioes`).then((r) => setReunioes(r.reunioes)).catch(() => {});
      api(`/leads/${leadId}/followup`).then((r) => setFollowup(r.followup)).catch(() => {});
    } catch (e) {
      setErro(e.message);
    }
  }, [leadId]);

  useEffect(() => {
    setMarcandoAguardando(false);
    setMarcandoFechando(false);
    setFollowup(null);
    carregar({ resetarForm: true });
  }, [carregar]);
  // Toque do follow-up enviado, lead respondeu ou alguém tirou da lista: atualiza a linha do follow-up
  useEvento('ia', (d) => {
    if (d?.followup) api(`/leads/${leadId}/followup`).then((r) => setFollowup(r.followup)).catch(() => {});
  });

  const aplicar = async (caminho, opcoes, { resetarForm = false } = {}) => {
    setErro('');
    setSalvando(true);
    try {
      const d = await api(caminho, opcoes);
      if (d?.lead) onAtualizado?.(d.lead);
      await carregar({ resetarForm });
      return true;
    } catch (e) {
      setErro(e.message);
      return false;
    } finally {
      setSalvando(false);
    }
  };

  const mudou = lead && Object.entries(valoresIniciais(lead)).some(([k, v]) => (form[k] || '') !== v);
  const salvarDados = () => aplicar(`/leads/${leadId}`, { method: 'PATCH', body: form }, { resetarForm: true });
  const aposEnviarMensagem = async () => {
    await carregar();
    if (leadAtual.current) onAtualizado?.(leadAtual.current);
  };
  const agoraMs = Date.now();
  const ativas = reunioes.filter((r) => r.status === 'active');
  const futuras = ativas.filter((r) => new Date(r.start_time).getTime() > agoraMs).sort((a, b) => new Date(a.start_time) - new Date(b.start_time));
  // A próxima; senão a que o lead marcou no formulário e ainda está sem horário; senão a mais recente que já passou
  const semHorario = futuras[0] ? null : ativas.find((r) => !r.start_time && !r.no_show) || null;
  const reuniao = futuras[0] || (semHorario ? null : ativas.find((r) => r.start_time)) || null;
  const reuniaoFutura = Boolean(futuras[0]);
  const reuniaoCancelada = !reuniao && !semHorario ? reunioes.find((r) => r.status === 'canceled') : null;
  const registrarContato = () => aplicar(`/leads/${leadId}/contato`, { method: 'POST', body: { canal: 'outro' } });
  const adicionarNota = async (e) => {
    e.preventDefault();
    if (!nota.trim()) return;
    if (await aplicar(`/leads/${leadId}/notas`, { method: 'POST', body: { texto: nota } })) setNota('');
  };
  const alternarAguardando = async (ativo) => {
    if (await aplicar(`/leads/${leadId}/aguardando`, { method: 'POST', body: { ativo, nota: notaAguardando } })) {
      setMarcandoAguardando(false);
      setNotaAguardando('');
    }
  };
  const alternarNoShow = (ativo) => aplicar(`/leads/${leadId}/noshow`, { method: 'POST', body: { ativo } });
  const alternarFollowup = (ativo) => aplicar(`/leads/${leadId}/followup`, { method: 'POST', body: { ativo } });
  const alternarFechando = async (ativo) => {
    if (await aplicar(`/leads/${leadId}/fechando`, { method: 'POST', body: { ativo, nota: notaFechando } })) {
      setMarcandoFechando(false);
      setNotaFechando('');
    }
  };
  const abrirTransferir = async () => {
    setErro('');
    try {
      const d = await api('/ambientes/destinos');
      setTransferir({ destinos: d.ambientes, destino: '', primeiro: false });
    } catch (e) { setErro(e.message); }
  };
  const confirmarTransferir = async () => {
    const { destino, primeiro, destinos } = transferir;
    setSalvando(true);
    setErro('');
    try {
      await api('/ambientes/transferir-lead', { method: 'POST', body: { lead_id: leadId, destino_id: Number(destino), primeiro_contato: primeiro } });
      setTransferir(null);
      window.alert(t('ambientes.transferir.feito', { nome: destinos.find((a) => a.id === Number(destino))?.nome || '' }));
      onExcluido?.();
    } catch (e) { setErro(e.message); } finally { setSalvando(false); }
  };
  const excluir = async () => {
    if (!confirm('Excluir este lead e todo o histórico? Não dá para desfazer.')) return;
    try {
      await api(`/leads/${leadId}`, { method: 'DELETE' });
      onExcluido?.();
    } catch (e) { setErro(e.message); }
  };

  const respostas = lead?.extra?.respostas || [];
  const utm = lead?.extra?.utm || {};
  const variaveis = lead?.extra?.variaveis || {};
  const local = lead?.extra?.localizacao || null;
  const etiquetasLocal = local ? ['cidade', 'estado', 'pais', 'cep'].filter((k) => local[k]).map((k) => [k, `${t(`kanban.local.${k}`)}: ${local[k]}`]) : [];
  const titulo = lead ? lead.name || formatarTelefone(lead.phone) || lead.email || `Lead #${lead.id}` : 'Carregando…';

  return (
    <div className="ficha">
      <div className="painel-topo">
        {lead?.phone && <Avatar chave={`l:${leadId}`} nome={lead.name || ''} tamanho={44} lead />}
        <div className="painel-titulo">
          <h2>{titulo}</h2>
          {lead && <small className="suave">{lead.stage_name}{lead.owner_name ? ` · ${lead.owner_name}` : ''}</small>}
        </div>
        {acaoTopo}
      </div>
      {erro && <div className="erro margem">{erro}</div>}

      {lead && (
        <div className="painel-corpo">
          {outros.length > 0 && (
            <div className="amb-outros" title={t('ambientes.ficha.outrosDica')}>
              {outros.map((o) => (
                <button key={o.ambiente_id} type="button" className="amb-selo azul" onClick={() => trocarAmbiente(o.ambiente_id)}>
                  <Layers size={11} /> {t('ambientes.ficha.tambemEm', { nome: o.ambiente })}
                </button>
              ))}
            </div>
          )}
          {/* Marcadores do lead em uma faixa só (o detalhe aparece embaixo só quando está ligado) */}
          <div className="ficha-marcadores">
            <button
              type="button"
              className={`btn btn-aviso-leve btn-marcador ${lead.waiting_since ? 'ligado' : ''}`}
              aria-pressed={Boolean(lead.waiting_since)}
              disabled={salvando}
              title={lead.waiting_since ? t('kanban.ficha.marcador.aguardandoDesligar') : t('kanban.ficha.marcador.aguardandoDica')}
              onClick={() => (lead.waiting_since ? alternarAguardando(false) : setMarcandoAguardando((v) => !v))}
            >
              <Hourglass size={14} /> <span>{t('kanban.ficha.marcador.aguardando')}</span>
            </button>
            <button
              type="button"
              className={`btn btn-verde-leve btn-marcador ${lead.closing_since ? 'ligado' : ''}`}
              aria-pressed={Boolean(lead.closing_since)}
              disabled={salvando}
              title={lead.closing_since ? t('kanban.ficha.marcador.fechandoDesligar') : t('kanban.ficha.marcador.fechandoDica')}
              onClick={() => (lead.closing_since ? alternarFechando(false) : setMarcandoFechando((v) => !v))}
            >
              <Handshake size={14} /> <span>{t('kanban.ficha.marcador.fechando')}</span>
            </button>
            <button
              type="button"
              className={`btn btn-noshow-leve btn-marcador ${lead.noshow_since ? 'ligado' : ''}`}
              aria-pressed={Boolean(lead.noshow_since)}
              disabled={salvando}
              title={lead.noshow_since ? t('kanban.ficha.noShow.desfazerDica') : t('kanban.ficha.noShow.botaoDica')}
              onClick={() => alternarNoShow(!lead.noshow_since)}
            >
              <CalendarX2 size={14} /> <span>{t('kanban.ficha.marcador.noShow')}</span>
            </button>
          </div>

          {marcandoAguardando && !lead.waiting_since && (
            <form className="marcar-aguardando" onSubmit={(e) => { e.preventDefault(); alternarAguardando(true); }}>
              <input autoFocus placeholder="O que ele está esperando? (opcional)" value={notaAguardando} onChange={(e) => setNotaAguardando(e.target.value)} maxLength={300} />
              <button className="btn btn-aviso" disabled={salvando}>Marcar</button>
              <button type="button" className="btn" onClick={() => setMarcandoAguardando(false)}>Cancelar</button>
            </form>
          )}
          {marcandoFechando && !lead.closing_since && (
            <form className="marcar-aguardando" onSubmit={(e) => { e.preventDefault(); alternarFechando(true); }}>
              <input autoFocus placeholder="O que falta para ele decidir? (opcional)" value={notaFechando} onChange={(e) => setNotaFechando(e.target.value)} maxLength={300} />
              <button className="btn btn-verde" disabled={salvando}>Marcar</button>
              <button type="button" className="btn" onClick={() => setMarcandoFechando(false)}>Cancelar</button>
            </form>
          )}

          {(lead.waiting_since || lead.closing_since || lead.noshow_since) && (
            <div className="marcadores-info">
              {lead.waiting_since && (
                <div className="marcador-info marcador-info-ambar">
                  <i className="led led-ambar" /> <b>Aguardando sua resposta</b> há {tempoDesde(lead.waiting_since).replace('há ', '')}
                  {lead.waiting_note && <> — {lead.waiting_note}</>}
                  <small className="suave"> · {lead.waiting_by_name || '—'}</small>
                </div>
              )}
              {lead.closing_since && (
                <div className="marcador-info marcador-info-verde">
                  <i className="led led-verde" /> <b>Aguardando para fechar</b> há {tempoDesde(lead.closing_since).replace('há ', '')}
                  {lead.closing_note && <> — {lead.closing_note}</>}
                  <small className="suave"> · {lead.closing_by_name || '—'}</small>
                </div>
              )}
              {lead.noshow_since && (
                <div className="marcador-info marcador-info-vermelho" title={t('kanban.ficha.noShow.reagendar')}>
                  <i className="led led-vermelho" /> <b>{t('kanban.ficha.noShow.titulo')}</b> {t('kanban.ficha.noShow.ha', { tempo: tempoDesde(lead.noshow_since).replace('há ', '') })}
                  <small className="suave"> · {lead.noshow_by_name || '—'}</small>
                </div>
              )}
            </div>
          )}

          {/* Follow-up da Alice: dois botões lado a lado logo abaixo de "Não compareceu" */}
          <div className="ficha-followup">
            <button type="button" className="btn btn-pequeno btn-followup" disabled={salvando || Boolean(followup?.ativo) || !lead.phone}
              title={!lead.phone ? t('kanban.ficha.followup.semTelefone') : t('kanban.ficha.followup.colocarDica', { total: followup?.total ?? 11 })}
              onClick={() => alternarFollowup(true)}>
              <Repeat size={14} /> {t('kanban.ficha.followup.colocar')}
            </button>
            <button type="button" className="btn btn-pequeno" disabled={salvando || !followup?.ativo} title={t('kanban.ficha.followup.tirarDica')} onClick={() => alternarFollowup(false)}>
              <CircleX size={14} /> {t('kanban.ficha.followup.tirar')}
            </button>
          </div>
          {followup?.ativo ? (
            <div className="marcador-info marcador-info-azul">
              <BellRing size={13} /> <b>{t('kanban.ficha.followup.ativo', { toque: followup.ativo.etapa, total: followup.total })}</b>
              {followup.ativo.proximo_em && <> · {t('kanban.ficha.followup.proximo', { n: followup.ativo.proximo_toque, quando: dataHoraLonga(followup.ativo.proximo_em) })}</>}
              {followup.ativo.motivo && <small className="suave"> · {followup.ativo.motivo}</small>}
              {!followup.ligado && <div><small className="aviso-texto">{t('kanban.ficha.followup.desligado')}</small></div>}
            </div>
          ) : followup?.ultimo && (
            <small className="suave pequeno">{t(`kanban.ficha.followup.ultimo.${followup.ultimo.status}`, { toques: followup.ultimo.etapa, quando: tempoDesde(followup.ultimo.encerrado_em) })}</small>
          )}

          {lead.followup_overdue && (
            <div className="aviso-followup"><TriangleAlert size={15} /> Sem contato {tempoDesde(lead.last_activity_at)} — limite é {horas} h.</div>
          )}

          {semHorario && (
            <div className="aviso-reuniao">
              <CalendarDays size={15} /> <b>{t('kanban.ficha.agendouFormulario')}</b>
              <div>{t('kanban.ficha.agendouSemHorario')}</div>
              {semHorario.booked_at && <small className="suave">Agendou em {dataHoraLonga(semHorario.booked_at)}</small>}
            </div>
          )}
          {reuniao && (
            <div className="aviso-reuniao">
              <CalendarDays size={15} /> <b>{reuniaoFutura ? 'Reunião agendada' : reuniao.no_show ? t('kanban.ficha.noShow.reuniaoPerdida') : 'Reunião que já passou'}</b> — {reuniao.event_name}
              <div><b>{dataHoraLonga(reuniao.start_time)}</b>{reuniaoFutura ? ` · ${dataCurta(reuniao.start_time)}` : ''}
                {/^https?:\/\//i.test(reuniao.join_url || '') && <> · <a href={reuniao.join_url} target="_blank" rel="noreferrer">link da reunião</a></>}
              </div>
              {reuniao.booked_at && <small className="suave">Agendou em {dataHoraLonga(reuniao.booked_at)}</small>}
              {reuniaoFutura && reuniao.lembrete_segurado && (
                <div className="lembrete-segurado">
                  <span><BellRing size={13} /> {t('kanban.ficha.lembreteSegurado', { marco: t(`ia.lembretes.marco.${reuniao.lembrete_segurado}`) })}</span>
                  {/^https?:\/\//i.test(reuniao.join_url || '') && pode(user, 'whatsapp') && (
                    <button type="button" className="btn btn-pequeno" title={t('kanban.ficha.colocarLinkDica')}
                      onClick={() => preencherMensagem(`l:${leadId}`, t('kanban.ficha.textoLink', { quando: dataCurta(reuniao.start_time), link: reuniao.join_url }))}>
                      {t('kanban.ficha.colocarLink')}
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
          {reuniaoCancelada && (
            <div className="aviso-reuniao">
              <CalendarDays size={15} /> <b>Reunião cancelada</b> — {reuniaoCancelada.event_name}{reuniaoCancelada.start_time ? ` (${dataHoraLonga(reuniaoCancelada.start_time)})` : ''}
            </div>
          )}

          {comConversa && pode(user, 'whatsapp') && (
            <>
              <h4>WhatsApp</h4>
              <Conversa chave={`l:${leadId}`} nome={lead.name || formatarTelefone(lead.phone)} onEnviado={aposEnviarMensagem} numeroPreferido={numeroPreferido} />
            </>
          )}

          {!dentroDoDirect && <BlocoInstagram lead={lead} user={user} />}

          <ObservacoesFixas key={leadId} leadId={leadId} inicial={lead.notes} />

          <div className="acoes">
            <button className="btn" onClick={registrarContato} disabled={salvando} title="Para contatos fora do WhatsApp do CRM (ligação, e-mail, reunião…)">
              <PhoneCall size={15} /> Registrar contato por outro meio
            </button>
            {comConversa && !haNumeroConectado && lead.phone && (
              <a className="btn" href={linkWhatsApp(lead.phone)} target="_blank" rel="noreferrer">Abrir no WhatsApp Web</a>
            )}
          </div>
          <p className="suave pequeno">
            {lead.last_contact_at ? `Último contato ${tempoDesde(lead.last_contact_at)} (${dataHora(lead.last_contact_at)})` : 'Nenhum contato registrado ainda'}
          </p>

          <div className="grade-2">
            <label>Etapa
              <select value={lead.stage_id} onChange={(e) => aplicar(`/leads/${leadId}`, { method: 'PATCH', body: { stage_id: Number(e.target.value) } })}>
                {stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </label>
            <label>Responsável
              <select value={lead.owner_id || ''} onChange={(e) => aplicar(`/leads/${leadId}`, { method: 'PATCH', body: { owner_id: e.target.value ? Number(e.target.value) : null } })}>
                <option value="">Ninguém</option>
                {users.filter((u) => u.active || u.id === lead.owner_id).map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </label>
          </div>

          <h4>Anotações</h4>
          <form className="nova-nota" onSubmit={adicionarNota}>
            <input placeholder="Escreva uma anotação…" value={nota} onChange={(e) => setNota(e.target.value)} />
            <button className="btn" disabled={!nota.trim() || salvando}>Adicionar</button>
          </form>

          {respostas.length > 0 && (
            <>
              <h4>{lead.extra.origem_respostas === 'instagram' ? t('kanban.ficha.respostasInstagram') : <>Respostas do formulário{lead.extra.formulario ? ` — ${lead.extra.formulario}` : ''}</>}</h4>
              {lead.extra.parcial && (
                <p className="aviso-parcial"><CircleDashed size={14} /> Formulário incompleto: a pessoa começou e não terminou. Estas são as respostas até onde ela parou.</p>
              )}
              <dl className="respostas">
                {respostas.map((r) => (
                  <div key={r.id || r.pergunta}><dt>{r.pergunta}</dt><dd>{r.resposta || '—'}</dd></div>
                ))}
              </dl>
            </>
          )}
          {(Object.keys(utm).length > 0 || Object.keys(variaveis).length > 0 || etiquetasLocal.length > 0) && (
            <div className="utms">
              {etiquetasLocal.map(([k, texto], i) => (
                <span key={`l-${k}`} className="tag tag-local" title={t('kanban.local.dica')}>{i === 0 && <MapPin size={11} strokeWidth={2} />} {texto}</span>
              ))}
              {Object.entries(variaveis).map(([k, v]) => <span key={`v-${k}`} className="tag tag-variavel">{k === 'score' ? 'pontuação' : k}: {v}</span>)}
              {Object.entries(utm).map(([k, v]) => <span key={k} className="tag">{k.replace('utm_', '')}: {v}</span>)}
            </div>
          )}
          {lead.extra?.analise_ia && (
            <details className="analise-ia">
              <summary>Análise de IA do Yay! Forms</summary>
              <p>{lead.extra.analise_ia}</p>
            </details>
          )}

          <h4>Dados</h4>
          <div className="grade-2">
            <label>Nome<input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <label>Telefone<input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} /></label>
            <label>E-mail<input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></label>
            <label>Empresa<input value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} /></label>
          </div>
          {mudou && <button className="btn btn-ouro" onClick={salvarDados} disabled={salvando}>Salvar alterações</button>}

          <h4>Histórico</h4>
          <ol className="linha-tempo">
            {eventos.map((ev) => (
              <li key={ev.id} className={`ev-${ev.type}`}>
                <div>{(DESCRICAO[ev.type] || (() => ev.type))(ev.data || {}, t)}</div>
                <small>{dataHora(ev.created_at)}{ev.user_name ? ` · ${ev.user_name}` : ' · sistema'}</small>
              </li>
            ))}
          </ol>

          {anterior.length > 0 && (
            <button type="button" className="btn btn-pequeno" onClick={() => setVerAnterior(true)}>
              <IconeHistorico size={13} /> {t('ambientes.ficha.historicoAnterior', { n: anterior.reduce((a, x) => a + x.mensagens.length, 0) })}
            </button>
          )}
          <div className="acoes-linha">
            {pode(user, 'leads_editar') && (
              <button type="button" className="btn btn-pequeno" onClick={abrirTransferir} disabled={salvando}>
                <ArrowRightLeft size={13} /> {t('ambientes.transferir.botao')}
              </button>
            )}
            {pode(user, 'leads_excluir') && onExcluido && <button className="btn btn-perigo" onClick={excluir}>Excluir lead</button>}
          </div>
        </div>
      )}
      {verAnterior && (
        <Modal titulo={t('ambientes.ficha.historicoTitulo')} onFechar={() => setVerAnterior(false)} largo>
          <p className="suave pequeno">{t('ambientes.ficha.historicoExplica')}</p>
          {anterior.map((n) => (
            <div key={n.numero}>
              <h4>{n.numero}</h4>
              <div className="amb-historico">
                {n.mensagens.map((m) => (
                  <div key={m.id} className={`msg ${m.from_me ? 'minha' : ''}`}>
                    {m.texto || `[${m.tipo}]`}
                    <small>{dataHora(m.timestamp)}</small>
                  </div>
                ))}
              </div>
            </div>
          ))}
        </Modal>
      )}
      {transferir && (
        <Modal titulo={t('ambientes.transferir.titulo', { nome: lead?.name || '' })} onFechar={() => setTransferir(null)}>
          <div className="perm-corpo">
            <p className="suave pequeno">{t('ambientes.transferir.explica')}</p>
            <label>{t('ambientes.transferir.destino')}
              <select value={transferir.destino} onChange={(e) => setTransferir({ ...transferir, destino: e.target.value })}>
                <option value="">{t('ambientes.transferir.escolha')}</option>
                {transferir.destinos.map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
              </select>
            </label>
            <label className="dp-check">
              <input type="checkbox" checked={transferir.primeiro} onChange={(e) => setTransferir({ ...transferir, primeiro: e.target.checked })} />
              <span>{t('ambientes.transferir.primeiroContato')}</span>
            </label>
            <div className="acoes-linha">
              <button type="button" className="btn" onClick={() => setTransferir(null)}>{t('ambientes.cancelar')}</button>
              <button type="button" className="btn btn-ouro" disabled={!transferir.destino || salvando} onClick={confirmarTransferir}>{t('ambientes.transferir.confirmar')}</button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
