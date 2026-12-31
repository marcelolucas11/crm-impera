// "Canais da Alice": os números de WhatsApp e os perfis do Instagram deste ambiente lado a lado, com o liga/desliga de cada um,
// quantas pessoas ela atende agora, quantas esperam a equipe e o que fez nos últimos 7 dias. Muda na hora, sem salvar.
import { useCallback, useEffect, useState } from 'react';
import { Camera as IconeInstagram, MessageCircle, Radio } from 'lucide-react';
import { api } from '../../api.js';
import { useEvento } from '../../tempoReal.js';
import { formatarTelefone } from '../../utils.js';
import { useT } from '../../i18n/index.jsx';
import { pode } from '../../permissoes.js';
import { Interruptor, useAviso } from '../disparos/comum.jsx';

function Canal({ icone, nome, detalhe, ligado, podeMudar, aoMudar, numeros, t }) {
  return (
    <div className={`ia-canal${ligado ? ' ligado' : ''}`}>
      <div className="ia-canal-topo">
        {icone}
        <span className="ia-canal-nome"><b>{nome}</b><small>{detalhe}</small></span>
        <Interruptor ligado={ligado} aoMudar={aoMudar} disabled={!podeMudar} rotulo={t(ligado ? 'ia.canais.ligada' : 'ia.canais.desligada')} />
      </div>
      <dl>
        {numeros.map(([chave, valor]) => <div key={chave}><dt>{t(`ia.canais.${chave}`)}</dt><dd>{valor}</dd></div>)}
      </dl>
    </div>
  );
}

export default function CanaisDaAlice({ user, numeros, modo, ativa, admin, aoMudarNumero }) {
  const t = useT();
  const aviso = useAviso();
  const veInstagram = pode(user, 'instagram');
  const [perfis, setPerfis] = useState([]);
  const carregar = useCallback(() => { if (veInstagram) api('/instagram/alice').then((d) => setPerfis(d.canais)).catch(() => {}); }, [veInstagram]);
  useEffect(() => { carregar(); }, [carregar]);
  useEvento('instagram', (d) => { if (d?.perfis || d?.ia || d?.reconectou) carregar(); });

  const mudarPerfil = async (p, ligado) => {
    try {
      await api(`/instagram/perfis/${p.id}`, { method: 'PATCH', body: { alice_ativa: ligado } });
      setPerfis((x) => x.map((y) => (y.id === p.id ? { ...y, alice_ativa: ligado } : y)));
      aviso(t(ligado ? 'instagram.perfil.aliceLigada' : 'instagram.perfil.aliceDesligada', { perfil: p.username }), 'info');
    } catch (e) { aviso(e.message, 'erro'); }
  };
  const nomeDoModo = (m) => t(`ia.canais.modo.${m === 'igual' ? (modo === 'sugestao' ? 'copiloto' : 'automatico') : m}`);

  return (
    <section className="cartao-secao">
      <h2><Radio size={16} /> {t('ia.canais.titulo')}</h2>
      <p className="suave pequeno">{t('ia.canais.explica')}</p>
      {!ativa && <p className="dp-dica-admin">{t('ia.canais.iaDesligada')}</p>}
      {!numeros.length && <p className="suave pequeno">{t('ambientes.numero.nenhumDoAmbiente')}</p>}
      <div className="ia-canais">
        {numeros.map((n) => (
          <Canal key={`n${n.id}`} t={t} icone={<MessageCircle size={18} />} nome={n.nome} detalhe={[n.phone && formatarTelefone(n.phone), nomeDoModo('igual')].filter(Boolean).join(' · ')}
            ligado={n.ia_atende} podeMudar={admin} aoMudar={(v) => aoMudarNumero(n, v)}
            numeros={[['atendendo', n.atendendo], ['aguardando', n.aguardando], ['semana', n.atendidas_semana]]} />
        ))}
        {perfis.map((p) => (
          <Canal key={`p${p.id}`} t={t} icone={<IconeInstagram size={18} />} nome={`@${p.username}`} detalhe={`${t('ia.canais.direct')} · ${nomeDoModo(p.modo)}`}
            ligado={p.alice_ativa} podeMudar={user?.role === 'admin'} aoMudar={(v) => mudarPerfil(p, v)}
            numeros={[['atendendo', p.atendendo], ['aguardando', p.aguardando], ['semana', p.semana.atendidas], ['leads', p.semana.leads]]} />
        ))}
      </div>
    </section>
  );
}
