import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../api.js';
import { dataHora, tempoDesde } from '../utils.js';
import WhatsAppNumeros from './WhatsAppNumeros.jsx';
import CalendlyStatus from './CalendlyStatus.jsx';
import FormulariosYay from './FormulariosYay.jsx';
import SegredosYay from './SegredosYay.jsx';
import Atualizacao from './Atualizacao.jsx';
import { FotoUsuario, CampoFoto, prepararFoto } from './FotoUsuario.jsx';
import { TextoSecreto } from './Segredo.jsx';
import TrocarSenha from './TrocarSenha.jsx';
import DoisFatores from './DoisFatores.jsx';
import CampoSenha from './CampoSenha.jsx';
import AcessoPessoa from './AcessoPessoa.jsx';
import EmailCrm from './EmailCrm.jsx';
import Permissoes from './Permissoes.jsx';
import InstagramConexao from './instagram/InstagramConexao.jsx';
import { ConfigModoLive } from './ModoLive.jsx';
import { ConfigAparencia } from './ConfigAparencia.jsx';
import { useT } from '../i18n/index.jsx';
import { Camera, Trash2, KeyRound, ShieldCheck, Settings, BellRing, ScrollText, Building2 } from 'lucide-react';
import Administracao from './ambientes/Administracao.jsx';
import BaseDoAmbiente from './ambientes/BaseDoAmbiente.jsx';
import Modal from './Modal.jsx';
import NotificacoesApp from './notificacoes/NotificacoesApp.jsx';
import LogsSistema, { ultimoVisto } from './logs/LogsSistema.jsx';
import { pode } from '../permissoes.js';
import { useEvento } from '../tempoReal.js';

const NOVO_VAZIO = { name: '', email: '', senha: '', cargo: 'funcionario', foto: '' };

// Foto na tabela da equipe: clicar troca, o ✕ remove
function FotoDaLinha({ u, executar, aoErro }) {
  const entrada = useRef(null);
  const escolher = async (e) => {
    const arquivo = e.target.files?.[0];
    e.target.value = '';
    if (!arquivo) return;
    try {
      const foto = await prepararFoto(arquivo);
      executar(() => api(`/users/${u.id}/foto`, { method: 'PUT', body: { foto } }), `Foto de ${u.name} atualizada.`);
    } catch (err) { aoErro(err.message); }
  };
  return (
    <span className="foto-linha">
      <button type="button" className="foto-linha-botao" onClick={() => entrada.current?.click()} title={u.foto ? 'Trocar a foto' : 'Adicionar uma foto'}>
        <FotoUsuario usuario={u} tamanho={34} titulo="" />
        <span className="foto-linha-camera">+</span>
      </button>
      {u.foto && (
        <button type="button" className="foto-linha-remover" title="Remover a foto" aria-label={`Remover a foto de ${u.name}`}
          onClick={() => executar(() => api(`/users/${u.id}/foto`, { method: 'DELETE' }), `Foto de ${u.name} removida.`)}>×</button>
      )}
      <input ref={entrada} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={escolher} />
    </span>
  );
}

// Minha conta: minha foto (aparece nos cartões dos leads de que sou responsável) e minha senha
function MinhaConta({ user, aoMudarFoto, aoMensagem, aoErro }) {
  const t = useT();
  const entrada = useRef(null);
  const [trocandoSenha, setTrocandoSenha] = useState(false);
  const [vendo2fa, setVendo2fa] = useState(false);
  const [tem2fa, setTem2fa] = useState(null); // null = ainda não sei
  useEffect(() => { api('/auth/2fa').then((d) => setTem2fa(d.ativo)).catch(() => {}); }, []);
  const escolher = async (e) => {
    const arquivo = e.target.files?.[0];
    e.target.value = '';
    if (!arquivo) return;
    aoErro(''); aoMensagem('');
    try {
      const foto = await prepararFoto(arquivo);
      const d = await api(`/users/${user.id}/foto`, { method: 'PUT', body: { foto } });
      aoMudarFoto?.(d.user);
      aoMensagem('Sua foto foi atualizada.');
    } catch (err) { aoErro(err.message); }
  };
  const remover = async () => {
    aoErro(''); aoMensagem('');
    try {
      const d = await api(`/users/${user.id}/foto`, { method: 'DELETE' });
      aoMudarFoto?.(d.user);
      aoMensagem('Sua foto foi removida.');
    } catch (err) { aoErro(err.message); }
  };
  return (
    <section className="cartao-secao">
      <h2>Minha conta</h2>
      <div className="minha-conta">
        <FotoUsuario usuario={user} tamanho={56} titulo="" />
        <div className="minha-conta-nome">{user.name}<small>{user.email}</small></div>
        <div className="acoes-linha">
          <button className="btn btn-pequeno" onClick={() => entrada.current?.click()}><Camera size={14} /> {user.foto ? 'Trocar minha foto' : 'Adicionar minha foto'}</button>
          {user.foto && <button className="btn btn-pequeno" onClick={remover}><Trash2 size={14} /> Remover minha foto</button>}
          <button className="btn btn-pequeno" onClick={() => setTrocandoSenha(true)}><KeyRound size={14} /> Trocar minha senha</button>
          <button className="btn btn-pequeno" onClick={() => setVendo2fa(true)}>
            <ShieldCheck size={14} /> {t('doisFatores.titulo')}{tem2fa !== null && `: ${t(tem2fa ? 'doisFatores.ligado' : 'doisFatores.desligado')}`}
          </button>
        </div>
      </div>
      <input ref={entrada} type="file" accept="image/jpeg,image/png,image/webp" hidden onChange={escolher} />
      {trocandoSenha && <TrocarSenha onFechar={() => setTrocandoSenha(false)} />}
      {vendo2fa && <DoisFatores onFechar={() => setVendo2fa(false)} aoMudar={(d) => setTem2fa(d.ativo)} />}
    </section>
  );
}

