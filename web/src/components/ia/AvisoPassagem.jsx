// Aviso flutuante quando a IA passa um lead para a equipe (qualquer tela do CRM). Some sozinho depois de 15 segundos na
// tela; com o mouse em cima (ou a aba escondida) o tempo não corre. O lead continua marcado como "IA chamou você".
import { useEffect, useState } from 'react';
import { BellRing } from 'lucide-react';
import { useEvento } from '../../tempoReal.js';
import { textoParaExibir } from '../../modoLive.js';
import './ia.css';

const SOME_EM_MS = 15000;

export default function AvisoPassagem({ aoAbrir }) {
  const [aviso, setAviso] = useState(null);
  const [parado, setParado] = useState(false);
  const [escondida, setEscondida] = useState(() => document.hidden);
  useEffect(() => {
    const ver = () => setEscondida(document.hidden);
    document.addEventListener('visibilitychange', ver);
    return () => document.removeEventListener('visibilitychange', ver);
  }, []);
  useEffect(() => {
    if (!aviso || parado || escondida) return undefined;
    const t = setTimeout(() => setAviso(null), SOME_EM_MS);
    return () => clearTimeout(t);
  }, [aviso, parado, escondida]);
  useEvento('ia', (d) => {
    if (!d?.handoff) return;
    setParado(false);
    setAviso(d);
    try {
      if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
        new Notification('IA passou um lead para você', { body: textoParaExibir(d.motivo) || 'Abra o CRM para continuar o atendimento.' });
      }
    } catch { /* sem notificação do navegador */ }
  });
  if (!aviso) return null;
  const chave = aviso.lead_id ? `l:${aviso.lead_id}` : aviso.chave;
  return (
    <div className="ia-toast ia-toast-passagem" role="status" onMouseEnter={() => setParado(true)} onMouseLeave={() => setParado(false)}>
      <BellRing size={18} />
      <div>
        <b>A IA passou um lead para você</b>
        <div className="suave pequeno">{aviso.motivo}</div>
        <div className="ia-toast-acoes">
          <button type="button" className="btn btn-ouro btn-pequeno" onClick={() => { aoAbrir?.(chave); setAviso(null); }}>Abrir conversa</button>
          <button type="button" className="btn btn-pequeno" onClick={() => setAviso(null)}>Fechar</button>
        </div>
      </div>
    </div>
  );
}
