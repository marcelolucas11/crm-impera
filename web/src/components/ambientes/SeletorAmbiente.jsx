// Seletor de ambiente no topo (só aparece para quem pode abrir mais de um: ADM, gerente ou quem recebeu acesso).
// Trocar recarrega a aba inteira no ambiente escolhido; cada aba do navegador pode ficar num ambiente diferente.
import { useState } from 'react';
import { Layers, Check } from 'lucide-react';
import { useT } from '../../i18n/index.jsx';
import { trocarAmbiente } from '../../base.js';

export default function SeletorAmbiente({ ambiente }) {
  const t = useT();
  const [aberto, setAberto] = useState(false);
  const lista = ambiente?.lista || [];
  if (lista.length < 2 || !ambiente?.ativo) return null;
  const nome = (a) => (a.meu ? t('ambientes.meu', { nome: a.nome }) : a.nome);
  return (
    <div className="seletor-ambiente">
      <button type="button" className={`seletor-ambiente-botao ${ambiente.proprio ? '' : 'outro'}`} onClick={() => setAberto(!aberto)}
        title={t('ambientes.seletor.dica')} aria-haspopup="listbox" aria-expanded={aberto}>
        <Layers size={15} aria-hidden="true" />
        <span className="seletor-ambiente-nome">{ambiente.ativo.nome}</span>
      </button>
      {aberto && (
        <div className="menu seletor-ambiente-menu" role="listbox" onMouseLeave={() => setAberto(false)}>
          <div className="menu-nome">{t('ambientes.seletor.titulo')}</div>
          {lista.map((a) => (
            <button key={a.id} type="button" role="option" aria-selected={a.id === ambiente.ativo.id}
              onClick={() => { setAberto(false); if (a.id !== ambiente.ativo.id) trocarAmbiente(a.id); }}>
              {a.id === ambiente.ativo.id ? <Check size={14} /> : <span className="seletor-ambiente-vazio" />}
              {nome(a)}
              {a.principal && <small className="suave"> · {t('ambientes.principal')}</small>}
              {a.arquivado && <small className="suave"> · {t('ambientes.arquivado')}</small>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
