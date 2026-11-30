// IA → Follow-up e lembretes → "Aprender meu jeito de fazer follow-up".
// Uma IA (modelo escolhido aqui) lê as conversas reais, acha os follow-ups que a equipe fez à mão e escreve o jeito de
// fazer follow-up, que entra no prompt da Alice antes de cada toque. O resultado cai no campo abaixo para revisar e
// salvar (barra "Salvar alterações"); nada é aplicado sozinho. Aqui também liga/desliga a leitura da observação do
// cartão do lead (sigilosa: só contexto, nunca vai para o lead).
import { useEffect, useRef, useState } from 'react';
import { GraduationCap, RefreshCw, Trash2, Lock } from 'lucide-react';
import { api } from '../../api.js';
import { tempoDesde } from '../../utils.js';

const rotuloModelo = (m) => `${m.nome} — ${m.nivel}${m.preco ? ` (${m.preco})` : ''}`;

export default function EstiloFollowup({ fu, mudarFu, pf, admin, aviso, t }) {
  const [previa, setPrevia] = useState(null);
  const [iniciando, setIniciando] = useState(false);
  const [ultimo, setUltimo] = useState(null);
  const consumido = useRef(null);
  const estudo = pf.estudo || { status: 'parada' };
  const rodando = estudo.status === 'rodando';
  const dias = Number(fu.estudo_dias) || 90;

  // Quantos follow-ups da equipe existem no período (antes de gastar com o estudo)
  useEffect(() => {
    if (!admin) return undefined;
    const id = setTimeout(() => {
      api(`/ia/followup/estudo/previa?dias=${dias}`).then(setPrevia).catch(() => setPrevia(null));
    }, 500);
    return () => clearTimeout(id);
  }, [admin, dias]);

  // O estudo terminou: o texto vai para o campo (como alteração não salva) e a tarefa é dispensada
  useEffect(() => {
    if (!['concluida', 'erro'].includes(estudo.status) || consumido.current === estudo.iniciada_em) return;
    consumido.current = estudo.iniciada_em;
    if (estudo.status === 'erro') aviso(estudo.erro, 'erro');
    else {
      const r = estudo.resultado;
      const info = { ...r.estatisticas, modelo: r.modelo, dias: estudo.dias };
      mudarFu(r.sem_mudancas ? { estilo_lido_ate: r.lido_ate } : { estilo: r.estilo, estilo_lido_ate: r.lido_ate, estilo_info: info, usar_estilo: true });
      setUltimo(r);
    }
    api('/ia/followup/estudo/dispensar', { method: 'POST' }).catch(() => {});
  }, [estudo, aviso, mudarFu]);

  const rodar = async (tipo) => {
    setIniciando(true);
    setUltimo(null);
    try {
      await api('/ia/followup/estudo', {
        method: 'POST',
        body: { tipo, dias, modelo: fu.modelo_estudo, ...(tipo === 'atualizar' ? { atual: fu.estilo, lido_ate: fu.estilo_lido_ate } : {}) },
      });
    } catch (e) { aviso(e.message, 'erro'); } finally { setIniciando(false); }
  };

  const info = fu.estilo_info;
  return (
    <section className="cartao-secao">
      <h2 className="fu-titulo">{t('ia.followup.estilo.titulo')}</h2>
      <p className="suave pequeno">{t('ia.followup.estilo.explica')}</p>

      <div className="fu-form">
        <label className="fu-campo fu-largo">
          <span className="fu-rotulo">{t('ia.followup.estilo.modelo')}</span>
          <select value={fu.modelo_estudo} disabled={!admin || rodando} onChange={(e) => mudarFu({ modelo_estudo: e.target.value })}>
            {pf.modelos.map((m) => <option key={m.id} value={m.id}>{rotuloModelo(m)}</option>)}
          </select>
        </label>
        <label className="fu-campo">
          <span className="fu-rotulo">{t('ia.followup.estilo.dias')}</span>
          <input type="number" min="7" max="365" disabled={!admin || rodando} value={fu.estudo_dias} onChange={(e) => mudarFu({ estudo_dias: e.target.value })} />
        </label>
      </div>
      {admin && previa && (
        <p className="suave pequeno fu-estilo-previa">
          {previa.followups
            ? t('ia.followup.estilo.previa', { dias: previa.dias, n: previa.followups, leads: previa.conversas, taxa: previa.taxa_resposta })
            : t('ia.followup.estilo.previaVazia', { dias: previa.dias })}
        </p>
      )}

      {admin && (
        <div className="fu-linha fu-estilo-acoes">
          <button type="button" className="btn btn-ouro btn-pequeno" disabled={rodando || iniciando || !pf.chave_configurada} onClick={() => rodar('estudar')}>
            <GraduationCap size={13} /> {t('ia.followup.estilo.estudar')}
          </button>
          <button type="button" className="btn btn-pequeno" disabled={rodando || iniciando || !pf.chave_configurada || !fu.estilo?.trim()} title={t('ia.followup.estilo.atualizarDica')} onClick={() => rodar('atualizar')}>
            <RefreshCw size={13} /> {t('ia.followup.estilo.atualizar')}
          </button>
        </div>
      )}

      {rodando && (
        <div className="ia-playbook-tarefa">
          <div className="carregando pequeno" />
          <span>{t(estudo.tipo === 'atualizar' ? 'ia.followup.estilo.rodandoAtualizar' : 'ia.followup.estilo.rodando', { dias: estudo.dias, modelo: estudo.modelo, desde: tempoDesde(estudo.iniciada_em) })}</span>
        </div>
      )}

      {ultimo && (
        <div className="ia-playbook-mudancas">
          <b>{ultimo.sem_mudancas ? t('ia.followup.estilo.semMudancas') : t('ia.followup.estilo.pronto', { n: ultimo.estatisticas.followups, leads: ultimo.estatisticas.conversas, taxa: ultimo.estatisticas.taxa_resposta })}</b>
          {ultimo.mudancas?.length > 0 && <ul>{ultimo.mudancas.map((m, i) => <li key={i}>{m}</li>)}</ul>}
          {ultimo.linhas_cortadas > 0 && <p className="suave pequeno">{t('ia.followup.estilo.cortadas', { n: ultimo.linhas_cortadas })}</p>}
          {!ultimo.completo && <p className="erro-salvar">{t('ia.followup.estilo.incompleto')}</p>}
          {!ultimo.sem_mudancas && <p className="suave pequeno">{t('ia.followup.estilo.revisar')}</p>}
        </div>
      )}

      <label className="dp-check fu-check">
        <input type="checkbox" checked={Boolean(fu.usar_estilo)} disabled={!admin || !fu.estilo?.trim()} onChange={(e) => mudarFu({ usar_estilo: e.target.checked })} />
        <span>{t('ia.followup.estilo.usar')}</span>
      </label>

      <label className="fu-campo">
        <span className="fu-rotulo fu-rotulo-acao">
          {t('ia.followup.estilo.campo')}
          {admin && fu.estilo?.trim() && (
            <button type="button" className="btn btn-pequeno" disabled={rodando} onClick={(e) => { e.preventDefault(); mudarFu({ estilo: '', estilo_info: null, estilo_lido_ate: null }); setUltimo(null); }}>
              <Trash2 size={12} /> {t('ia.followup.estilo.apagar')}
            </button>
          )}
        </span>
        <textarea rows={12} disabled={!admin || rodando} maxLength={12000} value={fu.estilo || ''} placeholder={t('ia.followup.estilo.vazio')} onChange={(e) => mudarFu({ estilo: e.target.value })} />
        {fu.estilo?.trim() && (
          <span className="suave pequeno">
            {fu.estilo_atualizado_em ? t('ia.followup.estilo.atualizadoEm', { quando: tempoDesde(fu.estilo_atualizado_em) }) : t('ia.followup.estilo.naoSalvo')}
            {info ? ` · ${t('ia.followup.estilo.base', { n: info.followups, leads: info.conversas, taxa: info.taxa_resposta, modelo: info.modelo, dias: info.dias })}` : ''}
          </span>
        )}
      </label>

      <label className="dp-check fu-check">
        <input type="checkbox" checked={Boolean(fu.usar_observacoes)} disabled={!admin} onChange={(e) => mudarFu({ usar_observacoes: e.target.checked })} />
        <span><Lock size={12} /> {t('ia.followup.estilo.observacoes')}</span>
      </label>
      <p className="suave pequeno">{t('ia.followup.estilo.sigilo')}</p>
    </section>
  );
}
