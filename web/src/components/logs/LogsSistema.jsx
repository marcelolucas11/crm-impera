// Equipe e integrações → Logs: erros, quedas, reinícios e avisos do CRM com nome em português.
// Em cima, a saúde do CRM agora e o que mais se repetiu; no meio, a lista com filtros (clique abre o que significa,
// o que fazer e o detalhe técnico, com "Copiar detalhes"); embaixo, o Guia de erros com todos os nomes.
// Os nomes e explicações vêm do servidor (catálogo em server/src/catalogoErros.js).
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ScrollText, RefreshCw, Search, Copy, Check, ChevronDown, BookOpen, Trash2, ServerCrash, TriangleAlert, CircleX, Info,
  Power, Cpu, HardDrive, Database, MessageCircle, X, ShieldCheck, ShieldAlert,
} from 'lucide-react';
import { api } from '../../api.js';
import { useT } from '../../i18n/index.jsx';
import { useEvento } from '../../tempoReal.js';
import { tempoDesde, dataHora } from '../../utils.js';
import './logs.css';

// Último registro que esta pessoa já viu (bolinha de "novos" na aba Logs)
const CHAVE_VISTO = 'crm-logs-visto';
export const ultimoVisto = () => { try { return Number(localStorage.getItem(CHAVE_VISTO)) || 0; } catch { return 0; } };
const marcarVisto = (id) => {
  try { if (id > ultimoVisto()) localStorage.setItem(CHAVE_VISTO, String(id)); } catch { /* sem armazenamento */ }
  window.dispatchEvent(new CustomEvent('crm-logs-visto'));
};

const ICONE_NIVEL = { erro: CircleX, aviso: TriangleAlert, queda: ServerCrash, info: Info };
const PERIODOS = ['1h', '24h', '7d', '30d'];
const TIPOS = ['problemas', 'erro', 'queda', 'aviso', 'tudo'];
const CONTEXTO_DATA = new Set(['ultimo_sinal', 'maquina_ligou_em', 'visto_em']);
const CONTEXTO_DURACAO = new Set(['fora_do_ar_s', 'no_ar_s']);

function duracao(segundos) {
  const s = Math.max(0, Math.round(Number(segundos) || 0));
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.round(s / 60)} min`;
  if (s < 86400) return `${Math.floor(s / 3600)} h ${Math.round((s % 3600) / 60)} min`;
  return `${Math.floor(s / 86400)} d ${Math.round((s % 86400) / 3600)} h`;
}

const horaCurta = (iso) => new Date(iso).toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' });
function quando(iso) {
  const d = new Date(iso);
  const hoje = new Date();
  const ontem = new Date(hoje.getTime() - 86400000);
  if (d.toDateString() === hoje.toDateString()) return horaCurta(iso);
  if (d.toDateString() === ontem.toDateString()) return `ontem ${horaCurta(iso)}`;
  return `${d.toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' })} ${horaCurta(iso)}`;
}

function valorContexto(chave, valor) {
  if (valor === null || valor === undefined || valor === '') return null;
  if (CONTEXTO_DATA.has(chave)) return dataHora(valor);
  if (CONTEXTO_DURACAO.has(chave)) return duracao(valor);
  return typeof valor === 'object' ? JSON.stringify(valor) : String(valor);
}

// Texto para mandar para quem for corrigir (Claude, suporte)
function textoParaCopiar(l, t) {
  const linhas = [
    `[${dataHora(l.ultimo_em)}] ${l.nome} (${l.codigo}) — ${t(`logs.nivel.${l.nivel}`)} · ${l.origem_nome}`,
    l.repeticoes > 1 ? `Repetiu ${l.repeticoes}× entre ${dataHora(l.criado_em)} e ${dataHora(l.ultimo_em)}` : null,
    l.mensagem ? `Mensagem: ${l.mensagem}` : null,
    l.usuario ? `Pessoa: ${l.usuario}` : null,
    ...(l.contexto ? Object.entries(l.contexto).map(([k, v]) => { const val = valorContexto(k, v); return val ? `${t(`logs.ctx.${k}`)}: ${val}` : null; }) : []),
    l.detalhe ? `\nDetalhe técnico:\n${l.detalhe}` : null,
  ];
  return linhas.filter(Boolean).join('\n');
}

