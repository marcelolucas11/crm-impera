// Administração dos ambientes (Equipe e integrações → Administração). ADM vê e muda tudo; gerente vê os ambientes dos
// funcionários que ele pode abrir e libera acessos (no máximo o que ele tem).
//  - Ambientes: de quem é cada um, leads, números, onde a Alice atende; abrir, arquivar, reativar.
//  - Acessos: quem mais pode abrir cada ambiente e com quais permissões.
//  - Números de WhatsApp: dono (uma IA por número), "Alice atende", rodízio e com quem é compartilhado.
//  - Perfis do Instagram: dono e com quem é compartilhado.
//  - Distribuição dos leads do Yay! Forms, modelo base, auditoria e o relatório da separação.
import { useCallback, useEffect, useState } from 'react';
import { Building2, KeyRound, Smartphone, Camera, Shuffle, LayoutTemplate, History, FileText, ExternalLink, Archive, ArchiveRestore, Plus, Trash2 } from 'lucide-react';
import { api } from '../../api.js';
import { useT } from '../../i18n/index.jsx';
import { useEvento } from '../../tempoReal.js';
import { trocarAmbiente } from '../../base.js';
import { dataHora } from '../../utils.js';
import Modal from '../Modal.jsx';
import './ambientes.css';

const MODOS = ['fixo', 'rodizio', 'onde_chamou'];

