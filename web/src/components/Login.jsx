import { useEffect, useState } from 'react';
import { ArrowLeft } from 'lucide-react';
import { api } from '../api.js';
import logo from '../assets/logo-impera.png';
import FundoLogo3D from './FundoLogo3D.jsx';
import { useT } from '../i18n/index.jsx';
import SeletorIdioma from './SeletorIdioma.jsx';
import CampoSenha, { CampoCodigo } from './CampoSenha.jsx';

const REENVIO_S = 60;

// Passos: entrar → (2fa) · esqueci → codigo → senha → entrar
// O passo mostrado aqui é só o desenho: o servidor guarda em que ponto este navegador está e recusa o que estiver fora de ordem.
export default function Login({ aoEntrar }) {
  const t = useT();
  const [passo, setPasso] = useState('entrar');
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [codigo, setCodigo] = useState('');
  const [reserva, setReserva] = useState(false); // digitando um código reserva no lugar do código do aplicativo
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [espera, setEspera] = useState(0); // segundos até poder pedir outro código

  const ir = (novo, { mensagem = '', falha = '' } = {}) => {
    setPasso(novo); setCodigo(''); setSenha(''); setReserva(false); setErro(falha); setAviso(mensagem);
  };

  // No celular, abrir o app de e-mail ou o autenticador pode recarregar esta tela: volta de onde parou
  useEffect(() => {
    api('/auth/andamento').then((d) => {
      if (!d.etapa) return;
      if (d.email) setEmail(d.email);
      setPasso(d.etapa);
    }).catch(() => {});
  }, []);

  useEffect(() => {
    if (!espera) return undefined;
    const relogio = setTimeout(() => setEspera(espera - 1), 1000);
    return () => clearTimeout(relogio);
  }, [espera]);

  const executar = (fn) => async (e) => {
    e?.preventDefault();
    setErro(''); setAviso(''); setEnviando(true);
    try { await fn(); } catch (err) {
      setCodigo('');
      // Segundo fator: o tempo acabou ou a senha mudou no meio. Começa de novo.
      if (passo === '2fa' && err.status === 401) ir('entrar', { falha: err.message });
      else setErro(err.message);
    } finally { setEnviando(false); }
  };

  const entrar = executar(async () => {
    const d = await api('/auth/login', { method: 'POST', body: { email, senha } });
    if (d.dois_fatores) ir('2fa'); else aoEntrar(d.user);
  });
  const confirmar2fa = executar(async () => {
    const d = await api('/auth/login/2fa', { method: 'POST', body: { codigo } });
    aoEntrar(d.user);
  });
  const pedirCodigo = executar(async () => {
    const d = await api('/auth/esqueci', { method: 'POST', body: { email } });
    setEspera(REENVIO_S);
    ir('codigo', { mensagem: t('login.codigoEnviado', { email, minutos: d.minutos }) });
  });
  const conferirCodigo = executar(async () => {
    await api('/auth/esqueci/codigo', { method: 'POST', body: { codigo } });
    ir('senha');
  });
  const salvarSenha = executar(async () => {
    await api('/auth/esqueci/senha', { method: 'POST', body: { nova: senha } });
    ir('entrar', { mensagem: t('login.senhaTrocada') });
  });
  // Voltar também apaga o pedido no servidor: recarregar a página não traz o passo antigo de novo
  const voltar = () => {
    api('/auth/logout', { method: 'POST' }).catch(() => {});
    ir('entrar');
  };

  const enviar = { entrar, '2fa': confirmar2fa, esqueci: pedirCodigo, codigo: conferirCodigo, senha: salvarSenha }[passo];
  const botao = enviando
    ? t(passo === 'entrar' || passo === '2fa' ? 'login.entrando' : 'login.aguarde')
    : t({ entrar: 'login.entrar', '2fa': 'login.entrar', esqueci: 'login.enviarCodigo', codigo: 'login.confirmarCodigo', senha: 'login.salvarSenha' }[passo]);

  return (
    <div className="tela-cheia login-fundo">
      <FundoLogo3D modo="login" />
      <form className="login-caixa" onSubmit={enviar}>
        <div className="login-marca">
          <img className="login-logo" src={logo} alt="" />
          <div className="marca marca-grande">IMPERA <span>CRM</span></div>
          <p className="login-sub">{t('login.sub')}</p>
        </div>

        {passo !== 'entrar' && (
          <div className="login-passo">
            <h1>{t(`login.titulo.${passo}`)}</h1>
            {!(passo === 'codigo' && aviso) && <p>{t(passo === '2fa' && reserva ? 'login.explica.reserva' : `login.explica.${passo}`, { email })}</p>}
          </div>
        )}
        {aviso && <div className="sucesso" role="status">{aviso}</div>}

        {(passo === 'entrar' || passo === 'esqueci') && (
          <label>
            {t('login.email')}
            <input type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required autoFocus={!email} />
          </label>
        )}
        {passo === 'entrar' && (
          <div className="login-senha">
            <label>
              {t('login.senha')}
              <CampoSenha semTrava autoComplete="current-password" value={senha} onChange={(e) => setSenha(e.target.value)} required autoFocus={Boolean(email)} />
            </label>
            <button type="button" className="link-botao" onClick={() => ir('esqueci')}>{t('login.esqueci')}</button>
          </div>
        )}
        {(passo === 'codigo' || (passo === '2fa' && !reserva)) && (
          <label>
            {t('login.codigo')}
            <CampoCodigo key={passo} value={codigo} onChange={setCodigo} autoFocus />
          </label>
        )}
        {passo === '2fa' && reserva && (
          <label>
            {t('login.codigoReserva')}
            <input className="campo-codigo campo-reserva" type="text" autoComplete="off" autoCapitalize="characters" spellCheck={false} placeholder="XXXXX-XXXXX"
              value={codigo} onChange={(e) => setCodigo(e.target.value.toUpperCase().slice(0, 12))} required autoFocus />
          </label>
        )}
        {passo === 'senha' && (
          <label>
            {t('login.senhaNova')}
            {/* Para o gerenciador de senhas saber de qual conta é a senha nova */}
            <input type="email" autoComplete="username" value={email} readOnly hidden />
            <CampoSenha semTrava autoComplete="new-password" value={senha} onChange={(e) => setSenha(e.target.value)} minLength={8} maxLength={200} required autoFocus />
          </label>
        )}

        {erro && <div className="erro" role="alert">{erro}</div>}
        <button className="btn btn-ouro" disabled={enviando}>{botao}</button>

        {passo !== 'entrar' && (
          <div className="login-opcoes">
            <button type="button" className="link-botao" onClick={voltar}><ArrowLeft size={14} /> {t('login.voltar')}</button>
            {passo === 'codigo' && (
              <button type="button" className="link-botao" onClick={pedirCodigo} disabled={enviando || espera > 0}>
                {espera > 0 ? t('login.reenviarEm', { s: espera }) : t('login.reenviar')}
              </button>
            )}
            {passo === '2fa' && (
              <button type="button" className="link-botao" onClick={() => { setReserva(!reserva); setCodigo(''); setErro(''); }}>
                {t(reserva ? 'login.usarAplicativo' : 'login.usarReserva')}
              </button>
            )}
          </div>
        )}
        {passo === 'entrar' && <SeletorIdioma compacto />}
      </form>
    </div>
  );
}