function Contagem({ icone: Icone, rotulo, valor, classe, onClick, ativo, dica }) {
  return (
    <button type="button" className={`lg-contagem ${classe || ''} ${valor ? 'tem' : ''} ${ativo ? 'ativa' : ''}`} onClick={onClick} title={dica}>
      <span className="lg-contagem-rotulo"><Icone size={14} /> {rotulo}</span>
      <b>{valor}</b>
    </button>
  );
}

function Saude({ resumo, t, filtrar, tipo }) {
  if (!resumo) return null;
  const { saude, contagem, ultimo_problema: ultimo } = resumo;
  const wa = saude.whatsapp || [];
  // Quem religa o CRM se ele cair: o vigia e, na VPS, a checagem por minuto (null = não se aplica)
  const v = saude.vigilancia || {};
  const religa = v.vigia === null || v.vigia === undefined ? null : v.vigia === false ? 'semVigia' : v.checagem === false ? 'semChecagem' : 'ativo';
  const IconeReliga = religa === 'ativo' ? ShieldCheck : ShieldAlert;
  return (
    <section className="cartao-secao lg-saude">
      <div className="lg-saude-topo">
        <h2><Power size={17} /> {t('logs.saude.titulo')}</h2>
        <span className="lg-no-ar"><span className="lg-ponto" /> {t('logs.saude.noAr', { tempo: duracao((Date.now() - new Date(saude.no_ar_desde).getTime()) / 1000), quando: dataHora(saude.no_ar_desde) })}</span>
      </div>
      <div className="lg-contagens">
        <Contagem icone={CircleX} rotulo={t('logs.cont.erros')} valor={contagem.erros_24h} classe="lg-c-erro" dica={t('logs.cont.dica')} ativo={tipo === 'erro'} onClick={() => filtrar({ tipo: 'erro', periodo: '24h' })} />
        <Contagem icone={TriangleAlert} rotulo={t('logs.cont.avisos')} valor={contagem.avisos_24h} classe="lg-c-aviso" dica={t('logs.cont.dica')} ativo={tipo === 'aviso'} onClick={() => filtrar({ tipo: 'aviso', periodo: '24h' })} />
        <Contagem icone={ServerCrash} rotulo={t('logs.cont.quedas')} valor={contagem.quedas_7d} classe="lg-c-queda" dica={t('logs.cont.dica')} ativo={tipo === 'queda'} onClick={() => filtrar({ tipo: 'queda', periodo: '7d' })} />
        <Contagem icone={RefreshCw} rotulo={t('logs.cont.reinicios')} valor={contagem.reinicios_7d} classe="lg-c-info" dica={t('logs.cont.dica')} onClick={() => filtrar({ tipo: 'queda', periodo: '7d' })} />
        <div className="lg-contagem lg-ultimo">
          <span className="lg-contagem-rotulo">{t('logs.cont.ultimo')}</span>
          {ultimo ? <span className="lg-ultimo-nome">{ultimo.nome} <small>{tempoDesde(ultimo.ultimo_em)}</small></span> : <span className="suave">{t('logs.cont.nenhum')}</span>}
        </div>
      </div>
      <div className="lg-fatos">
        <span><ScrollText size={13} /> {t('logs.saude.versao')} <b>{saude.versao}</b></span>
        <span><Cpu size={13} /> {t('logs.saude.memoriaCrm')} <b>{saude.memoria_crm_mb} MB</b></span>
        {saude.memoria_maquina && <span title={t('logs.saude.maquinaLigada', { quando: dataHora(saude.maquina_ligada_desde) })}><Cpu size={13} /> {t('logs.saude.memoriaMaquina')} <b>{saude.memoria_maquina.livre_mb} / {saude.memoria_maquina.total_mb} MB</b></span>}
        {saude.disco && <span className={saude.disco.livre_pct !== null && saude.disco.livre_pct < 10 ? 'lg-alerta' : ''}><HardDrive size={13} /> {t('logs.saude.disco')} <b>{saude.disco.livre_gb} GB ({saude.disco.livre_pct}%)</b></span>}
        {saude.banco_mb !== null && <span><Database size={13} /> {t('logs.saude.banco')} <b>{saude.banco_mb} MB</b></span>}
        {religa && (
          <span className={religa === 'ativo' ? '' : 'lg-alerta'} title={t(`logs.saude.religa.${religa}.dica`)}>
            <IconeReliga size={13} /> {t('logs.saude.religa')} <b>{t(`logs.saude.religa.${religa}`)}</b>
          </span>
        )}
        <span><MessageCircle size={13} /> {t('logs.saude.whatsapp')}{' '}
          {wa.length ? wa.map((n) => (
            <b key={n.id} className={`lg-wa lg-wa-${n.status}`} title={n.erro || ''}>#{n.id} {t(`logs.wa.${n.status}`)}</b>
          )) : <b>{t('logs.saude.semWhatsapp')}</b>}
        </span>
      </div>
    </section>
  );
}