// Aba pedida por outra tela (menu da conta → Notificações do app / Logs) ou pelo endereço #equipe/notificacoes, #equipe/logs
function abaInicial() {
  const pedida = window.__crmEquipeAba;
  window.__crmEquipeAba = undefined;
  if (pedida) return pedida;
  const [, sub] = window.location.hash.replace('#', '').split('/');
  return sub === 'notificacoes' || sub === 'logs' || sub === 'admin' ? sub : 'geral';
}

// Bolinha na aba Logs: erros e quedas que chegaram depois da última vez que a pessoa abriu os logs
function useLogsNovos(ligado) {
  const [novos, setNovos] = useState(0);
  const conferir = useCallback(() => {
    if (!ligado) return;
    const desde = ultimoVisto();
    if (!desde) return;
    api(`/logs/novos?desde=${desde}`).then((d) => setNovos(d.novos || 0)).catch(() => {});
  }, [ligado]);
  useEffect(() => { conferir(); }, [conferir]);
  useEffect(() => {
    const zerar = () => setNovos(0);
    window.addEventListener('crm-logs-visto', zerar);
    return () => window.removeEventListener('crm-logs-visto', zerar);
  }, []);
  useEvento('logs', () => conferir());
  return novos;
}

export default function Equipe(props) {
  const t = useT();
  const veLogs = pode(props.user, 'logs');
  // Administração: ADM (tudo) e gerente (equipe de funcionários e acessos)
  const gestor = props.user?.role === 'admin' || props.user?.cargo === 'gerente';
  const permitida = (a) => (a === 'logs' && !veLogs) || (a === 'admin' && !gestor) ? 'geral' : a;
  const [aba, setAbaEstado] = useState(() => permitida(abaInicial()));
  const setAba = (a) => setAbaEstado(permitida(a));
  const logsNovos = useLogsNovos(veLogs && aba !== 'logs');
  useEffect(() => {
    const ouvir = (e) => { window.__crmEquipeAba = undefined; setAba(e.detail || 'geral'); };
    window.addEventListener('crm-equipe-aba', ouvir);
    return () => window.removeEventListener('crm-equipe-aba', ouvir);
  }, []);
  return (
    <>
      <div className="cabecalho-pagina cabecalho-equipe">
      <h1>{t('topo.configuracoes')}</h1>
      <div className="abas-pagina" role="tablist">
        <button type="button" role="tab" aria-selected={aba === 'geral'} className={aba === 'geral' ? 'ativa' : ''} onClick={() => setAba('geral')}>
          <Settings size={15} /> <span className="aba-pag-longo">{t('ambientes.aba.meu')}</span><span className="aba-pag-curto">{t('ambientes.aba.meuCurto')}</span>
        </button>
        {gestor && (
          <button type="button" role="tab" aria-selected={aba === 'admin'} className={aba === 'admin' ? 'ativa' : ''} onClick={() => setAba('admin')}>
            <Building2 size={15} /> <span className="aba-pag-longo">{t('ambientes.admin.titulo')}</span><span className="aba-pag-curto">{t('ambientes.aba.adminCurto')}</span>
          </button>
        )}
        <button type="button" role="tab" aria-selected={aba === 'notificacoes'} className={aba === 'notificacoes' ? 'ativa' : ''} onClick={() => setAba('notificacoes')}>
          <BellRing size={15} /> <span className="aba-pag-longo">{t('notif.aba.notificacoes')}</span><span className="aba-pag-curto">{t('notif.aba.notificacoesCurto')}</span>
        </button>
        {veLogs && (
          <button type="button" role="tab" aria-selected={aba === 'logs'} className={aba === 'logs' ? 'ativa' : ''} onClick={() => setAba('logs')}>
            <ScrollText size={15} /> {t('notif.aba.logs')}
            {logsNovos > 0 && aba !== 'logs' && <span className="lg-novos" title={t('notif.aba.logsNovos', { n: logsNovos })}>{logsNovos > 99 ? '99+' : logsNovos}</span>}
          </button>
        )}
      </div>
      </div>
      {aba === 'notificacoes' ? <div className="pagina"><NotificacoesApp user={props.user} ambiente={props.ambiente} /></div>
        : aba === 'logs' ? <div className="pagina"><LogsSistema user={props.user} /></div>
          : aba === 'admin' ? <EquipeGeral key="admin" {...props} parte="admin" />
            : <EquipeGeral key="meu" {...props} parte="meu" />}
    </>
  );
}