export default function Administracao({ user, aoMensagem, aoErro }) {
  const t = useT();
  const [dados, setDados] = useState(null);
  const [acessoDe, setAcessoDe] = useState(null); // { ambiente, pessoa?, permissoes }
  const [arquivar, setArquivar] = useState(null); // ambiente
  const tudo = user?.role === 'admin';

  const carregar = useCallback(() => api('/ambientes/admin').then(setDados).catch((e) => aoErro?.(e.message)), [aoErro]);
  useEffect(() => { carregar(); }, [carregar]);
  useEvento('ambientes', () => carregar());

  const executar = async (fn, sucesso) => {
    aoErro?.(''); aoMensagem?.('');
    try { await fn(); if (sucesso) aoMensagem?.(sucesso); await carregar(); } catch (e) { aoErro?.(e.message); }
  };

  if (!dados) return <section className="cartao-secao"><div className="carregando" /></section>;
  const nomeAmb = (id) => dados.ambientes.find((a) => a.id === id)?.nome || `#${id}`;
  const pessoa = (id) => dados.pessoas.find((p) => p.id === id);
  const ativos = dados.ambientes.filter((a) => !a.arquivado);

  return (
    <>
      <section className="cartao-secao">
        <h2><Building2 size={16} /> {t('ambientes.admin.ambientes')}</h2>
        <p className="suave pequeno">{t('ambientes.admin.ambientesExplica')}</p>
        <div className="amb-grade">
          {dados.ambientes.map((a) => (
            <div key={a.id} className={`amb-cartao ${a.arquivado ? 'arquivado' : ''}`}>
              <h3>{a.nome}
                {a.principal && <span className="amb-selo ouro">{t('ambientes.principal')}</span>}
                {a.arquivado && <span className="amb-selo">{t('ambientes.arquivado')}</span>}
              </h3>
              <span className="suave pequeno">{t(`ambientes.cargo.${a.dono_cargo || 'funcionario'}`)} · {t('ambientes.admin.leads', { n: a.leads })} · {t('ambientes.admin.numeros', { n: a.numeros })}</span>
              <span className="pequeno">{a.alice_em.length ? t('ambientes.admin.aliceEm', { numeros: a.alice_em.join(', ') }) : t('ambientes.admin.aliceNenhum')}</span>
              <div className="amb-linha">
                <button type="button" className="btn btn-pequeno" onClick={() => trocarAmbiente(a.id)}><ExternalLink size={13} /> {t('ambientes.admin.abrir')}</button>
                {tudo && !a.principal && !a.arquivado && (
                  <button type="button" className="btn btn-pequeno" onClick={() => setArquivar(a)}><Archive size={13} /> {t('ambientes.admin.arquivar')}</button>
                )}
                {tudo && a.arquivado && (
                  <button type="button" className="btn btn-pequeno" onClick={() => executar(() => api(`/ambientes/${a.id}/reativar`, { method: 'POST' }), t('ambientes.admin.reativado', { nome: a.nome }))}>
                    <ArchiveRestore size={13} /> {t('ambientes.admin.reativar')}
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      </section>

      <section className="cartao-secao">
        <h2><KeyRound size={16} /> {t('ambientes.admin.acessos')}</h2>
        <p className="suave pequeno">{t('ambientes.admin.acessosExplica')}</p>
        <table className="tabela amb-tabela">
          <thead><tr><th>{t('ambientes.admin.ambiente')}</th><th>{t('ambientes.admin.quemAcessa')}</th><th /></tr></thead>
          <tbody>
            {ativos.map((a) => {
              const lista = dados.acessos.filter((x) => x.ambiente_id === a.id);
              return (
                <tr key={a.id}>
                  <td>{a.nome}</td>
                  <td>
                    <div className="amb-outros">
                      <span className="amb-selo ouro">{t('ambientes.admin.adms')}</span>
                      {lista.map((x) => (
                        <button key={x.user_id} type="button" className="amb-selo azul" title={t('ambientes.admin.editarAcesso')}
                          onClick={() => setAcessoDe({ ambiente: a, pessoaId: x.user_id, permissoes: x.permissoes })}>
                          {pessoa(x.user_id)?.name || `#${x.user_id}`}
                        </button>
                      ))}
                    </div>
                  </td>
                  <td>
                    <button type="button" className="btn btn-pequeno" onClick={() => setAcessoDe({ ambiente: a, pessoaId: null, permissoes: {} })}>
                      <Plus size={13} /> {t('ambientes.admin.liberar')}
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {tudo && <Numeros dados={dados} nomeAmb={nomeAmb} ativos={ativos} executar={executar} />}
      {tudo && dados.perfis.length > 0 && <PerfisInstagram dados={dados} ativos={ativos} executar={executar} />}
      {tudo && <Distribuicao dados={dados} executar={executar} />}
      {tudo && <ModeloBase user={user} executar={executar} />}
      {tudo && <Auditoria />}
      {tudo && <RelatorioSeparacao />}

      {acessoDe && (
        <ModalAcesso dados={dados} acesso={acessoDe} onFechar={() => setAcessoDe(null)}
          executar={(fn, msg) => executar(fn, msg).then(() => setAcessoDe(null))} />
      )}
      {arquivar && (
        <ModalArquivar ambiente={arquivar} ativos={ativos} onFechar={() => setArquivar(null)}
          executar={(fn, msg) => executar(fn, msg).then(() => setArquivar(null))} />
      )}
    </>
  );
}

function ModalAcesso({ dados, acesso, onFechar, executar }) {
  const t = useT();
  const [pessoaId, setPessoaId] = useState(acesso.pessoaId || '');
  const [marcadas, setMarcadas] = useState(() => ({ ...(acesso.permissoes || {}) }));
  const candidatos = dados.pessoas.filter((p) => p.active && p.role !== 'admin' && p.ambiente_id !== acesso.ambiente.id);
  const salvar = () => executar(
    () => api(`/ambientes/${acesso.ambiente.id}/acessos/${pessoaId}`, { method: 'PUT', body: { permissoes: marcadas } }),
    t('ambientes.admin.acessoSalvo'),
  );
  const remover = () => executar(
    () => api(`/ambientes/${acesso.ambiente.id}/acessos/${pessoaId}`, { method: 'DELETE' }),
    t('ambientes.admin.acessoRemovido'),
  );
  return (
    <Modal titulo={t('ambientes.admin.acessoTitulo', { nome: acesso.ambiente.nome })} onFechar={onFechar} largo>
      <div className="perm-corpo">
        <label>{t('ambientes.admin.pessoa')}
          <select value={pessoaId} disabled={Boolean(acesso.pessoaId)} onChange={(e) => setPessoaId(Number(e.target.value) || '')}>
            <option value="">{t('ambientes.admin.escolhaPessoa')}</option>
            {candidatos.map((p) => <option key={p.id} value={p.id}>{p.name} · {t(`ambientes.cargo.${p.cargo}`)}</option>)}
          </select>
        </label>
        <p className="suave pequeno">{t('ambientes.admin.acessoExplica')}</p>
        <div className="amb-perm-grade">
          {dados.permissoes.map((p) => (
            <label key={p.chave}>
              <input type="checkbox" checked={Boolean(marcadas[p.chave])} onChange={() => setMarcadas((m) => ({ ...m, [p.chave]: !m[p.chave] }))} />
              <span>{t(`equipe.permissoes.${p.chave}`)}</span>
            </label>
          ))}
        </div>
        <div className="acoes-linha">
          {acesso.pessoaId && <button type="button" className="btn btn-perigo-leve" onClick={remover}><Trash2 size={13} /> {t('ambientes.admin.tirarAcesso')}</button>}
          <button type="button" className="btn btn-ouro" disabled={!pessoaId} onClick={salvar}>{t('ambientes.admin.salvarAcesso')}</button>
        </div>
      </div>
    </Modal>
  );
}

function ModalArquivar({ ambiente, ativos, onFechar, executar }) {
  const t = useT();
  const [destino, setDestino] = useState('');
  return (
    <Modal titulo={t('ambientes.admin.arquivarTitulo', { nome: ambiente.nome })} onFechar={onFechar}>
      <div className="perm-corpo">
        <p>{t('ambientes.admin.arquivarExplica')}</p>
        <label>{t('ambientes.admin.transferirLeads', { n: ambiente.leads })}
          <select value={destino} onChange={(e) => setDestino(e.target.value)}>
            <option value="">{t('ambientes.admin.naoTransferir')}</option>
            {ativos.filter((a) => a.id !== ambiente.id).map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
          </select>
        </label>
        <div className="acoes-linha">
          <button type="button" className="btn" onClick={onFechar}>{t('ambientes.cancelar')}</button>
          <button type="button" className="btn btn-ouro" onClick={() => executar(
            () => api(`/ambientes/${ambiente.id}/arquivar`, { method: 'POST', body: { transferir_leads_para: Number(destino) || null } }),
            t('ambientes.admin.arquivado', { nome: ambiente.nome }),
          )}>{t('ambientes.admin.arquivar')}</button>
        </div>
      </div>
    </Modal>
  );
}

// Uma IA por número: o dono é quem tem a Alice; os outros ambientes marcados só atendem à mão
function Numeros({ dados, ativos, executar }) {
  const t = useT();
  const mudar = (n, corpo) => executar(() => api(`/ambientes/numeros/${n.id}`, { method: 'PATCH', body: corpo }), t('ambientes.admin.numeroSalvo', { nome: n.name }));
  const compartilhar = (n, ambId, marcado) => {
    const lista = marcado ? [...n.acessos, ambId] : n.acessos.filter((x) => x !== ambId);
    executar(() => api(`/ambientes/numeros/${n.id}/acessos`, { method: 'PUT', body: { ambientes: lista } }), t('ambientes.admin.numeroSalvo', { nome: n.name }));
  };
  return (
    <section className="cartao-secao">
      <h2><Smartphone size={16} /> {t('ambientes.admin.numerosTitulo')}</h2>
      <p className="suave pequeno">{t('ambientes.admin.numerosExplica')}</p>
      {!dados.numeros.length ? <p className="suave">{t('ambientes.admin.semNumeros')}</p> : (
        <table className="tabela amb-tabela">
          <thead><tr><th>{t('ambientes.admin.numero')}</th><th>{t('ambientes.admin.dono')}</th><th>{t('ambientes.admin.aliceAtende')}</th><th>{t('ambientes.admin.rodizio')}</th><th>{t('ambientes.admin.compartilhado')}</th></tr></thead>
          <tbody>
            {dados.numeros.map((n) => (
              <tr key={n.id}>
                <td>{n.name}{n.phone ? <small className="suave"> · +{n.phone}</small> : null}</td>
                <td>
                  <select value={n.ambiente_id} onChange={(e) => {
                    if (window.confirm(t('ambientes.admin.confirmarDono', { numero: n.name, nome: ativos.find((a) => a.id === Number(e.target.value))?.nome || '' }))) mudar(n, { ambiente_id: Number(e.target.value) });
                  }}>
                    {ativos.map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
                  </select>
                </td>
                <td><input type="checkbox" checked={n.ia_atende} onChange={(e) => mudar(n, { ia_atende: e.target.checked })} aria-label={t('ambientes.admin.aliceAtende')} /></td>
                <td><input type="checkbox" checked={n.rodizio} onChange={(e) => mudar(n, { rodizio: e.target.checked })} aria-label={t('ambientes.admin.rodizio')} /></td>
                <td>
                  <div className="amb-checks">
                    {ativos.filter((a) => a.id !== n.ambiente_id).map((a) => (
                      <label key={a.id}><input type="checkbox" checked={n.acessos.includes(a.id)} onChange={(e) => compartilhar(n, a.id, e.target.checked)} /> {a.nome}</label>
                    ))}
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}

function PerfisInstagram({ dados, ativos, executar }) {
  const t = useT();
  const compartilhar = (p, ambId, marcado) => {
    const lista = marcado ? [...p.acessos, ambId] : p.acessos.filter((x) => x !== ambId);
    executar(() => api(`/ambientes/ig-perfis/${p.id}/acessos`, { method: 'PUT', body: { ambientes: lista } }), t('ambientes.admin.perfilSalvo', { nome: p.username }));
  };
  return (
    <section className="cartao-secao">
      <h2><Camera size={16} /> {t('ambientes.admin.perfisTitulo')}</h2>
      <p className="suave pequeno">{t('ambientes.admin.perfisExplica')}</p>
      <table className="tabela amb-tabela">
        <thead><tr><th>{t('ambientes.admin.perfil')}</th><th>{t('ambientes.admin.dono')}</th><th>{t('ambientes.admin.compartilhado')}</th></tr></thead>
        <tbody>
          {dados.perfis.map((p) => (
            <tr key={p.id} className={p.ativo ? '' : 'inativo'}>
              <td>@{p.username}</td>
              <td>
                <select value={p.ambiente_id} onChange={(e) => executar(() => api(`/ambientes/ig-perfis/${p.id}`, { method: 'PATCH', body: { ambiente_id: Number(e.target.value) } }), t('ambientes.admin.perfilSalvo', { nome: p.username }))}>
                  {ativos.map((a) => <option key={a.id} value={a.id}>{a.nome}</option>)}
                </select>
              </td>
              <td>
                <div className="amb-checks">
                  {ativos.filter((a) => a.id !== p.ambiente_id).map((a) => (
                    <label key={a.id}><input type="checkbox" checked={p.acessos.includes(a.id)} onChange={(e) => compartilhar(p, a.id, e.target.checked)} /> {a.nome}</label>
                  ))}
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

function Distribuicao({ executar }) {
  const t = useT();
  const [d, setD] = useState(null);
  const [numeros, setNumeros] = useState([]);
  const carregar = useCallback(() => api('/ambientes/distribuicao').then((x) => { setD(x.distribuicao); setNumeros(x.numeros); }).catch(() => {}), []);
  useEffect(() => { carregar(); }, [carregar]);
  if (!d) return null;
  const mudar = (p) => setD((x) => ({ ...x, ...p }));
  const salvar = () => executar(() => api('/ambientes/distribuicao', { method: 'PUT', body: d }).then(carregar), t('ambientes.dist.salvo'));
  const precisaFixo = d.modo === 'fixo' || (d.modo === 'onde_chamou' && d.reserva === 'fixo');
  const noRodizio = numeros.filter((n) => n.rodizio);
  return (
    <section className="cartao-secao">
      <h2><Shuffle size={16} /> {t('ambientes.dist.titulo')}</h2>
      <p className="suave pequeno">{t('ambientes.dist.explica')}</p>
      <div className="amb-checks" role="radiogroup">
        {MODOS.map((m) => (
          <label key={m}><input type="radio" name="dist-modo" checked={d.modo === m} onChange={() => mudar({ modo: m })} /> {t(`ambientes.dist.modo.${m}`)}</label>
        ))}
      </div>
      <p className="suave pequeno">{t(`ambientes.dist.modo.${d.modo}.dica`)}</p>
      {d.modo === 'onde_chamou' && (
        <div className="amb-linha">
          <label>{t('ambientes.dist.espera')}
            <input className="dp-inline-num" type="number" min={0} max={240} value={d.espera_min} onChange={(e) => mudar({ espera_min: Number(e.target.value) })} />
          </label>
          <label>{t('ambientes.dist.reserva')}
            <select value={d.reserva} onChange={(e) => mudar({ reserva: e.target.value })}>
              <option value="fixo">{t('ambientes.dist.modo.fixo')}</option>
              <option value="rodizio">{t('ambientes.dist.modo.rodizio')}</option>
            </select>
          </label>
        </div>
      )}
      {precisaFixo && (
        <label>{t('ambientes.dist.numero')}
          <select value={d.numero_id || ''} onChange={(e) => mudar({ numero_id: Number(e.target.value) || null })}>
            <option value="">{t('ambientes.dist.escolha')}</option>
            {numeros.map((n) => <option key={n.id} value={n.id}>{n.name} · {n.ambiente}</option>)}
          </select>
        </label>
      )}
      {(d.modo === 'rodizio' || (d.modo === 'onde_chamou' && d.reserva === 'rodizio')) && (
        <p className="pequeno">{noRodizio.length ? t('ambientes.dist.noRodizio', { numeros: noRodizio.map((n) => `${n.name} (${n.ambiente})`).join(', ') }) : t('ambientes.dist.rodizioVazio')}</p>
      )}
      <div className="acoes-linha"><button type="button" className="btn btn-ouro" onClick={salvar}>{t('ambientes.salvar')}</button></div>
    </section>
  );
}

function ModeloBase({ executar }) {
  const t = useT();
  const [m, setM] = useState(null);
  const carregar = useCallback(() => api('/ambientes/modelo').then((x) => setM(x.modelo)).catch(() => {}), []);
  useEffect(() => { carregar(); }, [carregar]);
  if (!m) return null;
  return (
    <section className="cartao-secao">
      <h2><LayoutTemplate size={16} /> {t('ambientes.modelo.titulo')}</h2>
      <p className="suave pequeno">{t('ambientes.modelo.explica')}</p>
      <p className="pequeno">{t('ambientes.modelo.colunas', { colunas: m.etapas.join(' → ') || '—' })}</p>
      <p className="pequeno">{t('ambientes.modelo.resumo', { nome: m.nome_atendente || '—', n: m.diretrizes })}{m.atualizado_em ? ` · ${t('ambientes.modelo.atualizado', { quando: dataHora(m.atualizado_em) })}` : ''}</p>
      <div className="acoes-linha">
        <button type="button" className="btn" onClick={() => {
          if (window.confirm(t('ambientes.modelo.confirmar'))) executar(() => api('/ambientes/modelo/salvar', { method: 'POST', body: {} }).then(carregar), t('ambientes.modelo.salvo'));
        }}>{t('ambientes.modelo.salvarDoAtual')}</button>
      </div>
    </section>
  );
}

function Auditoria() {
  const t = useT();
  const [lista, setLista] = useState(null);
  const carregar = () => api('/ambientes/auditoria?limite=200').then((d) => setLista(d.registros)).catch(() => setLista([]));
  return (
    <section className="cartao-secao">
      <h2><History size={16} /> {t('ambientes.auditoria.titulo')}</h2>
      <p className="suave pequeno">{t('ambientes.auditoria.explica')}</p>
      {lista === null ? <button type="button" className="btn btn-pequeno" onClick={carregar}>{t('ambientes.auditoria.ver')}</button> : (
        <div className="amb-auditoria">
          {!lista.length ? <p className="suave">{t('ambientes.auditoria.vazio')}</p> : (
            <table className="tabela">
              <thead><tr><th>{t('ambientes.auditoria.quando')}</th><th>{t('ambientes.auditoria.quem')}</th><th>{t('ambientes.admin.ambiente')}</th><th>{t('ambientes.auditoria.acao')}</th></tr></thead>
              <tbody>
                {lista.map((r) => (
                  <tr key={r.id}>
                    <td>{dataHora(r.criado_em)}</td>
                    <td>{r.usuario || '—'}</td>
                    <td>{r.ambiente || '—'}</td>
                    <td title={typeof r.detalhe === 'object' && r.detalhe ? JSON.stringify(r.detalhe) : r.detalhe || ''}>{t(`ambientes.acao.${r.acao}`) === `ambientes.acao.${r.acao}` ? r.acao : t(`ambientes.acao.${r.acao}`)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  );
}

function RelatorioSeparacao() {
  const t = useT();
  const [r, setR] = useState(undefined);
  useEffect(() => { api('/ambientes/relatorio').then((d) => setR(d.relatorio)).catch(() => setR(null)); }, []);
  if (!r) return null;
  return (
    <section className="cartao-secao">
      <h2><FileText size={16} /> {t('ambientes.relatorio.titulo')}</h2>
      <p className="pequeno">{t('ambientes.relatorio.principal', { nome: r.principal?.nome || '—' })}</p>
      <ul className="pequeno">
        {(r.numeros || []).map((n) => (
          <li key={n.numero}>{n.numero}{n.telefone ? ` (+${n.telefone})` : ''} → {n.ambiente || r.principal?.nome} · {n.alice_atende ? t('ambientes.relatorio.aliceSim') : t('ambientes.relatorio.aliceNao')}</li>
        ))}
      </ul>
      {r.pausadas && (
        <p className="suave pequeno">{t('ambientes.relatorio.pausadas', { conversas: r.pausadas.conversas_da_alice || 0, followups: r.pausadas.followups || 0, campanhas: r.pausadas.campanhas_de_disparo || 0 })}</p>
      )}
      {r.leads_so_com_conversa_em_numero_de_outro_ambiente?.length > 0 && (
        <p className="suave pequeno">{t('ambientes.relatorio.leadsOutro', { n: r.leads_so_com_conversa_em_numero_de_outro_ambiente.length })}</p>
      )}
    </section>
  );
}