function Frequentes({ lista, t, codigo, filtrarCodigo }) {
  if (!lista) return null;
  return (
    <section className="cartao-secao lg-frequentes">
      <h3>{t('logs.frequentes.titulo')}</h3>
      {lista.length ? (
        <div className="lg-freq-lista">
          {lista.map((f) => (
            <button type="button" key={`${f.codigo}|${f.origem}`} className={`lg-freq lg-n-${f.nivel} ${codigo === f.codigo ? 'ativa' : ''}`}
              title={`${t('logs.frequentes.dica')} — ${f.fazer || ''}`} onClick={() => filtrarCodigo(f.codigo, f.nome)}>
              <b>{f.ocorrencias}×</b> {f.nome} <small>{f.origem_nome} · {tempoDesde(f.ultimo_em)}</small>
            </button>
          ))}
        </div>
      ) : <p className="suave">{t('logs.frequentes.vazio')}</p>}
    </section>
  );
}

function ItemLog({ l, aberto, alternar, t }) {
  const [verDetalhe, setVerDetalhe] = useState(false);
  const [copiado, setCopiado] = useState(false);
  const Icone = ICONE_NIVEL[l.nivel] || Info;
  const copiar = async () => {
    try {
      await navigator.clipboard.writeText(textoParaCopiar(l, t));
      setCopiado(true);
      setTimeout(() => setCopiado(false), 1800);
    } catch { /* navegador sem permissão de copiar */ }
  };
  const contexto = l.contexto ? Object.entries(l.contexto).map(([k, v]) => [k, valorContexto(k, v)]).filter(([, v]) => v) : [];
  return (
    <li className={`lg-item lg-n-${l.nivel} ${aberto ? 'aberto' : ''}`}>
      <button type="button" className="lg-item-linha" onClick={alternar} aria-expanded={aberto}>
        <span className="lg-item-icone"><Icone size={16} /></span>
        <span className="lg-item-hora" title={dataHora(l.ultimo_em)}>{quando(l.ultimo_em)}</span>
        <span className="lg-item-corpo">
          <span className="lg-item-nome">
            {l.nome}
            {l.repeticoes > 1 && (
              <span className="lg-rep" title={t('logs.repeticoesDica', { n: l.repeticoes, primeiro: dataHora(l.criado_em), ultimo: dataHora(l.ultimo_em) })}>
                {t('logs.repeticoes', { n: l.repeticoes })}
              </span>
            )}
          </span>
          {!aberto && l.mensagem && <span className="lg-item-msg">{l.mensagem}</span>}
        </span>
        <span className="lg-item-origem">{l.origem_nome}</span>
        <ChevronDown size={15} className="lg-item-seta" />
      </button>
      {aberto && (
        <div className="lg-item-aberto">
          <div className="lg-explica">
            <div><h4>{t('logs.item.significa')}</h4><p>{l.significa}</p></div>
            <div><h4>{t('logs.item.fazer')}</h4><p>{l.fazer}</p></div>
          </div>
          {l.mensagem && (
            <div>
              <h4>{t('logs.item.mensagem')}</h4>
              <code className="lg-msg-original">{l.mensagem}</code>
            </div>
          )}
          <div>
            <h4>{t('logs.item.contexto')}</h4>
            <dl className="lg-ctx">
              <dt>{t('logs.item.codigo')}</dt><dd><code>{l.codigo}</code>{!l.catalogado && <small className="suave"> ({t('logs.naoCatalogado')})</small>}</dd>
              <dt>{t('logs.item.primeiraVez')}</dt><dd>{dataHora(l.criado_em)}</dd>
              {l.repeticoes > 1 && <><dt>{t('logs.item.ultimaVez')}</dt><dd>{dataHora(l.ultimo_em)} ({t('logs.repeticoes', { n: l.repeticoes })})</dd></>}
              {l.usuario && <><dt>{t('logs.item.usuario')}</dt><dd>{l.usuario}</dd></>}
              {contexto.map(([k, v]) => <span key={k} className="lg-ctx-par"><dt>{t(`logs.ctx.${k}`)}</dt><dd>{v}</dd></span>)}
            </dl>
          </div>
          <div className="lg-item-acoes">
            <button type="button" className="btn btn-pequeno" onClick={copiar} title={t('logs.item.copiarDica')}>
              {copiado ? <><Check size={13} /> {t('logs.item.copiado')}</> : <><Copy size={13} /> {t('logs.item.copiar')}</>}
            </button>
            {l.detalhe && (
              <button type="button" className="btn btn-pequeno" onClick={() => setVerDetalhe(!verDetalhe)}>
                {verDetalhe ? t('logs.item.esconderDetalhe') : t('logs.item.verDetalhe')}
              </button>
            )}
          </div>
          {verDetalhe && l.detalhe && <pre className="lg-detalhe">{l.detalhe}</pre>}
        </div>
      )}
    </li>
  );
}