// parte "meu": minha conta e a configuração do ambiente aberto (números, Calendly, base do ambiente)
// parte "admin": Administração (atualização, equipe e cargos, ambientes e acessos, Instagram, Yay! Forms)
function EquipeGeral({ user, ambiente, aoMudarUsuarios, aoMudarMinhaFoto, parte = 'meu' }) {
  const adm = user?.role === 'admin';
  const gestor = adm || user?.cargo === 'gerente';
  const admin = parte === 'admin' ? gestor : false;
  const podeConfigurar = adm || pode(user, 'configurar');
  const t = useT();
  const [desativar, setDesativar] = useState(null); // { usuario, leads, ambientes }
  const [users, setUsers] = useState([]);
  const [permissoesDe, setPermissoesDe] = useState(null);
  const [acessoDe, setAcessoDe] = useState(null);
  const [novo, setNovo] = useState(NOVO_VAZIO);
  const [erro, setErro] = useState('');
  const [msg, setMsg] = useState('');
  const [yay, setYay] = useState(null);
  const [eventos, setEventos] = useState([]);

  const carregar = useCallback(async () => {
    if (!admin) return; // "Meu ambiente" não carrega a equipe
    try {
      const u = await api('/users');
      setUsers(adm ? u.users : u.users.filter((x) => x.cargo === 'funcionario'));
      aoMudarUsuarios?.(u.users);
      if (adm) {
        const [c, ev] = await Promise.all([api('/yayforms/config'), api('/yayforms/eventos')]);
        setYay(c);
        setEventos(ev.eventos);
      }
    } catch (e) { setErro(e.message); }
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Desativar alguém: se a pessoa tem leads em aberto, pergunta para qual ambiente eles vão
  const pedirDesativar = async (u) => {
    setErro(''); setMsg('');
    try {
      const { leads } = await api(`/users/${u.id}/leads-abertos`);
      const { ambientes } = await api('/ambientes/destinos');
      setDesativar({ usuario: u, leads, ambientes: ambientes.filter((a) => a.id !== u.ambiente_id), destino: '' });
    } catch (e) { setErro(e.message); }
  };

  useEffect(() => { carregar(); }, [carregar]);

  const executar = async (fn, sucesso) => {
    setErro(''); setMsg('');
    try { await fn(); setMsg(sucesso); await carregar(); } catch (e) { setErro(e.message); }
  };

  const criar = (e) => {
    e.preventDefault();
    executar(async () => {
      await api('/users', { method: 'POST', body: { ...novo, foto: novo.foto || undefined } });
      setNovo(NOVO_VAZIO);
    }, 'Usuário criado.');
  };

  const urlWebhook = yay ? yay.url || `${window.location.origin}${yay.caminho}` : '';

  return (
    <>
      <div className="pagina">
        {erro && <div className="erro">{erro}</div>}
        {msg && <div className="sucesso">{msg}</div>}

        {parte === 'meu' && <>
          <MinhaConta user={user} aoMudarFoto={(u) => { aoMudarMinhaFoto?.(u); carregar(); }} aoMensagem={setMsg} aoErro={setErro} />
          <ConfigModoLive />
          <ConfigAparencia />
          {podeConfigurar && <>
            {ambiente?.ativo && <p className="suave pequeno">{t('ambientes.meu.explica', { nome: ambiente.ativo.nome })}</p>}
            <WhatsAppNumeros aoMensagem={setMsg} aoErro={setErro} />
            <CalendlyStatus aoMensagem={setMsg} aoErro={setErro} />
            <BaseDoAmbiente ambiente={ambiente} aoMensagem={setMsg} aoErro={setErro} />
          </>}
        </>}

        {admin && <>
        {adm && <Atualizacao />}

        <section className="cartao-secao">
          <h2>{t('ambientes.equipe.titulo')}</h2>
          {!adm && <p className="suave pequeno">{t('ambientes.equipe.gerenteExplica')}</p>}
          <table className="tabela">
            <thead><tr><th>Foto</th><th>Nome</th><th>E-mail</th><th>{t('ambientes.equipe.cargo')}</th><th>Último acesso</th><th>Status</th><th /></tr></thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className={u.active ? '' : 'inativo'}>
                  <td><FotoDaLinha u={u} executar={executar} aoErro={setErro} /></td>
                  <td>{u.name}</td>
                  <td>{u.email}</td>
                  <td>
                    <select value={u.cargo} disabled={u.id === user.id || !adm}
                      onChange={(e) => executar(() => api(`/users/${u.id}`, { method: 'PATCH', body: { cargo: e.target.value } }), t('ambientes.equipe.cargoSalvo', { nome: u.name }))}>
                      {['adm', 'gerente', 'funcionario'].map((c) => <option key={c} value={c}>{t(`ambientes.cargo.${c}`)}</option>)}
                    </select>
                  </td>
                  <td>{u.last_login_at ? tempoDesde(u.last_login_at) : 'nunca'}</td>
                  <td>{u.active ? 'Ativo' : 'Desativado'}{u.dois_fatores && <span className="tag tag-2fa" title={t('acesso.tem2fa')}>2FA</span>}</td>
                  <td>
                    <div className="acoes-linha">
                      <button className="btn btn-pequeno" onClick={() => setPermissoesDe(u)} title={u.role === 'admin' ? t('equipe.permissoes.adminCurto') : t('equipe.permissoes.botaoDica')}>
                        <ShieldCheck size={13} /> {t('equipe.permissoes.botao')}
                      </button>
                      <button className="btn btn-pequeno" onClick={() => setAcessoDe(u)} title={t('acesso.botaoDica')}><KeyRound size={13} /> {t('acesso.botao')}</button>
                      {u.id !== user.id && (
                        <button className="btn btn-pequeno"
                          onClick={() => (u.active ? pedirDesativar(u) : executar(() => api(`/users/${u.id}`, { method: 'PATCH', body: { active: true } }), 'Usuário reativado.'))}>
                          {u.active ? 'Desativar' : 'Reativar'}
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          <h3>Adicionar pessoa</h3>
          <form className="form-linha form-com-foto" onSubmit={criar}>
            <CampoFoto valor={novo.foto} aoMudar={(foto) => setNovo({ ...novo, foto })} aoErro={setErro} nome={novo.name} rotulo="Foto (aparece nos cartões)" />
            <input placeholder="Nome" value={novo.name} onChange={(e) => setNovo({ ...novo, name: e.target.value })} required />
            <input type="email" placeholder="E-mail" value={novo.email} onChange={(e) => setNovo({ ...novo, email: e.target.value })} required />
            <CampoSenha autoComplete="new-password" placeholder="Senha inicial (mín. 8)" value={novo.senha} onChange={(e) => setNovo({ ...novo, senha: e.target.value })} minLength={8} maxLength={200} required />
            <select value={novo.cargo} onChange={(e) => setNovo({ ...novo, cargo: e.target.value })} disabled={!adm}>
              {(adm ? ['funcionario', 'gerente', 'adm'] : ['funcionario']).map((c) => <option key={c} value={c}>{t(`ambientes.cargo.${c}`)}</option>)}
            </select>
            <button className="btn btn-ouro">Adicionar</button>
          </form>
          <p className="suave pequeno">{t('ambientes.equipe.novoExplica')}</p>
        </section>

        {adm && <EmailCrm aoMensagem={setMsg} aoErro={setErro} />}

        <Administracao user={user} aoMensagem={setMsg} aoErro={setErro} />

        {adm && <InstagramConexao aoMensagem={setMsg} aoErro={setErro} />}

        {adm && <section className="cartao-secao">
          <h2>Yay! Forms</h2>
          <p className="suave">Cole esta URL em <b>Integrar → Webhooks → Add webhook</b> no formulário e escolha o formato <b>V2</b>.</p>
          <div className="copiar">
            <TextoSecreto valor={urlWebhook} codigo className="segredo-largo" />
            <button className="btn btn-pequeno" onClick={() => navigator.clipboard?.writeText(urlWebhook).then(() => setMsg('URL copiada.'))}>Copiar</button>
          </div>
          {!yay?.url && (
            <p className="suave pequeno">
              Enquanto o CRM roda no Mac, o endereço acima só funciona nesta máquina. Para o Yay! Forms alcançar o CRM,
              use o endereço público do Tailscale Funnel e preencha PUBLIC_URL no .env.
            </p>
          )}
          <p className="suave pequeno">Assinatura: {yay?.assinatura_ativa ? 'conferida (só entram webhooks com um dos segredos abaixo)' : 'não conferida (nenhum segredo cadastrado)'}</p>

          <SegredosYay aoMensagem={setMsg} aoErro={setErro} aoMudar={carregar} />

          <FormulariosYay aoMensagem={setMsg} aoErro={setErro} />

          <h3>Últimos recebidos</h3>
          {eventos.length === 0 ? <p className="suave">Nenhum webhook recebido ainda.</p> : (
            <table className="tabela">
              <thead><tr><th>Quando</th><th>Resposta</th><th>Status</th><th>Lead</th><th /></tr></thead>
              <tbody>
                {eventos.map((ev) => (
                  <tr key={ev.id}>
                    <td>{dataHora(ev.received_at)}</td>
                    <td title={ev.sinal_parcial ? `Campo usado: ${ev.sinal_parcial}` : 'O webhook não indicou; contada como completa'}>{ev.parcial ? 'Parcial' : 'Completa'}</td>
                    <td className={ev.status === 'error' || ev.status === 'assinatura_invalida' ? 'alerta' : ''}>{{ processed: 'Processado', duplicado: 'Repetido (nada novo)', error: `Erro: ${ev.error}`, assinatura_invalida: 'Recusado: segredo não cadastrado' }[ev.status] || 'Recebido'}</td>
                    <td>{ev.lead_id ? `#${ev.lead_id}` : '—'}</td>
                    <td>
                      {(ev.status === 'error' || ev.status === 'received' || ev.status === 'assinatura_invalida') && (
                        <button className="btn btn-pequeno" onClick={() => executar(() => api(`/yayforms/eventos/${ev.id}/reprocessar`, { method: 'POST' }), 'Reprocessado.')}>Reprocessar</button>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>}
        </>}
      </div>
      {desativar && (
        <Modal titulo={t('ambientes.equipe.desativarTitulo', { nome: desativar.usuario.name })} onFechar={() => setDesativar(null)}>
          <div className="perm-corpo">
            <p>{t('ambientes.equipe.desativarExplica')}</p>
            {desativar.leads > 0 && (
              <label>{t('ambientes.admin.transferirLeads', { n: desativar.leads })}
                <select value={desativar.destino} onChange={(e) => setDesativar({ ...desativar, destino: e.target.value })}>
                  <option value="">{t('ambientes.admin.naoTransferir')}</option>
                  {desativar.ambientes.map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
                </select>
              </label>
            )}
            <div className="acoes-linha">
              <button type="button" className="btn" onClick={() => setDesativar(null)}>{t('ambientes.cancelar')}</button>
              <button type="button" className="btn btn-ouro" onClick={() => {
                const { usuario, destino } = desativar;
                setDesativar(null);
                executar(() => api(`/users/${usuario.id}`, { method: 'PATCH', body: { active: false, transferir_leads_para: Number(destino) || null } }), 'Usuário desativado.');
              }}>{t('ambientes.equipe.desativar')}</button>
            </div>
          </div>
        </Modal>
      )}
      {acessoDe && (
        <AcessoPessoa usuario={acessoDe} proprio={acessoDe.id === user.id} onFechar={() => setAcessoDe(null)}
          onSalvo={(m) => { setErro(''); setMsg(m); carregar(); }} />
      )}
      {permissoesDe && (
        <Permissoes usuario={permissoesDe} onFechar={() => setPermissoesDe(null)}
          onSalvo={(u) => { setMsg(t('equipe.permissoes.salvo', { nome: u.name })); carregar(); }} />
      )}
    </>
  );
}
