// Faixa fixa quando a aba está no ambiente de outra pessoa (ADM vendo o do Rodrigo, gerente no de um funcionário):
// deixa claro de quem são os dados, a Alice e os números que aparecem, e volta para o próprio com um clique.
import { Eye, Undo2 } from 'lucide-react';
import './ambientes.css';
import { useT } from '../../i18n/index.jsx';
import { trocarAmbiente } from '../../base.js';

export default function FaixaAmbiente({ ambiente }) {
  const t = useT();
  if (!ambiente?.ativo || ambiente.proprio) return null;
  return (
    <div className="faixa-ambiente" role="status">
      <Eye size={15} aria-hidden="true" />
      <span>
        {t('ambientes.faixa.texto', { nome: ambiente.ativo.nome })}
        {ambiente.ativo.arquivado && <b> · {t('ambientes.arquivado')}</b>}
      </span>
      {ambiente.meu && (
        <button type="button" className="btn btn-pequeno" onClick={() => trocarAmbiente(ambiente.meu)}>
          <Undo2 size={13} /> {t('ambientes.faixa.voltar')}
        </button>
      )}
    </div>
  );
}