function Guia({ t, grupos, aoVerNosLogs }) {
  const [aberto, setAberto] = useState(false);
  const [busca, setBusca] = useState('');
  const total = grupos ? grupos.reduce((s, g) => s + g.itens.length, 0) : '…';
  const filtrados = useMemo(() => {
    if (!grupos) return [];
    const termo = busca.trim().toLowerCase();
    if (!termo) return grupos;
    return grupos
      .map((g) => ({ ...g, itens: g.itens.filter((e) => `${e.nome} ${e.codigo} ${e.significa} ${e.fazer}`.toLowerCase().includes(termo)) }))
      .filter((g) => g.itens.length);
  }, [grupos, busca]);
  return (
    <section className="cartao-secao lg-guia">
      <div className="lg-guia-topo">
        <h2><BookOpen size={17} /> {t('logs.guia.titulo')}</h2>
        <button type="button" className="btn btn-pequeno" onClick={() => setAberto(!aberto)}>
          {aberto ? t('logs.guia.fechar') : t('logs.guia.abrir', { n: total })}
        </button>
      </div>
      <p className="suave">{t('logs.guia.explica')}</p>
      {aberto && (
        <>
          <label className="lg-busca">
            <Search size={14} />
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder={t('logs.guia.buscar')} />
          </label>
          {!grupos ? <div className="carregando" /> : filtrados.map((g) => (
            <div key={g.id} className="lg-guia-grupo">
              <h3>{g.nome}</h3>
              <ul>
                {g.itens.map((e) => (
                  <li key={e.codigo} className={`lg-n-${e.nivel}`}>
                    <div className="lg-guia-nome">
                      <b>{e.nome}</b> <code>{e.codigo}</code> <span className={`lg-selo lg-n-${e.nivel}`}>{t(`logs.nivel.${e.nivel}`)}</span>
                      <button type="button" className="lg-link" onClick={() => aoVerNosLogs(e.codigo, e.nome)}>{t('logs.guia.verNosLogs')}</button>
                    </div>
                    <p>{e.significa}</p>
                    <p className="lg-guia-fazer"><b>{t('logs.item.fazer')}:</b> {e.fazer}</p>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </>
      )}
    </section>
  );
}

export default function LogsSistema({ user }) {
  const t = useT();
  const [resumo, setResumo] = useState(null);
  const [lista, setLista] = useState(null);
  const [mais, setMais] = useState(false);
  const [dias, setDias] = useState(30);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [carregando, setCarregando] = useState(false);
  const [aberto, setAberto] = useState(null);
  const [filtros, setFiltros] = useState({ periodo: '24h', tipo: 'problemas', origem: '', busca: '', codigo: '', codigoNome: '' });
  const [busca, setBusca] = useState('');
  const [catalogo, setCatalogo] = useState({ grupos: null, origens: {} });
  const topoLista = useRef(null);

  const consulta = useCallback((extra = {}) => {
    const q = new URLSearchParams();
    for (const [k, v] of Object.entries({ ...filtros, ...extra })) if (v && k !== 'codigoNome') q.set(k, v);
    if (filtros.codigo) { q.delete('tipo'); q.set('tipo', 'tudo'); }
    return q.toString();
  }, [filtros]);

  const carregar = useCallback(async () => {
    setCarregando(true);
    try {
      const [r, l] = await Promise.all([api('/logs/resumo'), api(`/logs?${consulta()}`)]);
      setResumo(r);
      setLista(l.logs);
      setMais(l.mais);
      setDias(l.dias_guardados);
      setErro('');
      marcarVisto(r.ultimo_id);
    } catch (e) {
      setErro(e.message);
    } finally {
      setCarregando(false);
    }
  }, [consulta]);

  useEffect(() => { carregar(); }, [carregar]);
  useEffect(() => { api('/logs/catalogo').then((d) => setCatalogo({ grupos: d.grupos || [], origens: d.origens || {} })).catch(() => setCatalogo({ grupos: [], origens: {} })); }, []);

  // Registro novo chegando: recarrega (no máximo a cada 4 s)
  const espera = useRef(null);
  useEvento('logs', () => {
    if (espera.current) return;
    espera.current = setTimeout(() => { espera.current = null; carregar(); }, 4000);
  });
  useEffect(() => () => clearTimeout(espera.current), []);

  // Busca digitada: espera parar de digitar
  useEffect(() => {
    const id = setTimeout(() => setFiltros((f) => (f.busca === busca ? f : { ...f, busca })), 400);
    return () => clearTimeout(id);
  }, [busca]);

  const carregarMais = async () => {
    const ultimo = lista?.[lista.length - 1];
    if (!ultimo) return;
    try {
      const l = await api(`/logs?${consulta({ antes: `${ultimo.ultimo_em}|${ultimo.id}` })}`);
      setLista((atual) => [...atual, ...l.logs]);
      setMais(l.mais);
    } catch (e) { setErro(e.message); }
  };

  const filtrar = (parcial) => {
    setFiltros((f) => ({ ...f, codigo: '', codigoNome: '', ...parcial }));
    setAberto(null);
  };
  const filtrarCodigo = (codigo, nome) => {
    filtrar({ codigo, codigoNome: nome, periodo: '30d' });
    topoLista.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const apagar = async () => {
    if (!confirm(t('logs.apagarConfirmar'))) return;
    try {
      const d = await api('/logs', { method: 'DELETE' });
      setAviso(t('logs.apagados', { n: d.apagados }));
      carregar();
    } catch (e) { setErro(e.message); }
  };

  return (
    <div className="lg-pagina">
      <section className="cartao-secao lg-intro">
        <h2><ScrollText size={17} /> {t('logs.titulo')}</h2>
        <p className="suave">{t('logs.explica')} {t('logs.guardados', { dias })}</p>
      </section>

      {erro && <div className="erro">{erro}</div>}
      {aviso && <div className="sucesso">{aviso}</div>}

      <Saude resumo={resumo} t={t} filtrar={filtrar} tipo={filtros.tipo} />
      <Frequentes lista={resumo?.frequentes} t={t} codigo={filtros.codigo} filtrarCodigo={filtrarCodigo} />

      <section className="cartao-secao lg-lista-secao" ref={topoLista}>
        <div className="lg-filtros">
          <div className="lg-chips" role="group" aria-label={t('logs.filtro.periodo')}>
            {PERIODOS.map((p) => (
              <button type="button" key={p} className={`chip chip-pequeno ${filtros.periodo === p ? 'ativo' : ''}`} onClick={() => filtrar({ periodo: p })}>{t(`logs.filtro.${p}`)}</button>
            ))}
          </div>
          <div className="lg-chips" role="group" aria-label={t('logs.filtro.tipo')}>
            {TIPOS.map((tp) => (
              <button type="button" key={tp} className={`chip chip-pequeno ${!filtros.codigo && filtros.tipo === tp ? 'ativo' : ''}`} onClick={() => filtrar({ tipo: tp })}>{t(`logs.filtro.${tp}`)}</button>
            ))}
          </div>
          <select value={filtros.origem} onChange={(e) => filtrar({ origem: e.target.value })} aria-label={t('logs.filtro.origem')}>
            <option value="">{t('logs.filtro.todasOrigens')}</option>
            {Object.entries(catalogo.origens).map(([id, nome]) => <option key={id} value={id}>{nome}</option>)}
          </select>
          <label className="lg-busca">
            <Search size={14} />
            <input value={busca} onChange={(e) => setBusca(e.target.value)} placeholder={t('logs.filtro.busca')} />
          </label>
          <button type="button" className="btn btn-pequeno" onClick={carregar} disabled={carregando}>
            <RefreshCw size={13} className={carregando ? 'lg-gira' : ''} /> {t('logs.atualizar')}
          </button>
        </div>
        {filtros.codigo && (
          <div className="lg-filtro-codigo">
            {t('logs.filtro.codigo', { nome: filtros.codigoNome || filtros.codigo })}
            <button type="button" className="lg-link" onClick={() => filtrar({})}><X size={13} /> {t('logs.filtro.limparCodigo')}</button>
          </div>
        )}

        {lista === null ? (
          <div className="lg-carregando"><div className="carregando" /> {t('logs.carregando')}</div>
        ) : lista.length === 0 ? (
          <div className="vazio">{filtros.busca || filtros.origem || filtros.codigo ? t('logs.vazioFiltro') : t('logs.vazio')}</div>
        ) : (
          <ul className="lg-lista">
            {lista.map((l) => (
              <ItemLog key={l.id} l={l} t={t} aberto={aberto === l.id} alternar={() => setAberto(aberto === l.id ? null : l.id)} />
            ))}
          </ul>
        )}
        {mais && <button type="button" className="btn lg-mais" onClick={carregarMais}>{t('logs.carregarMais')}</button>}
      </section>

      <Guia t={t} grupos={catalogo.grupos} aoVerNosLogs={filtrarCodigo} />

      {user?.role === 'admin' && (
        <div className="lg-rodape">
          <button type="button" className="btn btn-pequeno lg-apagar" onClick={apagar}><Trash2 size={13} /> {t('logs.apagar')}</button>
        </div>
      )}
    </div>
  );
}
