// Google Agenda: dá dia, hora e link às reuniões marcadas pelo próprio Yay! Forms. Dois passos: a chave da conta de serviço
// (arquivo .json do Google Cloud) e o ID da agenda, depois de compartilhada com o e-mail da conta.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { useT } from '../i18n/index.jsx';
import { useAtualizacaoPeriodica } from '../tempoReal.js';
import { dataHora, tempoDesde } from '../utils.js';
import { TextoSecreto } from './Segredo.jsx';

export default function AgendaGoogle({ aoMensagem, aoErro }) {
  const t = useT();
  const [st, setSt] = useState(null);
  const [agendaId, setAgendaId] = useState('');
  const [ocupado, setOcupado] = useState(false);
  const arquivo = useRef(null);

  const carregar = useCallback(async () => {
    try { setSt(await api('/agenda/status')); } catch (e) { aoErro(e.message); }
  }, [aoErro]);
  useEffect(() => { carregar(); }, [carregar]);
  useAtualizacaoPeriodica(carregar, { semTempoReal: 60000, comTempoReal: 300000 });

  const executar = async (fn) => {
    setOcupado(true);
    aoErro('');
    try { aoMensagem(await fn()); } catch (e) { aoErro(e.message); } finally { setOcupado(false); carregar(); }
  };
  const enviarChave = (e) => {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (f) executar(async () => { await api('/agenda/chave', { method: 'POST', body: { chave: await f.text() } }); return t('agenda.chaveGuardada'); });
  };
  const resumo = (r) => t('agenda.lida', { horarios: r.horarios, remarcadas: r.remarcadas, canceladas: r.canceladas });
  const ligar = (e) => {
    e.preventDefault();
    executar(async () => resumo((await api('/agenda/ligar', { method: 'POST', body: { agenda_id: agendaId } })).resumo));
  };
  const sincronizar = () => executar(async () => resumo((await api('/agenda/sincronizar', { method: 'POST' })).resumo));
  const desligar = () => {
    if (confirm(t('agenda.desligarConfirma'))) executar(async () => { await api('/agenda', { method: 'DELETE' }); setAgendaId(''); return t('agenda.desligada'); });
  };

  const temChave = st?.tem_chave && !st.chave_ilegivel;
  const botaoChave = (
    <>
      <input ref={arquivo} type="file" accept=".json,application/json" hidden onChange={enviarChave} />
      <button type="button" className={`btn btn-pequeno ${temChave ? '' : 'btn-ouro'}`} onClick={() => arquivo.current?.click()} disabled={ocupado}>
        {t(temChave ? 'agenda.trocarChave' : 'agenda.escolherChave')}
      </button>
    </>
  );

  return (
    <section className="cartao-secao">
      <h2>{t('agenda.titulo')}</h2>
      {!st ? <p className="suave">{t('agenda.carregando')}</p> : (
        <>
          <p className="suave pequeno">{t('agenda.explica')}</p>
          {st.sem_horario > 0 && <div className="aviso-reuniao">{t(st.ligada ? 'agenda.semHorarioLigada' : 'agenda.semHorario', { n: st.sem_horario })}</div>}
          {st.ultimo_erro && <div className="erro">{t('agenda.ultimoErro', { erro: st.ultimo_erro })}</div>}

          {st.ligada ? (
            <>
              <dl className="dados-integracao">
                <div><dt>{t('agenda.agenda')}</dt><dd><TextoSecreto valor={st.agenda_id} /></dd></div>
                <div><dt>{t('agenda.ultima')}</dt><dd>{st.ultima_sincronizacao ? `${tempoDesde(st.ultima_sincronizacao)} (${dataHora(st.ultima_sincronizacao)})` : t('agenda.nunca')}</dd></div>
                <div><dt>{t('agenda.futuras')}</dt><dd>{st.futuras}</dd></div>
              </dl>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button type="button" className="btn btn-ouro btn-pequeno" onClick={sincronizar} disabled={ocupado}>{t(ocupado ? 'agenda.lendo' : 'agenda.lerAgora')}</button>
                {botaoChave}
                <button type="button" className="btn btn-pequeno btn-perigo" onClick={desligar} disabled={ocupado}>{t('agenda.desligar')}</button>
              </div>
            </>
          ) : !temChave ? (
            <>
              {st.chave_ilegivel && <div className="erro">{t('agenda.chaveIlegivel')}</div>}
              <ol className="suave pequeno">
                {[1, 2, 3, 4].map((n) => <li key={n}>{t(`agenda.passoChave.${n}`)}</li>)}
              </ol>
              <div>{botaoChave}</div>
            </>
          ) : (
            <form onSubmit={ligar} className="form-token">
              <ol className="suave pequeno">
                <li>{t('agenda.passoAgenda.1')} <TextoSecreto valor={st.email_servico} aoCopiar={() => aoMensagem(t('agenda.emailCopiado'))} /></li>
                <li>{t('agenda.passoAgenda.2')}</li>
                <li>{t('agenda.passoAgenda.3')}</li>
              </ol>
              <label>{t('agenda.id')}
                <input value={agendaId} onChange={(e) => setAgendaId(e.target.value)} placeholder={t('agenda.idExemplo')} disabled={ocupado} autoComplete="off" />
              </label>
              <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                <button className="btn btn-ouro btn-pequeno" disabled={ocupado || !agendaId.trim()}>{t(ocupado ? 'agenda.conferindo' : 'agenda.ligar')}</button>
                {botaoChave}
              </div>
            </form>
          )}
        </>
      )}
    </section>
  );
}
