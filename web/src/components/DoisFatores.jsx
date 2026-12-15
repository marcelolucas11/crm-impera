import { useEffect, useState } from 'react';
import { Copy, Download, ShieldCheck } from 'lucide-react';
import { api } from '../api.js';
import { dataHora } from '../utils.js';
import { useT } from '../i18n/index.jsx';
import { useModoLive } from '../modoLive.js';
import Modal from './Modal.jsx';
import CampoSenha, { CampoCodigo } from './CampoSenha.jsx';
import { TextoSecreto } from './Segredo.jsx';

// Minha conta → Dois fatores. Desligado: senha → QR code → códigos reserva. Ligado: códigos novos ou desligar.
export default function DoisFatores({ onFechar, aoMudar }) {
  const t = useT();
  const { ativo: live } = useModoLive();
  const [estado, setEstado] = useState(null);
  const [passo, setPasso] = useState('inicio'); // inicio | qr | reserva | confirmar
  const [acao, setAcao] = useState(null); // confirmar: 'reserva' | 'desligar'
  const [dados, setDados] = useState(null); // { qr, segredo }
  const [reserva, setReserva] = useState([]);
  const [senha, setSenha] = useState('');
  const [codigo, setCodigo] = useState('');
  const [erro, setErro] = useState('');
  const [copiado, setCopiado] = useState('');
  const [enviando, setEnviando] = useState(false);

  const carregar = () => api('/auth/2fa').then((d) => { setEstado(d); aoMudar?.(d); }).catch((e) => setErro(e.message));
  useEffect(() => { carregar(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const ir = (novo) => { setPasso(novo); setSenha(''); setCodigo(''); setErro(''); setCopiado(''); };
  const executar = (fn) => async (e) => {
    e.preventDefault();
    setErro(''); setEnviando(true);
    try { await fn(); } catch (err) { setErro(err.message); setCodigo(''); } finally { setEnviando(false); }
  };
  const iniciar = executar(async () => { setDados(await api('/auth/2fa/iniciar', { method: 'POST', body: { senha } })); ir('qr'); });
  const ativar = executar(async () => {
    setReserva((await api('/auth/2fa/ativar', { method: 'POST', body: { codigo } })).reserva);
    setDados(null); ir('reserva'); carregar();
  });
  const confirmar = executar(async () => {
    const d = await api(`/auth/2fa/${acao}`, { method: 'POST', body: { senha, codigo } });
    if (acao === 'reserva') { setReserva(d.reserva); ir('reserva'); } else ir('inicio');
    carregar();
  });

  const textoReserva = () => `${t('doisFatores.arquivo')}\n\n${reserva.join('\n')}\n`;
  const copiar = (texto, qual) => navigator.clipboard?.writeText(texto).then(() => setCopiado(qual));
  const baixar = () => {
    const url = URL.createObjectURL(new Blob([textoReserva()], { type: 'text/plain' }));
    Object.assign(document.createElement('a'), { href: url, download: 'codigos-reserva-crm-impera.txt' }).click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  const fechar = () => {
    if (passo === 'reserva' && !confirm(t('doisFatores.confirmarFechar'))) return;
    onFechar();
  };

  return (
    <Modal titulo={t('doisFatores.titulo')} onFechar={fechar}>
      <div className="dois-fatores">
        {!estado && !erro && <div className="carregando" />}

        {estado && !estado.ativo && passo === 'inicio' && (
          <form className="form" onSubmit={iniciar}>
            <p>{t('doisFatores.explica')}</p>
            <p className="suave">{t('doisFatores.precisa')}</p>
            <label>{t('doisFatores.senhaAtual')}
              <CampoSenha autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} required autoFocus />
            </label>
            {erro && <div className="erro">{erro}</div>}
            <button className="btn btn-ouro" disabled={enviando}>{t('doisFatores.comecar')}</button>
          </form>
        )}

        {passo === 'qr' && dados && (
          <form className="form" onSubmit={ativar}>
            <p>{t('doisFatores.lerQr')}</p>
            {live ? <p className="dois-fatores-qr-coberto">{t('doisFatores.qrNoLive')}</p>
              : <img className="dois-fatores-qr" src={dados.qr} alt={t('doisFatores.qrAlt')} width={200} height={200} />}
            <details>
              <summary>{t('doisFatores.semCamera')}</summary>
              <p className="suave">{t('doisFatores.digiteChave')}</p>
              <TextoSecreto valor={dados.segredo.match(/.{1,4}/g).join(' ')} codigo aoCopiar={() => setCopiado('chave')} />
            </details>
            <label>{t('doisFatores.codigoDoApp')}
              <CampoCodigo value={codigo} onChange={setCodigo} />
            </label>
            {erro && <div className="erro">{erro}</div>}
            <button className="btn btn-ouro" disabled={enviando}>{t('doisFatores.ligar')}</button>
          </form>
        )}

        {passo === 'reserva' && (
          <div className="form">
            <p>{t('doisFatores.reservaExplica')}</p>
            {live ? <p className="dois-fatores-qr-coberto">{t('doisFatores.reservaNoLive')}</p>
              : <ul className="dois-fatores-reserva">{reserva.map((c) => <li key={c}><code>{c}</code></li>)}</ul>}
            <div className="acoes-linha">
              <button type="button" className="btn btn-pequeno" onClick={() => copiar(textoReserva(), 'reserva')}><Copy size={14} /> {t(copiado === 'reserva' ? 'doisFatores.copiado' : 'doisFatores.copiar')}</button>
              <button type="button" className="btn btn-pequeno" onClick={baixar}><Download size={14} /> {t('doisFatores.baixar')}</button>
            </div>
            <button type="button" className="btn btn-ouro" onClick={onFechar}>{t('doisFatores.jaGuardei')}</button>
          </div>
        )}

        {estado?.ativo && passo === 'inicio' && (
          <div className="form">
            <p className="dois-fatores-ativo"><ShieldCheck size={18} /> {t('doisFatores.ligadoDesde', { quando: dataHora(estado.desde) })}</p>
            <p className={estado.reserva <= 2 ? 'alerta' : 'suave'}>{t(estado.reserva === 1 ? 'doisFatores.reservaResta' : 'doisFatores.reservaRestam', { n: estado.reserva })}</p>
            {erro && <div className="erro">{erro}</div>}
            <div className="acoes-linha">
              <button type="button" className="btn" onClick={() => { setAcao('reserva'); ir('confirmar'); }}>{t('doisFatores.novosCodigos')}</button>
              <button type="button" className="btn btn-perigo" onClick={() => { setAcao('desligar'); ir('confirmar'); }}>{t('doisFatores.desligar')}</button>
            </div>
          </div>
        )}

        {passo === 'confirmar' && (
          <form className="form" onSubmit={confirmar}>
            <p>{t(`doisFatores.confirmar.${acao}`)}</p>
            <label>{t('doisFatores.senhaAtual')}
              <CampoSenha autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} required autoFocus />
            </label>
            <label>{t('doisFatores.codigoDoApp')}
              <input className="campo-codigo" type="text" autoComplete="one-time-code" inputMode={acao === 'desligar' ? 'text' : 'numeric'} placeholder="000000"
                value={codigo} onChange={(e) => setCodigo(e.target.value.toUpperCase().slice(0, 12))} required />
            </label>
            {erro && <div className="erro">{erro}</div>}
            <div className="acoes-linha">
              <button type="button" className="btn" onClick={() => ir('inicio')}>{t('ambientes.cancelar')}</button>
              <button className={`btn ${acao === 'desligar' ? 'btn-perigo' : 'btn-ouro'}`} disabled={enviando}>{t(acao === 'desligar' ? 'doisFatores.desligar' : 'doisFatores.gerar')}</button>
            </div>
          </form>
        )}
        {!estado && erro && <div className="erro">{erro}</div>}
      </div>
    </Modal>
  );
}
