// Equipe e integrações → Notificações do app → Lembretes antes da reunião (só administrador).
// A equipe recebe no celular/computador um aviso X tempo antes de cada reunião: lembretes prontos (7 dias ... 30 min)
// que ligam/desligam, lembretes com outro tempo criados aqui e janelas de horário em que cada lembrete pode sair.
// Mudanças ficam num rascunho com a barra "Salvar alterações"; o interruptor geral salva na hora.
import { useCallback, useEffect, useMemo, useState } from 'react';
import { AlarmClock, Plus, Trash2, Save, CalendarClock, Clock } from 'lucide-react';
import { api } from '../../api.js';
import { useT } from '../../i18n/index.jsx';
import { Interruptor } from '../disparos/comum.jsx';
import '../disparos/disparos.css'; // estilo do interruptor (liga/desliga)

// Ordem da semana na tela (segunda primeiro); 0 = domingo, como no servidor
const SEMANA = [1, 2, 3, 4, 5, 6, 0];
const UNIDADES = { min: 1, h: 60, d: 1440 };

/** "7 dias", "24 h", "1 h 30 min", "30 min" (igual ao servidor) */
export function rotuloTempo(minutos) {
  const m = Math.round(minutos);
  if (m >= 2 * 1440 && m % 1440 === 0) return `${m / 1440} dias`;
  if (m >= 60) {
    const h = Math.floor(m / 60);
    const r = m % 60;
    return r ? `${h} h ${r} min` : `${h} h`;
  }
  return `${m} min`;
}

const copia = (o) => JSON.parse(JSON.stringify(o));
const soEditavel = (c) => ({ fora_janela: c.fora_janela, lembretes: c.lembretes, janelas: c.janelas });

function quandoCurto(iso) {
  const d = new Date(iso);
  const dia = d.toLocaleDateString('pt-BR', { weekday: 'short', day: '2-digit', month: '2-digit' }).replace('.', '');
  return `${dia} ${d.toLocaleTimeString('pt-BR', { hour: '2-digit', minute: '2-digit' })}`;
}

