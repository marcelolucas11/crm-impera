// Kanban de grupos (WhatsApp → botão "Grupos"): organiza os grupos de clientes em colunas.
// Cada usuário tem o SEU kanban: colunas, tags, a ordem dos grupos e os ocultos são dele (servidor: migração 028).
// Os comentários são da equipe (todos veem). Todo grupo do WhatsApp entra sozinho em "Novos grupos"; arrastar leva
// para uma coluna (e na ordem que quiser).
// Clicar no cartão abre o painel do grupo: a conversa do grupo (ler e responder sem sair do kanban) e, ao lado, a
// ficha com coluna, tags e comentários. Ler não dá o visto: o grupo só fica como lido quando alguém envia mensagem.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, SquareKanban, Search, Plus, MoreHorizontal, Pencil, Trash2, ChevronLeft, ChevronRight, MessageSquare, X,
  EyeOff, Eye, Tags, Check, Send, ExternalLink, PanelRightOpen, PanelRightClose, UserRound,
  Paperclip, Download, FileText,
} from 'lucide-react';
import { api } from '../../api.js';
import { rota } from '../../base.js';
import { useT } from '../../i18n/index.jsx';
import { useEvento, itensDoAviso } from '../../tempoReal.js';
import { tempoDesde, dataHora } from '../../utils.js';
import { pode } from '../../permissoes.js';
import Avatar from '../Avatar.jsx';
import Modal from '../Modal.jsx';
import Conversa, { enviarArquivo } from '../Conversa.jsx';
import { tamanhoArquivo } from '../chat/Mensagem.jsx';
import { FotoUsuario } from '../FotoUsuario.jsx';
import { ChipWhatsApp } from '../SeletoresRapidos.jsx';
import './grupos.css';

const ler = (k, padrao) => { try { return localStorage.getItem(k) ?? padrao; } catch { return padrao; } };
const gravar = (k, v) => { try { localStorage.setItem(k, v); } catch { /* sem armazenamento */ } };

// Os WhatsApps são separados: cada número guarda a sua cópia das mensagens do grupo. As não lidas do cartão são as do
// WhatsApp escolhido no topo; se o grupo não está nesse número, as do número em que ele está.
function numerosDoCard(card) {
  return Object.entries(card.numeros || {}).sort((a, b) => String(b[1].ultima_em || '').localeCompare(String(a[1].ultima_em || ''))).map(([id]) => id);
}
function naoLidasDoCard(card, numero) {
  const porNumero = card.numeros || {};
  if (numero && porNumero[numero]) return porNumero[numero].nao_lidas || 0;
  const valores = Object.values(porNumero);
  return valores.length ? Math.max(...valores.map((n) => n.nao_lidas || 0)) : card.nao_lidas || 0;
}

export const CORES = ['#d7b870', '#e5634b', '#e0a050', '#4fbf73', '#2bb48a', '#3987e5', '#7fb2ff', '#b07cf0', '#ff6b8b', '#9a9aa3'];
const NOVOS = 'novos'; // coluna fixa "Novos grupos" (coluna_id = null no servidor)
const idDaColuna = (c) => (c === NOVOS ? null : c);
const chaveColuna = (id) => (id === null || id === undefined ? NOVOS : id);

// Chip de tag com a cor escolhida
export function ChipTag({ tag, onRemover, t }) {
  if (!tag) return null;
  return (
    <span className="gk-tag" style={{ '--tag': tag.cor }}>
      <span className="gk-tag-ponto" />{tag.nome}
      {onRemover && (
        <button type="button" onClick={(e) => { e.stopPropagation(); onRemover(); }} aria-label={t('whatsapp.grupos.tirarTag', { nome: tag.nome })}><X size={11} /></button>
      )}
    </span>
  );
}

// Escolher cor: paleta pronta + qualquer outra cor
function SeletorCor({ valor, aoMudar, t }) {
  return (
    <div className="gk-cores" role="radiogroup" aria-label={t('whatsapp.grupos.cor')}>
      {CORES.map((c) => (
        <button type="button" key={c} className={`gk-cor ${valor?.toLowerCase() === c ? 'ativa' : ''}`} style={{ background: c }}
          onClick={() => aoMudar(c)} aria-label={c} aria-checked={valor?.toLowerCase() === c} role="radio" />
      ))}
      <label className="gk-cor gk-cor-livre" title={t('whatsapp.grupos.outraCor')}>
        <input type="color" value={valor || CORES[0]} onChange={(e) => aoMudar(e.target.value)} />
      </label>
    </div>
  );
}

function textoUltima(u, t) {
  if (!u) return null;
  if (u.apagada) return t('whatsapp.grupos.msgApagada');
  const chave = `whatsapp.grupos.tipo.${u.tipo}`;
  const rotulo = t(chave);
  const corpo = u.texto || (rotulo === chave ? u.tipo || '' : rotulo);
  return `${u.minha ? t('whatsapp.grupos.voce') : u.autor || ''}${u.minha || u.autor ? ': ' : ''}${corpo}`;
}

function Cartao({ card, tagsPorId, naoLidas, aberto, onAbrir, onArrastar, onSobre, marcaAntes, t }) {
  return (
    <article
      className={`cartao gk-cartao ${card.oculto ? 'gk-oculto' : ''} ${marcaAntes ? 'gk-antes' : ''} ${aberto ? 'gk-aberto' : ''}`}
      aria-current={aberto || undefined}
      draggable
      onDragStart={(e) => { e.dataTransfer.setData('text/plain', card.jid); e.dataTransfer.effectAllowed = 'move'; onArrastar(card.jid); }}
      onDragEnd={() => onArrastar(null)}
      onDragOver={(e) => onSobre(e, card)}
      onClick={() => onAbrir(card.jid)}
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === 'Enter') onAbrir(card.jid); }}
    >
      <div className="gk-cartao-topo">
        <Avatar chave={card.chave} nome={card.nome} tamanho={34} grupo />
        <b className="gk-cartao-nome">{card.nome}</b>
        {naoLidas > 0 && <span className="gk-nao-lidas" title={t('whatsapp.grupos.naoLidas', { n: naoLidas })}>{naoLidas}</span>}
      </div>
      {card.tags.length > 0 && (
        <div className="gk-tags">{card.tags.map((id) => <ChipTag key={id} tag={tagsPorId.get(id)} t={t} />)}</div>
      )}
      {card.ultima && <p className="gk-ultima">{textoUltima(card.ultima, t)}</p>}
      {card.ultimo_comentario && (
        <p className="gk-ultimo-comentario"><MessageSquare size={12} /> <b>{card.ultimo_comentario.autor}:</b> {card.ultimo_comentario.texto}
          {card.ultimo_comentario.arquivos && <> <Paperclip size={11} /> {card.ultimo_comentario.arquivos}</>}</p>
      )}
      <footer className="gk-cartao-rodape">
        <span>{card.ultima_em ? tempoDesde(card.ultima_em) : t('whatsapp.grupos.semMensagens')}</span>
        {card.comentarios > 0 && <span className="gk-cont-coment" title={t('whatsapp.grupos.comentariosN', { n: card.comentarios })}><MessageSquare size={12} /> {card.comentarios}</span>}
        {card.oculto && <span className="gk-cont-coment"><EyeOff size={12} /> {t('whatsapp.grupos.ocultoCurto')}</span>}
      </footer>
    </article>
  );
}

