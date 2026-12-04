// "Meu ambiente": começar do modelo base da Impera ou copiar a configuração de outro ambiente (marcando o que copiar).
// Nunca vão junto: leads, conversas, números, Calendly e chaves. A Alice chega desligada: quem é dono liga quando quiser.
import { useEffect, useState } from 'react';
import { LayoutTemplate } from 'lucide-react';
import { api } from '../../api.js';
import { useT } from '../../i18n/index.jsx';
import './ambientes.css';

export default function BaseDoAmbiente({ ambiente, aoMensagem, aoErro }) {
  const t = useT();
  const [partes, setPartes] = useState([]);
  const [marcadas, setMarcadas] = useState({});
  const [origem, setOrigem] = useState('modelo');
  const [lista, setLista] = useState([]);
  const [rodando, setRodando] = useState(false);
  const atual = ambiente?.ativo?.id;

  useEffect(() => {
    api('/ambientes/modelo').then((d) => {
      setPartes(d.partes);
      setMarcadas(Object.fromEntries(d.partes.map((p) => [p.chave, p.chave !== 'playbook'])));
    }).catch(() => {});
    api('/ambientes').then((d) => setLista(d.ambientes.filter((a) => a.id !== atual))).catch(() => {});
  }, [atual]);

  if (!atual || !partes.length) return null;
  const escolhidas = Object.entries(marcadas).filter(([, v]) => v).map(([k]) => k);
  const aplicar = async () => {
    const deOnde = origem === 'modelo' ? t('ambientes.base.doModelo') : lista.find((a) => a.id === Number(origem))?.nome;
    if (!window.confirm(t('ambientes.base.confirmar', { origem: deOnde }))) return;
    setRodando(true);
    aoErro?.(''); aoMensagem?.('');
    try {
      if (origem === 'modelo') await api(`/ambientes/${atual}/aplicar-modelo`, { method: 'POST', body: { partes: escolhidas } });
      else await api(`/ambientes/${atual}/copiar-de`, { method: 'POST', body: { origem_id: Number(origem), partes: escolhidas } });
      aoMensagem?.(t('ambientes.base.feito'));
    } catch (e) { aoErro?.(e.message); } finally { setRodando(false); }
  };

  return (
    <section className="cartao-secao">
      <h2><LayoutTemplate size={16} /> {t('ambientes.base.titulo')}</h2>
      <p className="suave pequeno">{t('ambientes.base.explica')}</p>
      <label>{t('ambientes.base.origem')}
        <select value={origem} onChange={(e) => setOrigem(e.target.value)}>
          <option value="modelo">{t('ambientes.base.doModelo')}</option>
          {lista.map((a) => <option key={a.id} value={a.id}>{t('ambientes.base.copiarDe', { nome: a.nome })}</option>)}
        </select>
      </label>
      <div className="amb-perm-grade">
        {partes.filter((p) => origem !== 'modelo' || p.chave !== 'playbook').map((p) => (
          <label key={p.chave}>
            <input type="checkbox" checked={Boolean(marcadas[p.chave])} onChange={() => setMarcadas((m) => ({ ...m, [p.chave]: !m[p.chave] }))} />
            <span>{t(`ambientes.parte.${p.chave}`)}</span>
          </label>
        ))}
      </div>
      <p className="suave pequeno">{t('ambientes.base.nuncaVai')}</p>
      <div className="acoes-linha">
        <button type="button" className="btn btn-ouro" disabled={rodando || !escolhidas.length} onClick={aplicar}>{t('ambientes.base.aplicar')}</button>
      </div>
    </section>
  );
}