function EditorJanela({ janela, t, aoMudar, aoRemover, podeRemover, usadaPor }) {
  const mudarDia = (d, valor) => aoMudar({ ...janela, dias: { ...janela.dias, [d]: valor } });
  return (
    <div className="lb-janela">
      <div className="lb-janela-topo">
        <input type="text" value={janela.nome} maxLength={40} placeholder={t('notif.lembretes.janelas.nome')}
          onChange={(e) => aoMudar({ ...janela, nome: e.target.value })} aria-label={t('notif.lembretes.janelas.nome')} />
        {podeRemover && (
          <button type="button" className="btn btn-pequeno lb-remover" onClick={aoRemover} title={t('notif.lembretes.janelas.remover')}>
            <Trash2 size={13} /> {t('notif.lembretes.janelas.remover')}
          </button>
        )}
      </div>
      {usadaPor > 0 && <small className="suave">{t('notif.lembretes.janelas.usadaPor', { n: usadaPor })}</small>}
      <div className="lb-dias">
        {SEMANA.map((d) => {
          const f = janela.dias?.[d] || null;
          return (
            <div key={d} className={`lb-dia ${f ? 'ligado' : ''}`}>
              <button type="button" className={`fu-dia ${f ? 'ligado' : ''}`} aria-pressed={Boolean(f)}
                onClick={() => mudarDia(d, f ? null : { inicio: '08:00', fim: '18:00' })}>
                {t(`notif.lembretes.dia.${d}`)}
              </button>
              {f ? (
                <span className="lb-horas">
                  <input type="time" value={f.inicio} onChange={(e) => mudarDia(d, { ...f, inicio: e.target.value })} aria-label={t('notif.lembretes.janelas.inicio')} />
                  <span className="suave">{t('notif.lembretes.janelas.ate')}</span>
                  <input type="time" value={f.fim} onChange={(e) => mudarDia(d, { ...f, fim: e.target.value })} aria-label={t('notif.lembretes.janelas.fim')} />
                </span>
              ) : <small className="suave">{t('notif.lembretes.janelas.semAviso')}</small>}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function ProximosLembretes({ t, versao }) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  useEffect(() => {
    api('/notificacoes/lembretes/proximos').then(setDados).catch((e) => setErro(e.message));
  }, [versao]);
  if (erro) return <div className="erro">{erro}</div>;
  if (!dados) return <p className="suave">{t('notif.lembretes.proximos.carregando')}</p>;
  if (!dados.reunioes.length) return <p className="suave">{t('notif.lembretes.proximos.vazio')}</p>;
  return (
    <ul className="fu-itens fu-itens-compactos">
      {dados.reunioes.map((r) => (
        <li key={`${r.lead_id}-${r.inicio}`} className="fu-item">
          <div className="fu-item-topo">
            <b className="fu-item-nome">{r.nome}</b>
            <small className="suave">{quandoCurto(r.inicio)}</small>
          </div>
          <div className="fu-marcos">
            {r.lembretes.map((l) => {
              const classe = { agendado: 'agendado', enviado: 'enviado', erro: 'erro', sem_aparelhos: 'erro', fora_janela: 'fora_horario' }[l.status] || 'pulado';
              return (
                <span key={l.minutos} className={`fu-marco ${classe}`} title={t(`notif.lembretes.status.${l.status}`)}>
                  <b>{l.rotulo}</b>
                  {l.em ? `${quandoCurto(l.em)}${l.ajustado ? '*' : ''}` : t(`notif.lembretes.status.${l.status}`)}
                </span>
              );
            })}
          </div>
        </li>
      ))}
    </ul>
  );
}

export default function LembretesEquipe({ cfg, aoAtualizar }) {
  const t = useT();
  const servidor = cfg.lembretes;
  const [rascunho, setRascunho] = useState(() => copia(soEditavel(servidor)));
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [msg, setMsg] = useState('');
  const [novoValor, setNovoValor] = useState('');
  const [novaUnidade, setNovaUnidade] = useState('h');
  const [versao, setVersao] = useState(0);

  // Chegou configuração nova do servidor (salvou ou recarregou): o rascunho volta a ser ela. Só o interruptor geral
  // mudou: o rascunho em edição fica como está.
  const chaveServidor = JSON.stringify(soEditavel(servidor));
  useEffect(() => { setRascunho(JSON.parse(chaveServidor)); }, [chaveServidor]);

  const alterado = useMemo(() => JSON.stringify(rascunho) !== chaveServidor, [rascunho, chaveServidor]);
  const prontos = useMemo(() => new Set(servidor.prontos || []), [servidor]);

  const enviar = useCallback(async (lembretes) => {
    setSalvando(true); setErro(''); setMsg('');
    try {
      const r = await api('/notificacoes/config', { method: 'PUT', body: { lembretes } });
      aoAtualizar(r);
      setVersao((v) => v + 1);
      setMsg(t('notif.salvo'));
      return true;
    } catch (e) {
      setErro(e.message);
      return false;
    } finally {
      setSalvando(false);
    }
  }, [aoAtualizar, t]);

  const mudarLembrete = (minutos, campos) => setRascunho((r) => ({ ...r, lembretes: r.lembretes.map((l) => (l.minutos === minutos ? { ...l, ...campos } : l)) }));
  const removerLembrete = (minutos) => setRascunho((r) => ({ ...r, lembretes: r.lembretes.filter((l) => l.minutos !== minutos) }));

  const adicionar = () => {
    setErro(''); setMsg('');
    const valor = Number(String(novoValor).replace(',', '.'));
    const minutos = Math.round(valor * UNIDADES[novaUnidade]);
    if (!Number.isFinite(minutos) || minutos < 5 || minutos > 30 * 1440) { setErro(t('notif.lembretes.novo.invalido')); return; }
    if (rascunho.lembretes.some((l) => l.minutos === minutos)) { setErro(t('notif.lembretes.novo.repetido', { tempo: rotuloTempo(minutos) })); return; }
    const janela = rascunho.janelas[0]?.id || null;
    setRascunho((r) => ({ ...r, lembretes: [...r.lembretes, { minutos, ativo: true, janela }].sort((a, b) => b.minutos - a.minutos) }));
    setNovoValor('');
  };

  const mudarJanela = (i, nova) => setRascunho((r) => ({ ...r, janelas: r.janelas.map((j, k) => (k === i ? nova : j)) }));
  const removerJanela = (i) => setRascunho((r) => {
    const id = r.janelas[i].id;
    return { ...r, janelas: r.janelas.filter((_, k) => k !== i), lembretes: r.lembretes.map((l) => (l.janela === id ? { ...l, janela: null } : l)) };
  });
  const novaJanela = () => setRascunho((r) => {
    let k = r.janelas.length + 1;
    while (r.janelas.some((j) => j.id === `janela-${k}`)) k++;
    const dias = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, d >= 1 && d <= 5 ? { inicio: '08:00', fim: '18:00' } : null]));
    return { ...r, janelas: [...r.janelas, { id: `janela-${k}`, nome: t('notif.lembretes.janelas.novaNome', { n: k }), dias }] };
  });

  const ligados = rascunho.lembretes.filter((l) => l.ativo).length;

  return (
    <section className="cartao-secao lb">
      <div className="lb-cabeca">
        <h2><AlarmClock size={17} /> {t('notif.lembretes.titulo')}</h2>
        <Interruptor grande ligado={Boolean(servidor.ativo)} disabled={salvando}
          aoMudar={(ativo) => enviar({ ativo })}
          rotulo={servidor.ativo ? t('notif.lembretes.ligado') : t('notif.lembretes.desligado')} />
      </div>
      <p className="suave pequeno">{t('notif.lembretes.explica')}</p>
      {servidor.ativo && ligados === 0 && <p className="alerta pequeno">{t('notif.lembretes.nenhumLigado')}</p>}

      <div className="lb-grade">
        <div className="lb-coluna">
          <h3>{t('notif.lembretes.quando')}</h3>
          <ul className="lb-lista">
            {rascunho.lembretes.map((l) => (
              <li key={l.minutos} className={`lb-item ${l.ativo ? '' : 'desligado'}`}>
                <Interruptor ligado={l.ativo} aoMudar={(ativo) => mudarLembrete(l.minutos, { ativo })} />
                <span className="lb-item-nome">
                  <b>{t('notif.lembretes.antes', { tempo: rotuloTempo(l.minutos) })}</b>
                  {!prontos.has(l.minutos) && <small className="lb-selo">{t('notif.lembretes.personalizado')}</small>}
                </span>
                <select value={l.janela || ''} onChange={(e) => mudarLembrete(l.minutos, { janela: e.target.value || null })}
                  aria-label={t('notif.lembretes.janelaDoLembrete')}>
                  <option value="">{t('notif.lembretes.qualquerHorario')}</option>
                  {rascunho.janelas.map((j) => <option key={j.id} value={j.id}>{j.nome || j.id}</option>)}
                </select>
                {!prontos.has(l.minutos) && (
                  <button type="button" className="btn btn-pequeno lb-remover" onClick={() => removerLembrete(l.minutos)} title={t('notif.lembretes.remover')}>
                    <Trash2 size={13} />
                  </button>
                )}
              </li>
            ))}
          </ul>

          <div className="lb-novo">
            <span className="suave pequeno">{t('notif.lembretes.novo.titulo')}</span>
            <div className="lb-novo-linha">
              <input type="number" min="1" step="any" inputMode="decimal" value={novoValor} placeholder="2"
                onChange={(e) => setNovoValor(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); adicionar(); } }}
                aria-label={t('notif.lembretes.novo.valor')} />
              <select value={novaUnidade} onChange={(e) => setNovaUnidade(e.target.value)} aria-label={t('notif.lembretes.novo.unidade')}>
                <option value="min">{t('notif.lembretes.novo.minutos')}</option>
                <option value="h">{t('notif.lembretes.novo.horas')}</option>
                <option value="d">{t('notif.lembretes.novo.dias')}</option>
              </select>
              <span className="suave">{t('notif.lembretes.novo.antes')}</span>
              <button type="button" className="btn btn-pequeno" onClick={adicionar} disabled={!novoValor}><Plus size={13} /> {t('notif.lembretes.novo.criar')}</button>
            </div>
          </div>

          <h3>{t('notif.lembretes.fora.titulo')}</h3>
          <div className="lb-opcoes">
            {['ajustar', 'pular'].map((op) => (
              <label key={op} className={`lb-opcao ${rascunho.fora_janela === op ? 'ativa' : ''}`}>
                <input type="radio" name="lb-fora" checked={rascunho.fora_janela === op} onChange={() => setRascunho((r) => ({ ...r, fora_janela: op }))} />
                <span><b>{t(`notif.lembretes.fora.${op}`)}</b><small className="suave">{t(`notif.lembretes.fora.${op}Dica`)}</small></span>
              </label>
            ))}
          </div>
        </div>

        <div className="lb-coluna">
          <h3><Clock size={15} /> {t('notif.lembretes.janelas.titulo')}</h3>
          <p className="suave pequeno">{t('notif.lembretes.janelas.explica')}</p>
          {rascunho.janelas.map((j, i) => (
            <EditorJanela key={j.id} janela={j} t={t} podeRemover
              usadaPor={rascunho.lembretes.filter((l) => l.janela === j.id).length}
              aoMudar={(nova) => mudarJanela(i, nova)} aoRemover={() => removerJanela(i)} />
          ))}
          {rascunho.janelas.length < 10 && (
            <button type="button" className="btn btn-pequeno lb-nova-janela" onClick={novaJanela}><Plus size={13} /> {t('notif.lembretes.janelas.nova')}</button>
          )}

          <h3><CalendarClock size={15} /> {t('notif.lembretes.proximos.titulo')}</h3>
          <p className="suave pequeno">{t('notif.lembretes.proximos.explica')}</p>
          <ProximosLembretes t={t} versao={versao} />
        </div>
      </div>

      {erro && <div className="erro">{erro}</div>}
      {msg && !alterado && <div className="sucesso">{msg}</div>}

      {alterado && (
        <div className="fu-barra-salvar" role="region" aria-live="polite">
          <span>{t('notif.lembretes.alteracoes')}</span>
          <div className="fu-barra-acoes">
            <button type="button" className="btn btn-pequeno" disabled={salvando} onClick={() => { setRascunho(copia(soEditavel(servidor))); setErro(''); }}>{t('notif.lembretes.descartar')}</button>
            <button type="button" className="btn btn-ouro btn-pequeno" disabled={salvando} onClick={() => enviar(rascunho)}>
              <Save size={13} /> {salvando ? t('notif.lembretes.salvando') : t('notif.lembretes.salvar')}
            </button>
          </div>
        </div>
      )}
    </section>
  );
}