function MenuColuna({ coluna, primeira, ultima, onRenomear, onCor, onMover, onExcluir, t }) {
  const [aberto, setAberto] = useState(false);
  const ref = useRef(null);
  useEffect(() => {
    if (!aberto) return undefined;
    const fora = (e) => { if (!ref.current?.contains(e.target)) setAberto(false); };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [aberto]);
  return (
    <div className="gk-menu-coluna" ref={ref}>
      <button type="button" className="botao-icone" onClick={() => setAberto(!aberto)} aria-label={t('whatsapp.grupos.opcoesColuna', { nome: coluna.nome })}><MoreHorizontal size={17} /></button>
      {aberto && (
        <div className="menu-conversa gk-menu">
          <button type="button" onClick={() => { setAberto(false); onRenomear(); }}><Pencil size={15} /> {t('whatsapp.grupos.renomear')}</button>
          <div className="gk-menu-cores">
            <small>{t('whatsapp.grupos.cor')}</small>
            <SeletorCor valor={coluna.cor} aoMudar={(c) => onCor(c)} t={t} />
          </div>
          {!primeira && <button type="button" onClick={() => { setAberto(false); onMover(-1); }}><ChevronLeft size={15} /> {t('whatsapp.grupos.moverEsquerda')}</button>}
          {!ultima && <button type="button" onClick={() => { setAberto(false); onMover(1); }}><ChevronRight size={15} /> {t('whatsapp.grupos.moverDireita')}</button>}
          <button type="button" className="gk-perigo" onClick={() => { setAberto(false); onExcluir(); }}><Trash2 size={15} /> {t('whatsapp.grupos.excluirColuna')}</button>
        </div>
      )}
    </div>
  );
}

function NomeEditavel({ valor, editando, aoSalvar, aoCancelar, placeholder }) {
  const [texto, setTexto] = useState(valor || '');
  useEffect(() => setTexto(valor || ''), [valor, editando]);
  if (!editando) return null;
  return (
    <form className="gk-nome-form" onSubmit={(e) => { e.preventDefault(); if (texto.trim()) aoSalvar(texto.trim()); }}>
      <input autoFocus value={texto} maxLength={40} placeholder={placeholder} onChange={(e) => setTexto(e.target.value)}
        onBlur={() => (texto.trim() && texto.trim() !== valor ? aoSalvar(texto.trim()) : aoCancelar())}
        onKeyDown={(e) => { if (e.key === 'Escape') aoCancelar(); }} />
    </form>
  );
}

// ------------------------------------------------------------------ ficha do grupo

const MAX_ARQUIVOS = 10; // por comentário (o servidor confere)
const temArquivos = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
const extensaoDe = (nome) => (/\.([a-z0-9]{1,5})$/i.exec(nome || '')?.[1] || '').toUpperCase();
// Tipos que o servidor deixa abrir na tela (os outros são sempre baixados)
const abreNaTela = (mime) => /^(application\/pdf|image\/(jpeg|png|webp|gif|avif)|audio\/|video\/)/i.test(mime || '');

// Arquivo de um comentário: clicar no nome abre (PDF, imagem...) ou baixa; a seta sempre baixa
function AnexoComentario({ anexo, podeApagar, onApagar, t }) {
  const url = rota(`/api/grupos/anexos/${anexo.id}`);
  const abre = abreNaTela(anexo.mime);
  return (
    <div className="gk-anexo">
      <a className="gk-anexo-nome" href={abre ? url : `${url}?download=1`} {...(abre ? { target: '_blank', rel: 'noreferrer' } : {})} title={anexo.nome}>
        <span className="gk-anexo-tipo">{extensaoDe(anexo.nome) || <FileText size={14} />}</span>
        <span className="gk-anexo-info"><b>{anexo.nome}</b><small>{tamanhoArquivo(anexo.tamanho)}</small></span>
      </a>
      <a className="gk-anexo-botao" href={`${url}?download=1`} title={t('whatsapp.grupos.baixar')} aria-label={t('whatsapp.grupos.baixarArquivo', { nome: anexo.nome })}><Download size={15} /></a>
      {podeApagar && (
        <button type="button" className="gk-anexo-botao" onClick={onApagar} title={t('whatsapp.grupos.apagar')} aria-label={t('whatsapp.grupos.apagarArquivo', { nome: anexo.nome })}><Trash2 size={14} /></button>
      )}
    </div>
  );
}

function Comentarios({ jid, user, versao, aoErro, t }) {
  const [lista, setLista] = useState(null);
  const [texto, setTexto] = useState('');
  const [editando, setEditando] = useState(null);
  const [enviando, setEnviando] = useState(false);
  const [arquivos, setArquivos] = useState([]); // escolhidos, ainda não publicados: { chave, arquivo, anexo (já no servidor) }
  const [progresso, setProgresso] = useState(null); // { chave, pct }
  const [soltando, setSoltando] = useState(false);
  const inputRef = useRef(null);
  const listaRef = useRef(null);
  const carregar = useCallback(() => {
    api(`/grupos/cards/${encodeURIComponent(jid)}/comentarios`).then((d) => setLista(d.comentarios)).catch((e) => aoErro(e.message));
  }, [jid, aoErro]);
  useEffect(() => { setLista(null); carregar(); }, [carregar]);
  useEffect(() => { if (versao) carregar(); }, [versao]); // eslint-disable-line react-hooks/exhaustive-deps
  // Rola só a lista de comentários até o mais novo (scrollIntoView rolava o kanban inteiro para o lado)
  useEffect(() => { const el = listaRef.current; if (el) el.scrollTop = el.scrollHeight; }, [lista?.length]);

  // Trocar de grupo descarta o que não foi publicado (o arquivo não pode ir parar em outro grupo)
  const jidAtual = useRef(jid);
  useEffect(() => { jidAtual.current = jid; setArquivos([]); setProgresso(null); setSoltando(false); }, [jid]);

  const escolher = (lista) => {
    const novos = [...(lista || [])];
    if (!novos.length || enviando) return;
    if (arquivos.length + novos.length > MAX_ARQUIVOS) aoErro(t('whatsapp.grupos.maxArquivos', { n: MAX_ARQUIVOS }));
    setArquivos((a) => [...a, ...novos.map((arquivo) => ({ chave: `${Date.now()}-${Math.random()}`, arquivo, anexo: null }))].slice(0, MAX_ARQUIVOS));
  };

  const enviar = async (e) => {
    e?.preventDefault();
    if ((!texto.trim() && !arquivos.length) || enviando) return;
    setEnviando(true);
    try {
      const ids = [];
      for (const item of arquivos) {
        let { anexo } = item;
        if (!anexo) {
          setProgresso({ chave: item.chave, pct: 0 });
          const p = new URLSearchParams({ nome: item.arquivo.name || 'arquivo', mime: item.arquivo.type || 'application/octet-stream' });
          anexo = (await enviarArquivo(rota(`/api/grupos/anexos?${p}`), item.arquivo, (pct) => setProgresso({ chave: item.chave, pct }))).anexo;
          // Se um dos próximos falhar, este não precisa subir de novo
          setArquivos((a) => a.map((x) => (x.chave === item.chave ? { ...x, anexo } : x)));
        }
        ids.push(anexo.id);
      }
      const d = await api(`/grupos/cards/${encodeURIComponent(jid)}/comentarios`, { method: 'POST', body: { texto, anexos: ids } });
      setTexto((atual) => (atual === texto ? '' : atual));
      if (jidAtual.current !== jid) return; // já está em outro grupo: o comentário foi publicado no certo
      setLista(d.comentarios);
      setArquivos([]);
    } catch (err) { aoErro(err.message); } finally { setEnviando(false); setProgresso(null); }
  };
  const salvarEdicao = async (c, novo) => {
    try {
      const d = await api(`/grupos/comentarios/${c.id}`, { method: 'PATCH', body: { texto: novo } });
      setLista(d.comentarios);
      setEditando(null);
    } catch (err) { aoErro(err.message); }
  };
  const apagar = async (c) => {
    if (!confirm(t('whatsapp.grupos.apagarComentarioConfirmar'))) return;
    try { setLista((await api(`/grupos/comentarios/${c.id}`, { method: 'DELETE' })).comentarios); } catch (err) { aoErro(err.message); }
  };
  const apagarAnexo = async (a) => {
    if (!confirm(t('whatsapp.grupos.apagarArquivoConfirmar', { nome: a.nome }))) return;
    try { setLista((await api(`/grupos/anexos/${a.id}`, { method: 'DELETE' })).comentarios); } catch (err) { aoErro(err.message); }
  };
  const pode = (c) => c.user_id === user?.id || user?.role === 'admin';

  return (
    <div className="gk-comentarios">
      <h4><MessageSquare size={14} /> {t('whatsapp.grupos.comentarios')}</h4>
      <p className="gk-dica">{t('whatsapp.grupos.comentariosDica')}</p>
      {lista === null ? <div className="carregando" /> : !lista.length ? (
        <p className="gk-vazio-comentarios">{t('whatsapp.grupos.semComentarios')}</p>
      ) : (
        <ul className="gk-lista-comentarios" ref={listaRef}>
          {lista.map((c) => (
            <li key={c.id}>
              <FotoUsuario usuario={{ id: c.user_id, name: c.autor || '?', foto: c.autor_foto }} tamanho={26} titulo="" />
              <div className="gk-comentario-corpo">
                <div className="gk-comentario-topo">
                  <b>{c.autor || t('whatsapp.grupos.usuarioRemovido')}</b>
                  <small title={dataHora(c.created_at)}>{tempoDesde(c.created_at)}{c.editado_em ? ` · ${t('whatsapp.grupos.editado')}` : ''}</small>
                  {pode(c) && editando !== c.id && (
                    <span className="gk-comentario-acoes">
                      <button type="button" onClick={() => setEditando(c.id)} aria-label={t('whatsapp.grupos.editar')}><Pencil size={12} /></button>
                      <button type="button" onClick={() => apagar(c)} aria-label={t('whatsapp.grupos.apagar')}><Trash2 size={12} /></button>
                    </span>
                  )}
                </div>
                {editando === c.id ? (
                  <EditarComentario valor={c.texto} podeVazio={c.anexos?.length > 0} aoSalvar={(n) => salvarEdicao(c, n)} aoCancelar={() => setEditando(null)} t={t} />
                ) : c.texto && <p>{c.texto}</p>}
                {c.anexos?.length > 0 && (
                  <div className="gk-anexos">
                    {c.anexos.map((a) => <AnexoComentario key={a.id} anexo={a} podeApagar={pode(c)} onApagar={() => apagarAnexo(a)} t={t} />)}
                  </div>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <form className={`gk-novo-comentario ${soltando ? 'soltando' : ''}`} onSubmit={enviar}
        onDragOver={(e) => { if (temArquivos(e)) { e.preventDefault(); setSoltando(true); } }}
        onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setSoltando(false); }}
        onDrop={(e) => { if (temArquivos(e)) { e.preventDefault(); setSoltando(false); escolher(e.dataTransfer.files); } }}>
        <textarea value={texto} onChange={(e) => setTexto(e.target.value)} placeholder={t('whatsapp.grupos.escrevaComentario')} rows={3} maxLength={4000}
          onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) enviar(e); }} />
        {arquivos.length > 0 && (
          <div className="gk-anexos">
            {arquivos.map((x) => (
              <div className="gk-anexo" key={x.chave}>
                <span className="gk-anexo-nome" title={x.arquivo.name}>
                  <span className="gk-anexo-tipo">{extensaoDe(x.arquivo.name) || <FileText size={14} />}</span>
                  <span className="gk-anexo-info"><b>{x.arquivo.name}</b>
                    <small>{progresso?.chave === x.chave ? t('whatsapp.grupos.enviandoArquivo', { pct: progresso.pct }) : tamanhoArquivo(x.arquivo.size)}</small></span>
                </span>
                {!enviando && (
                  <button type="button" className="gk-anexo-botao" onClick={() => setArquivos((a) => a.filter((y) => y.chave !== x.chave))}
                    aria-label={t('whatsapp.grupos.tirarArquivo', { nome: x.arquivo.name })}><X size={14} /></button>
                )}
                {progresso?.chave === x.chave && <span className="gk-anexo-barra" style={{ width: `${progresso.pct}%` }} />}
              </div>
            ))}
          </div>
        )}
        <input ref={inputRef} type="file" multiple hidden onChange={(e) => { escolher(e.target.files); e.target.value = ''; }} />
        <div className="gk-novo-acoes">
          <button type="button" className="btn btn-pequeno" onClick={() => inputRef.current?.click()} disabled={enviando || arquivos.length >= MAX_ARQUIVOS} title={t('whatsapp.grupos.anexarDica')}>
            <Paperclip size={13} /> {t('whatsapp.grupos.anexar')}
          </button>
          <button type="submit" className="btn btn-ouro btn-pequeno" disabled={(!texto.trim() && !arquivos.length) || enviando}><Send size={13} /> {t('whatsapp.grupos.comentar')}</button>
        </div>
      </form>
    </div>
  );
}

function EditarComentario({ valor, podeVazio, aoSalvar, aoCancelar, t }) {
  const [texto, setTexto] = useState(valor);
  return (
    <div className="gk-editar-comentario">
      <textarea autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} rows={3} maxLength={4000}
        onKeyDown={(e) => { if (e.key === 'Escape') aoCancelar(); if (e.key === 'Enter' && (e.ctrlKey || e.metaKey) && (texto.trim() || podeVazio)) aoSalvar(texto.trim()); }} />
      <div className="acoes-linha">
        <button type="button" className="btn btn-ouro btn-pequeno" disabled={!texto.trim() && !podeVazio} onClick={() => aoSalvar(texto.trim())}><Check size={13} /> {t('whatsapp.grupos.salvar')}</button>
        <button type="button" className="btn btn-pequeno" onClick={aoCancelar}>{t('whatsapp.grupos.cancelar')}</button>
      </div>
    </div>
  );
}

function SeletorTags({ card, tags, aoMudar, aoCriar, t }) {
  const [aberto, setAberto] = useState(false);
  const [nome, setNome] = useState('');
  const [cor, setCor] = useState(CORES[0]);
  const ref = useRef(null);
  useEffect(() => {
    if (!aberto) return undefined;
    const fora = (e) => { if (!ref.current?.contains(e.target)) setAberto(false); };
    document.addEventListener('mousedown', fora);
    return () => document.removeEventListener('mousedown', fora);
  }, [aberto]);
  const marcadas = new Set(card.tags);
  const alternar = (id) => aoMudar(marcadas.has(id) ? card.tags.filter((x) => x !== id) : [...card.tags, id]);
  const criar = async (e) => {
    e.preventDefault();
    const id = await aoCriar(nome, cor);
    if (id) { aoMudar([...card.tags, id]); setNome(''); }
  };
  return (
    <div className="gk-seletor-tags" ref={ref}>
      <button type="button" className="gk-mais-tag" onClick={() => setAberto(!aberto)}><Plus size={13} /> {t('whatsapp.grupos.tag')}</button>
      {aberto && (
        <div className="menu-conversa gk-menu gk-menu-tags">
          {tags.length ? tags.map((tag) => (
            <button type="button" key={tag.id} onClick={() => alternar(tag.id)}>
              <span className={`gk-check ${marcadas.has(tag.id) ? 'marcado' : ''}`}>{marcadas.has(tag.id) && <Check size={11} />}</span>
              <ChipTag tag={tag} t={t} />
            </button>
          )) : <p className="menu-vazio">{t('whatsapp.grupos.semTags')}</p>}
          <form className="gk-criar-tag" onSubmit={criar}>
            <small>{t('whatsapp.grupos.criarTag')}</small>
            <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder={t('whatsapp.grupos.nomeTag')} maxLength={30} />
            <SeletorCor valor={cor} aoMudar={setCor} t={t} />
            <button type="submit" className="btn btn-ouro btn-pequeno" disabled={!nome.trim()}><Plus size={13} /> {t('whatsapp.grupos.criarEPor')}</button>
          </form>
        </div>
      )}
    </div>
  );
}

function FichaGrupo({ card, colunas, tags, tagsPorId, user, versaoComentarios, onRecolher, onMover, onTags, onCriarTag, onOcultar, aoErro, t }) {
  return (
    <aside className="gk-ficha" aria-label={t('whatsapp.grupos.fichaDe', { nome: card.nome })}>
      <header className="gk-ficha-topo">
        <b>{t('whatsapp.grupos.ficha')}</b>
        <button type="button" className="botao-icone" onClick={onRecolher} aria-label={t('whatsapp.grupos.recolherFicha')} title={t('whatsapp.grupos.recolherFicha')}>
          <PanelRightClose size={17} />
        </button>
      </header>
      <div className="gk-ficha-corpo">
        <label className="gk-campo">
          <span>{t('whatsapp.grupos.coluna')}</span>
          <select value={chaveColuna(card.coluna_id)} onChange={(e) => onMover(card.jid, e.target.value === NOVOS ? null : Number(e.target.value))}>
            <option value={NOVOS}>{t('whatsapp.grupos.novos')}</option>
            {colunas.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}
          </select>
        </label>

        <div className="gk-campo">
          <span>{t('whatsapp.grupos.tags')}</span>
          <div className="gk-tags gk-tags-ficha">
            {card.tags.map((id) => <ChipTag key={id} tag={tagsPorId.get(id)} t={t} onRemover={() => onTags(card.jid, card.tags.filter((x) => x !== id))} />)}
            <SeletorTags card={card} tags={tags} aoMudar={(ids) => onTags(card.jid, ids)} aoCriar={onCriarTag} t={t} />
          </div>
        </div>

        <Comentarios jid={card.jid} user={user} versao={versaoComentarios} aoErro={aoErro} t={t} />

        <button type="button" className="btn btn-pequeno gk-ocultar" onClick={() => onOcultar(card.jid, !card.oculto)}>
          {card.oculto ? <><Eye size={13} /> {t('whatsapp.grupos.mostrarNoKanban')}</> : <><EyeOff size={13} /> {t('whatsapp.grupos.ocultar')}</>}
        </button>
        <small className="gk-dica">{t('whatsapp.grupos.ocultarDica')}</small>
      </div>
    </aside>
  );
}

// Conversa do grupo dentro do kanban: lê e responde sem voltar para a tela de conversas.
// Responde pelo WhatsApp escolhido no topo (se ele está no grupo); com o grupo em mais de um número, dá para trocar aqui.
function ChatGrupo({ card, user, numeros, numeroTopo, fichaAberta, onFicha, onFechar, onTelaCheia, onEnviado, t }) {
  const doGrupo = numerosDoCard(card);
  const [escolhido, setEscolhido] = useState('');
  useEffect(() => setEscolhido(''), [card.jid]);
  const numero = (escolhido && doGrupo.includes(escolhido) ? escolhido : '')
    || (doGrupo.includes(String(numeroTopo)) ? String(numeroTopo) : doGrupo[0] || String(numeroTopo || ''));
  const nomeNumero = (id) => (numeros || []).find((n) => String(n.id) === String(id))?.name || '';
  const opcoes = doGrupo.filter((id) => (numeros || []).some((n) => String(n.id) === id));

  return (
    <section className="gk-chat" aria-label={card.nome}>
      <header className="gk-chat-topo">
        <button type="button" className="botao-icone gk-chat-voltar" onClick={onFechar} aria-label={t('whatsapp.grupos.fechar')}><ArrowLeft size={19} /></button>
        <Avatar chave={card.chave} nome={card.nome} tamanho={38} grupo />
        <div className="gk-chat-nome">
          <b title={card.nome}>{card.nome}</b>
          <small title={t('whatsapp.grupos.vistoDica')}>
            {/* Com o seletor de número ao lado, o nome do número já aparece nele */}
            {opcoes.length > 1 ? '' : `${numero ? t('whatsapp.grupos.respondendoPor', { nome: nomeNumero(numero) }) : t('whatsapp.grupos.semMensagens')} · `}
            <EyeOff size={11} className="gk-icone-visto" /> {t('whatsapp.grupos.vistoCurto')}
          </small>
        </div>
        {opcoes.length > 1 && (
          <div className="gk-chat-numeros" role="radiogroup" aria-label={t('whatsapp.grupos.responderPor')} title={t('whatsapp.grupos.responderPor')}>
            {opcoes.map((id) => (
              <button type="button" key={id} role="radio" aria-checked={id === numero} className={id === numero ? 'ativo' : ''} onClick={() => setEscolhido(id)}>
                {nomeNumero(id)}
                {card.numeros?.[id]?.nao_lidas > 0 && <span className="gk-nao-lidas gk-nao-lidas-mini">{card.numeros[id].nao_lidas}</span>}
              </button>
            ))}
          </div>
        )}
        <button type="button" className="botao-icone" onClick={() => onTelaCheia(numero)} title={t('whatsapp.grupos.telaCheia')} aria-label={t('whatsapp.grupos.telaCheia')}>
          <ExternalLink size={18} />
        </button>
        <button type="button" className={`botao-icone ${fichaAberta ? 'ativo' : ''}`} onClick={onFicha}
          title={fichaAberta ? t('whatsapp.grupos.recolherFicha') : t('whatsapp.grupos.mostrarFicha')} aria-label={fichaAberta ? t('whatsapp.grupos.recolherFicha') : t('whatsapp.grupos.mostrarFicha')}>
          {fichaAberta ? <PanelRightClose size={18} /> : <PanelRightOpen size={18} />}
        </button>
        <button type="button" className="botao-icone gk-chat-fechar" onClick={onFechar} aria-label={t('whatsapp.grupos.fechar')} title={t('whatsapp.grupos.fechar')}><X size={18} /></button>
      </header>
      <Conversa
        chave={card.chave}
        nome={card.nome}
        cheia
        numeroPreferido={numero}
        numeroFixo={numero}
        podeApagarDoCrm={pode(user, 'whatsapp_apagar')}
        jids={[card.jid]}
        onEnviado={onEnviado}
      />
    </section>
  );
}

// Painel do grupo aberto: conversa + ficha (lado a lado em tela larga; em tela estreita a ficha abre por cima)
function PainelGrupo({ card, fichaAberta, setFichaAberta, onFechar, ...props }) {
  const { t } = props;
  // Esc fecha o painel, mas não quando está digitando ou com algo aberto por cima (menu, emoji, prévia, imagem...)
  useEffect(() => {
    const esc = (e) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      if (e.target?.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      if (document.querySelector('.gk-menu, .fundo-modal, .menu-mensagem, .menu-conversa, .painel-expressoes, .visualizador, .previa-arquivos, .seletor-emoji-mart, .barra-selecao')) return;
      onFechar();
    };
    window.addEventListener('keydown', esc);
    return () => window.removeEventListener('keydown', esc);
  }, [onFechar]);
  return (
    <div className={`gk-painel ${fichaAberta ? 'com-ficha' : ''}`}>
      <ChatGrupo card={card} fichaAberta={fichaAberta} onFicha={() => setFichaAberta(!fichaAberta)} onFechar={onFechar}
        user={props.user} numeros={props.numeros} numeroTopo={props.numeroTopo} onTelaCheia={props.onTelaCheia} onEnviado={props.onEnviado} t={t} />
      {fichaAberta && <FichaGrupo card={card} onRecolher={() => setFichaAberta(false)} {...props} />}
    </div>
  );
}

// ------------------------------------------------------------------ gerenciar tags

function GerenciarTags({ tags, uso, onFechar, onMudou, aoErro, t }) {
  const [nome, setNome] = useState('');
  const [cor, setCor] = useState(CORES[0]);
  const criar = async (e) => {
    e.preventDefault();
    try { await api('/grupos/tags', { method: 'POST', body: { nome, cor } }); setNome(''); onMudou(); } catch (err) { aoErro(err.message); }
  };
  const editar = async (tag, dados) => {
    try { await api(`/grupos/tags/${tag.id}`, { method: 'PATCH', body: dados }); onMudou(); } catch (err) { aoErro(err.message); }
  };
  const apagar = async (tag) => {
    if (!confirm(t('whatsapp.grupos.apagarTagConfirmar', { nome: tag.nome, n: uso.get(tag.id) || 0 }))) return;
    try { await api(`/grupos/tags/${tag.id}`, { method: 'DELETE' }); onMudou(); } catch (err) { aoErro(err.message); }
  };
  return (
    <Modal titulo={t('whatsapp.grupos.tagsTitulo')} onFechar={onFechar}>
      <div className="gk-gerenciar-tags">
        <p className="suave pequeno">{t('whatsapp.grupos.tagsExplica')}</p>
        {tags.map((tag) => (
          <div key={tag.id} className="gk-linha-tag">
            <input type="color" value={tag.cor} onChange={(e) => editar(tag, { cor: e.target.value })} aria-label={t('whatsapp.grupos.cor')} />
            <input defaultValue={tag.nome} maxLength={30} onBlur={(e) => e.target.value.trim() && e.target.value.trim() !== tag.nome && editar(tag, { nome: e.target.value.trim() })} />
            <small className="suave">{t('whatsapp.grupos.emNGrupos', { n: uso.get(tag.id) || 0 })}</small>
            <button type="button" className="botao-icone" onClick={() => apagar(tag)} aria-label={t('whatsapp.grupos.apagar')}><Trash2 size={15} /></button>
          </div>
        ))}
        <form className="gk-criar-tag gk-criar-tag-modal" onSubmit={criar}>
          <small>{t('whatsapp.grupos.criarTag')}</small>
          <div className="gk-criar-tag-linha">
            <input value={nome} onChange={(e) => setNome(e.target.value)} placeholder={t('whatsapp.grupos.nomeTag')} maxLength={30} />
            <button type="submit" className="btn btn-ouro btn-pequeno" disabled={!nome.trim()}><Plus size={13} /> {t('whatsapp.grupos.criar')}</button>
          </div>
          <SeletorCor valor={cor} aoMudar={setCor} t={t} />
          {nome.trim() && <div className="gk-previa-tag">{t('whatsapp.grupos.previa')} <ChipTag tag={{ nome: nome.trim(), cor }} t={t} /></div>}
        </form>
      </div>
    </Modal>
  );
}

// ------------------------------------------------------------------ tela

/**
 * numeros / numeroFiltro / aoMudarNumero / porNumero: o WhatsApp em que a pessoa está atuando (o mesmo da tela de
 * conversas). Vale para as não lidas dos cartões e para o número que responde na conversa do grupo.
 * onAbrirConversa({ chave, nome, grupo, numero }): abre o grupo na tela de conversas (tela cheia).
 */
export default function GruposKanban({ user, onVoltar, onAbrirConversa, numeros = null, numeroFiltro = '', aoMudarNumero, porNumero = null }) {
  const t = useT();
  // Ficha ao lado da conversa (lembrada neste navegador); em tela estreita começa recolhida
  const [fichaAberta, setFichaAbertaEstado] = useState(() => ler('gk-ficha', typeof window !== 'undefined' && window.innerWidth < 1100 ? '0' : '1') === '1');
  const setFichaAberta = (v) => { setFichaAbertaEstado(v); gravar('gk-ficha', v ? '1' : '0'); };
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [busca, setBusca] = useState('');
  const [filtroTag, setFiltroTag] = useState(null);
  const [mostrarOcultos, setMostrarOcultos] = useState(false);
  const [aberto, setAberto] = useState(null);
  const [arrastando, setArrastando] = useState(null);
  const [alvo, setAlvo] = useState(null); // { coluna, antesDe }
  const [renomeando, setRenomeando] = useState(null);
  const [novaColuna, setNovaColuna] = useState(false);
  const [gerenciarTags, setGerenciarTags] = useState(false);
  const [versaoComentarios, setVersaoComentarios] = useState(0);

  const carregar = useCallback(() => api('/grupos').then((d) => { setDados(d); setErro(''); }).catch((e) => setErro(e.message)), []);
  useEffect(() => { carregar(); }, [carregar]);

  // Tempo real: mudanças de outras pessoas no kanban e mensagens novas nos grupos
  const espera = useRef(null);
  const recarregarLogo = (ms) => { clearTimeout(espera.current); espera.current = setTimeout(carregar, ms); };
  useEffect(() => () => clearTimeout(espera.current), []);
  useEvento('grupos', (d) => {
    const itens = itensDoAviso(d);
    // Colunas, tags e posições são de cada usuário: mudança de outra pessoa só importa se for comentário (da equipe)
    if (itens.some((x) => !x?.usuario || x.usuario === user?.id)) recarregarLogo(250);
    if (itens.some((x) => x?.comentario && x?.jid === aberto)) setVersaoComentarios((v) => v + 1);
  });
  useEvento('whatsapp', (d) => {
    if (d?.historico || itensDoAviso(d).some((x) => String(x?.chat || '').endsWith('@g.us'))) recarregarLogo(1500);
  });

  const tagsPorId = useMemo(() => new Map((dados?.tags || []).map((x) => [x.id, x])), [dados]);
  const uso = useMemo(() => {
    const m = new Map();
    for (const c of dados?.cards || []) for (const id of c.tags) m.set(id, (m.get(id) || 0) + 1);
    return m;
  }, [dados]);
  const ocultos = (dados?.cards || []).filter((c) => c.oculto).length;
  const visiveis = useMemo(() => {
    const termo = busca.trim().toLowerCase();
    return (dados?.cards || []).filter((c) => {
      if (c.oculto && !mostrarOcultos) return false;
      if (filtroTag && !c.tags.includes(filtroTag)) return false;
      if (termo && !`${c.nome} ${c.ultimo_comentario?.texto || ''} ${c.ultimo_comentario?.arquivos || ''}`.toLowerCase().includes(termo)) return false;
      return true;
    });
  }, [dados, busca, filtroTag, mostrarOcultos]);
  const porColuna = useMemo(() => {
    const m = new Map([[NOVOS, []], ...(dados?.colunas || []).map((c) => [c.id, []])]);
    for (const c of visiveis) (m.get(chaveColuna(c.coluna_id)) || m.get(NOVOS)).push(c);
    return m;
  }, [dados, visiveis]);
  const cardAberto = dados?.cards.find((c) => c.jid === aberto) || null;
  const fecharPainel = useCallback(() => setAberto(null), []);

  const agir = async (fn, recarregar = true) => {
    try { await fn(); if (recarregar) await carregar(); } catch (e) { setErro(e.message); carregar(); }
  };

  // Mover: muda na tela na hora e confirma no servidor
  const mover = (jid, colunaId, antesDe = null) => {
    setDados((d) => {
      if (!d) return d;
      const card = d.cards.find((c) => c.jid === jid);
      if (!card) return d;
      const resto = d.cards.filter((c) => c.jid !== jid);
      const novo = { ...card, coluna_id: colunaId, oculto: false };
      const i = antesDe ? resto.findIndex((c) => c.jid === antesDe) : -1;
      if (i >= 0) resto.splice(i, 0, novo);
      else {
        // no fim da coluna (depois do último cartão dela)
        let fim = -1;
        resto.forEach((c, idx) => { if (c.coluna_id === colunaId) fim = idx; });
        resto.splice(fim >= 0 ? fim + 1 : resto.length, 0, novo);
      }
      return { ...d, cards: resto };
    });
    agir(() => api(`/grupos/cards/${encodeURIComponent(jid)}/mover`, { method: 'PUT', body: { coluna_id: colunaId, antes_de: antesDe } }));
  };

  // Arrastar sobre um cartão: metade de cima = entra antes dele; metade de baixo = antes do próximo
  const sobreCartao = (e, card, lista) => {
    if (!arrastando) return;
    e.preventDefault();
    e.stopPropagation();
    const r = e.currentTarget.getBoundingClientRect();
    const i = lista.findIndex((c) => c.jid === card.jid);
    const antesDe = e.clientY < r.top + r.height / 2 ? card.jid : lista[i + 1]?.jid || null;
    const coluna = chaveColuna(card.coluna_id);
    setAlvo((a) => (a?.coluna === coluna && a?.antesDe === antesDe ? a : { coluna, antesDe }));
  };
  const soltar = (coluna) => {
    const jid = arrastando;
    const destino = alvo?.coluna === coluna ? alvo : { coluna, antesDe: null };
    setAlvo(null);
    setArrastando(null);
    if (!jid || destino.antesDe === jid) return;
    const card = dados.cards.find((c) => c.jid === jid);
    const colunaId = idDaColuna(coluna);
    // "Novos grupos" é ordenada pela última mensagem: só muda de coluna
    if (colunaId === null) { if (card.coluna_id !== null) mover(jid, null); return; }
    mover(jid, colunaId, destino.antesDe);
  };

  const criarColuna = (nome) => agir(async () => {
    await api('/grupos/colunas', { method: 'POST', body: { nome, cor: CORES[(dados?.colunas.length || 0) % CORES.length] } });
    setNovaColuna(false);
  });
  const renomearColuna = (c, nome) => { setRenomeando(null); if (nome !== c.nome) agir(() => api(`/grupos/colunas/${c.id}`, { method: 'PATCH', body: { nome } })); };
  const corColuna = (c, cor) => {
    setDados((d) => ({ ...d, colunas: d.colunas.map((x) => (x.id === c.id ? { ...x, cor } : x)) }));
    agir(() => api(`/grupos/colunas/${c.id}`, { method: 'PATCH', body: { cor } }), false);
  };
  const moverColuna = (c, passo) => {
    const ids = dados.colunas.map((x) => x.id);
    const i = ids.indexOf(c.id);
    const j = i + passo;
    if (j < 0 || j >= ids.length) return;
    [ids[i], ids[j]] = [ids[j], ids[i]];
    setDados((d) => ({ ...d, colunas: ids.map((id) => d.colunas.find((x) => x.id === id)) }));
    agir(() => api('/grupos/colunas/ordem', { method: 'PUT', body: { ids } }));
  };
  const excluirColuna = (c) => {
    const n = (porColuna.get(c.id) || []).length;
    if (!confirm(t('whatsapp.grupos.excluirColunaConfirmar', { nome: c.nome, n }))) return;
    agir(() => api(`/grupos/colunas/${c.id}`, { method: 'DELETE' }));
  };
  const definirTags = (jid, ids) => {
    setDados((d) => ({ ...d, cards: d.cards.map((c) => (c.jid === jid ? { ...c, tags: ids } : c)) }));
    agir(() => api(`/grupos/cards/${encodeURIComponent(jid)}/tags`, { method: 'PUT', body: { ids } }), false);
  };
  const criarTag = async (nome, cor) => {
    try {
      const d = await api('/grupos/tags', { method: 'POST', body: { nome, cor } });
      setDados((x) => ({ ...x, tags: [...x.tags, { id: d.id, nome: nome.trim(), cor }].sort((a, b) => a.nome.localeCompare(b.nome)) }));
      return d.id;
    } catch (e) { setErro(e.message); return null; }
  };
  const ocultar = (jid, oculto) => agir(() => api(`/grupos/cards/${encodeURIComponent(jid)}`, { method: 'PATCH', body: { oculto } }));

  const colunasTela = [{ id: NOVOS, nome: t('whatsapp.grupos.novos'), cor: '#9a9aa3', fixa: true }, ...(dados?.colunas || [])];

  return (
    <section className="gk-tela">
      <header className="gk-topo">
        <button type="button" className="btn btn-pequeno gk-voltar" onClick={onVoltar}><ArrowLeft size={15} /> {t('whatsapp.grupos.voltar')}</button>
        <h2><SquareKanban size={19} /> {t('whatsapp.grupos.titulo')}</h2>
        <span className="gk-so-seu" title={t('whatsapp.grupos.soSeuDica')} tabIndex={0}><UserRound size={12} /> {t('whatsapp.grupos.soSeu')}</span>
        {dados && <span className="gk-total">{t('whatsapp.grupos.total', { n: dados.cards.length - ocultos })}</span>}
        <span className="espaco" />
        {numeros?.length > 0 && (
          <ChipWhatsApp numeros={numeros} valor={numeroFiltro} semVazio contagens={porNumero} titulo={t('whatsapp.grupos.numeroDica')}
            aoMudar={(v) => v && v !== numeroFiltro && aoMudarNumero?.(v)} />
        )}
        <label className="gk-busca">
          <Search size={14} />
          <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder={t('whatsapp.grupos.buscar')} />
        </label>
        {ocultos > 0 && (
          <button type="button" className={`chip chip-pequeno ${mostrarOcultos ? 'ativo' : ''}`} onClick={() => setMostrarOcultos(!mostrarOcultos)}>
            {mostrarOcultos ? <Eye size={13} /> : <EyeOff size={13} />} {t('whatsapp.grupos.ocultos', { n: ocultos })}
          </button>
        )}
        <button type="button" className="btn btn-pequeno" onClick={() => setGerenciarTags(true)}><Tags size={14} /> {t('whatsapp.grupos.tags')}</button>
        <button type="button" className="btn btn-ouro btn-pequeno" onClick={() => setNovaColuna(true)}><Plus size={14} /> {t('whatsapp.grupos.novaColuna')}</button>
      </header>
      {dados?.tags.length > 0 && (
        <div className="gk-filtro-tags">
          <small>{t('whatsapp.grupos.filtrarTag')}</small>
          {dados.tags.map((tag) => (
            <button type="button" key={tag.id} className={`gk-filtro-tag ${filtroTag === tag.id ? 'ativo' : ''}`} onClick={() => setFiltroTag(filtroTag === tag.id ? null : tag.id)}>
              <ChipTag tag={tag} t={t} /> <small>{uso.get(tag.id) || 0}</small>
            </button>
          ))}
          {filtroTag && <button type="button" className="lg-link gk-limpar" onClick={() => setFiltroTag(null)}><X size={12} /> {t('whatsapp.grupos.limparFiltro')}</button>}
        </div>
      )}
      {erro && <div className="erro gk-erro">{erro} <button type="button" onClick={() => setErro('')} aria-label={t('whatsapp.grupos.fechar')}><X size={13} /></button></div>}

      <div className={`gk-corpo ${cardAberto ? 'com-painel' : ''}`}>
        {!dados ? <div className="gk-carregando"><div className="carregando" /></div> : (
          <main className="kanban gk-kanban">
            {colunasTela.map((col, idx) => {
              const lista = porColuna.get(col.id) || [];
              const alvoAqui = arrastando && alvo?.coluna === col.id;
              return (
                <section
                  key={col.id}
                  className={`coluna gk-coluna ${alvoAqui ? 'coluna-alvo' : ''} ${col.fixa ? 'gk-coluna-fixa' : ''}`}
                  onDragOver={(e) => {
                    if (!arrastando) return;
                    e.preventDefault();
                    // Sobre um cartão quem decide é o cartão; no espaço entre cartões mantém o lugar já marcado
                    const entreCartoes = e.target.classList?.contains('coluna-cartoes') && alvo?.coluna === col.id;
                    if (!entreCartoes) setAlvo((a) => (a?.coluna === col.id && a?.antesDe === null ? a : { coluna: col.id, antesDe: null }));
                  }}
                  onDragLeave={(e) => { if (!e.currentTarget.contains(e.relatedTarget)) setAlvo((a) => (a?.coluna === col.id ? null : a)); }}
                  onDrop={(e) => { e.preventDefault(); soltar(col.id); }}
                >
                  <header className="coluna-topo" style={{ '--cor-coluna': col.cor }}>
                    <span className="ponto" style={{ background: col.cor }} />
                    {renomeando === col.id ? (
                      <NomeEditavel valor={col.nome} editando aoSalvar={(n) => renomearColuna(col, n)} aoCancelar={() => setRenomeando(null)} />
                    ) : (
                      <h3 onDoubleClick={() => !col.fixa && setRenomeando(col.id)} title={col.fixa ? t('whatsapp.grupos.novosDica') : t('whatsapp.grupos.renomearDica')}>{col.nome}</h3>
                    )}
                    <span className="contagem">{lista.length}</span>
                    {!col.fixa && (
                      <MenuColuna coluna={col} primeira={idx === 1} ultima={idx === colunasTela.length - 1} t={t}
                        onRenomear={() => setRenomeando(col.id)} onCor={(c) => corColuna(col, c)} onMover={(p) => moverColuna(col, p)} onExcluir={() => excluirColuna(col)} />
                    )}
                  </header>
                  <div className="coluna-cartoes">
                    {lista.map((card) => (
                      <Cartao key={card.jid} card={card} tagsPorId={tagsPorId} t={t}
                        naoLidas={naoLidasDoCard(card, numeroFiltro)} aberto={card.jid === aberto}
                        marcaAntes={arrastando && arrastando !== card.jid && alvo?.coluna === col.id && alvo?.antesDe === card.jid && !col.fixa}
                        onAbrir={setAberto} onArrastar={(j) => { setArrastando(j); if (!j) setAlvo(null); }}
                        onSobre={(e, c) => sobreCartao(e, c, lista)} />
                    ))}
                    {alvoAqui && alvo?.antesDe === null && !col.fixa && lista.length > 0 && <div className="gk-marca-fim" />}
                    {!lista.length && (
                      <div className="vazio gk-vazio-coluna">{col.fixa ? t('whatsapp.grupos.novosVazio') : t('whatsapp.grupos.arraste')}</div>
                    )}
                  </div>
                </section>
              );
            })}
            {novaColuna ? (
              <section className="coluna gk-coluna gk-nova-coluna">
                <NomeEditavel valor="" editando placeholder={t('whatsapp.grupos.nomeColuna')} aoSalvar={criarColuna} aoCancelar={() => setNovaColuna(false)} />
                <small className="gk-dica">{t('whatsapp.grupos.novaColunaDica')}</small>
              </section>
            ) : (
              <button type="button" className="gk-botao-nova-coluna" onClick={() => setNovaColuna(true)}><Plus size={16} /> {t('whatsapp.grupos.novaColuna')}</button>
            )}
          </main>
        )}
        {cardAberto && (
          <PainelGrupo card={cardAberto} colunas={dados.colunas} tags={dados.tags} tagsPorId={tagsPorId} user={user} t={t}
            fichaAberta={fichaAberta} setFichaAberta={setFichaAberta}
            versaoComentarios={versaoComentarios} onFechar={fecharPainel} aoErro={setErro}
            onMover={(jid, colunaId) => mover(jid, colunaId)} onTags={definirTags} onCriarTag={criarTag} onOcultar={ocultar}
            numeros={numeros} numeroTopo={numeroFiltro} onEnviado={() => recarregarLogo(400)}
            onTelaCheia={(numero) => onAbrirConversa({ chave: cardAberto.chave, nome: cardAberto.nome, grupo: true, numero: numero || undefined })} />
        )}
      </div>

      {gerenciarTags && dados && (
        <GerenciarTags tags={dados.tags} uso={uso} t={t} aoErro={setErro} onFechar={() => setGerenciarTags(false)} onMudou={carregar} />
      )}
    </section>
  );
}
