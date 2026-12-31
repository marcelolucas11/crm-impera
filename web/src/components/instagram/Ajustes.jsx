// Ajustes do Instagram (só administrador): Alice, Direct, comentários (desligados de fábrica), relatórios da IA e a coleta das
// métricas e dos anúncios. Valem para todos os perfis; com um perfil escolhido no topo, ele pode ter uma Alice só dele.
import { useCallback, useEffect, useState } from 'react';
import { Bot, MessageCircle, MessagesSquare, FileText, Database, Save, RotateCcw, Megaphone } from 'lucide-react';
import { api } from '../../api.js';
import { useT } from '../../i18n/index.jsx';
import { Interruptor, useAviso } from '../disparos/comum.jsx';
import { rotuloModelo } from '../ia/agente/comum.js';

const CAMPOS_ALICE = ['alice_quem', 'alice_modo', 'alice_apresentacao', 'prompt_sdr', 'alice_max_mensagens'];
const CAMPOS = [
  ...CAMPOS_ALICE,
  'direct_ativo', 'intervalo_direct_seg', 'historico_dias', 'comentarios_ativo', 'comentarios_intervalo_min', 'comentarios_dias',
  'alice_continuar_whatsapp', 'relatorio_semanal', 'relatorio_dia', 'relatorio_hora', 'relatorio_modelo',
  'prompt_analista', 'teto_relatorios_dia', 'coleta_hora', 'anuncios_ativo', 'anuncios_dias', 'posts_diario_dias',
];
const camposDe = (config) => Object.fromEntries(CAMPOS.map((k) => [k, config[k]]));
const DIAS_SEMANA = ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'];

function Bloco({ icone: Icone, titulo, texto, children }) {
  return (
    <section className="cartao-secao ig-ajuste">
      <h2><Icone size={16} /> {titulo}</h2>
      {texto && <p className="suave pequeno">{texto}</p>}
      {children}
    </section>
  );
}

function Numero({ rotulo, valor, onChange, min, max, passo = 1, sufixo, dica }) {
  return (
    <label className="ig-numero" title={dica || undefined}>
      <span>{rotulo}</span>
      <span className="ig-numero-campo">
        <input type="number" min={min} max={max} step={passo} value={valor ?? ''} onChange={(e) => onChange(e.target.value === '' ? '' : Number(e.target.value))} />
        {sufixo && <small className="suave">{sufixo}</small>}
      </span>
    </label>
  );
}

function BarraSalvar({ texto, mudou, salvando, aoSalvar, aoDescartar, t }) {
  return (
    <div className="ig-barra ig-barra-salvar">
      <p className="suave pequeno">{texto}</p>
      <span className="espaco" />
      {mudou && <button type="button" className="btn" onClick={aoDescartar} disabled={salvando}>{t('instagram.ajustes.descartar')}</button>}
      <button type="button" className="btn btn-ouro" onClick={aoSalvar} disabled={!mudou || salvando}><Save size={15} /> {salvando ? t('instagram.ajustes.salvando') : t('instagram.ajustes.salvar')}</button>
    </div>
  );
}

function CamposDaAlice({ form, campo, t }) {
  return (
    <>
      <div className="ig-linha-campos">
        <label className="ig-numero ig-numero-largo"><span>{t('instagram.ajustes.alice.quem')}</span>
          <select value={form.alice_quem} onChange={(e) => campo('alice_quem')(e.target.value)}>
            {['interessados', 'todos'].map((v) => <option key={v} value={v}>{t(`instagram.ajustes.alice.quem.${v}`)}</option>)}
          </select>
        </label>
        <label className="ig-numero ig-numero-largo"><span>{t('instagram.ajustes.alice.modo')}</span>
          <select value={form.alice_modo} onChange={(e) => campo('alice_modo')(e.target.value)}>
            {['igual', 'copiloto', 'automatico'].map((v) => <option key={v} value={v}>{t(`instagram.ajustes.alice.modo.${v}`)}</option>)}
          </select>
        </label>
      </div>
      <p className="suave pequeno">{t(`instagram.ajustes.alice.quemDica.${form.alice_quem}`)}</p>
      <label className="ig-texto-grande">
        <span>{t('instagram.ajustes.alice.apresentacao')}</span>
        <textarea rows={2} value={form.alice_apresentacao} onChange={(e) => campo('alice_apresentacao')(e.target.value)} maxLength={1000} placeholder={t('instagram.ajustes.alice.apresentacaoVazia')} />
      </label>
      <label className="ig-texto-grande">
        <span className="ig-campo-topo">
          <span>{t('instagram.ajustes.alice.entrevista')}</span>
          <button type="button" className="link-botao pequeno" onClick={() => campo('prompt_sdr')('')}><RotateCcw size={12} /> {t('instagram.ajustes.restaurar')}</button>
        </span>
        <textarea rows={9} value={form.prompt_sdr} onChange={(e) => campo('prompt_sdr')(e.target.value)} maxLength={6000} placeholder={t('instagram.ajustes.padraoSeVazio')} />
      </label>
      <div className="ig-linha-campos">
        <Numero rotulo={t('instagram.ajustes.alice.maxMensagens')} valor={form.alice_max_mensagens} min={2} max={40} onChange={campo('alice_max_mensagens')} dica={t('instagram.ajustes.alice.maxMensagensDica')} />
      </div>
    </>
  );
}

/** Um perfil escolhido no topo: a Alice dele, com os ajustes gerais ou só dele */
function AjustesDoPerfil({ perfil }) {
  const t = useT();
  const aviso = useAviso();
  const [salvo, setSalvo] = useState(null);
  const [form, setForm] = useState(null);
  const [salvando, setSalvando] = useState(false);
  const receber = ({ propria, alice }) => { setSalvo({ propria, ...alice }); setForm({ propria, ...alice }); };

  useEffect(() => { api(`/instagram/perfis/${perfil.id}/alice`).then(receber).catch((e) => aviso(e.message, 'erro')); }, [perfil.id, aviso]);

  if (!form) return <div className="pagina"><div className="dp-centro"><span className="girando" /></div></div>;
  const mudou = form.propria !== salvo.propria || (form.propria && CAMPOS_ALICE.some((k) => form[k] !== salvo[k]));
  const campo = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  const salvar = async () => {
    setSalvando(true);
    try {
      const alice = form.propria ? Object.fromEntries(CAMPOS_ALICE.map((k) => [k, form[k]])) : null;
      await api(`/instagram/perfis/${perfil.id}`, { method: 'PATCH', body: { alice } });
      receber(await api(`/instagram/perfis/${perfil.id}/alice`));
      aviso(t('instagram.ajustes.salvos'));
    } catch (e) { aviso(e.message, 'erro'); } finally { setSalvando(false); }
  };

  return (
    <div className="pagina ig-aba ig-ajustes">
      <BarraSalvar texto={t('instagram.ajustes.explicaPerfil', { perfil: perfil.username })} mudou={mudou} salvando={salvando} aoSalvar={salvar} aoDescartar={() => setForm(salvo)} t={t} />
      <Bloco icone={Bot} titulo={t('instagram.ajustes.alice.tituloPerfil', { perfil: perfil.username })} texto={t('instagram.ajustes.alice.texto')}>
        <p className="dp-dica-admin">{t('instagram.ajustes.alice.requisitos')}</p>
        <Interruptor ligado={form.propria} aoMudar={campo('propria')} rotulo={t('instagram.ajustes.alice.propria', { perfil: perfil.username })} />
        {form.propria ? <CamposDaAlice form={form} campo={campo} t={t} /> : <p className="suave pequeno">{t('instagram.ajustes.alice.usaGerais')}</p>}
      </Bloco>
    </div>
  );
}

export default function Ajustes({ perfil, ...resto }) {
  return perfil ? <AjustesDoPerfil perfil={perfil} /> : <AjustesGerais {...resto} />;
}

function AjustesGerais({ temPerfis, varios, aoMudar }) {
  const t = useT();
  const aviso = useAviso();
  const [cfg, setCfg] = useState(null);
  const [form, setForm] = useState(null);
  const [salvando, setSalvando] = useState(false);
  const [buscando, setBuscando] = useState(false);

  const carregar = useCallback(async () => {
    try {
      const { config } = await api('/instagram/config');
      setCfg(config);
      setForm(camposDe(config));
    } catch (e) { aviso(e.message, 'erro'); }
  }, [aviso]);
  useEffect(() => { carregar(); }, [carregar]);

  if (!form) return <div className="pagina"><div className="dp-centro"><span className="girando" /></div></div>;
  const mudou = CAMPOS.some((k) => form[k] !== cfg[k]);
  const campo = (k) => (v) => setForm((f) => ({ ...f, [k]: v }));

  const salvar = async () => {
    setSalvando(true);
    try {
      const r = await api('/instagram/ajustes', { method: 'PUT', body: form });
      setCfg(r.config);
      setForm(camposDe(r.config));
      aviso(t('instagram.ajustes.salvos'));
      aoMudar?.();
    } catch (e) { aviso(e.message, 'erro'); } finally { setSalvando(false); }
  };
  const buscarAnuncios = async () => {
    setBuscando(true);
    try { await api('/instagram/anuncios/sincronizar', { method: 'POST' }); aviso(t('instagram.ajustes.coleta.anunciosBuscando')); } catch (e) { aviso(e.message, 'erro'); } finally { setBuscando(false); }
  };

  return (
    <div className="pagina ig-aba ig-ajustes">
      <BarraSalvar texto={t(varios ? 'instagram.ajustes.explicaVarios' : 'instagram.ajustes.explica')} mudou={mudou} salvando={salvando} aoSalvar={salvar} aoDescartar={() => setForm(camposDe(cfg))} t={t} />

      <Bloco icone={Bot} titulo={t('instagram.ajustes.alice.titulo')} texto={t('instagram.ajustes.alice.texto')}>
        <p className="dp-dica-admin">{t('instagram.ajustes.alice.requisitos')}</p>
        <CamposDaAlice form={form} campo={campo} t={t} />
        <Interruptor ligado={Boolean(form.alice_continuar_whatsapp)} aoMudar={campo('alice_continuar_whatsapp')} rotulo={t('instagram.ajustes.alice.continuarWhatsapp')} />
        <p className="suave pequeno">{t('instagram.ajustes.alice.continuarWhatsappDica')}</p>
      </Bloco>

      <Bloco icone={MessageCircle} titulo={t('instagram.ajustes.direct.titulo')} texto={t('instagram.ajustes.direct.texto')}>
        <Interruptor ligado={Boolean(form.direct_ativo)} aoMudar={campo('direct_ativo')} rotulo={t('instagram.ajustes.direct.ativo')} />
        <div className="ig-linha-campos">
          <Numero rotulo={t('instagram.ajustes.direct.intervalo')} valor={form.intervalo_direct_seg} min={20} max={600} sufixo={t('instagram.ajustes.segundos')} onChange={campo('intervalo_direct_seg')} dica={t('instagram.ajustes.direct.intervaloDica')} />
          <Numero rotulo={t('instagram.ajustes.direct.historico')} valor={form.historico_dias} min={7} max={365} sufixo={t('instagram.ajustes.dias')} onChange={campo('historico_dias')} dica={t('instagram.ajustes.direct.historicoDica')} />
        </div>
      </Bloco>

      <Bloco icone={MessagesSquare} titulo={t('instagram.ajustes.comentarios.titulo')} texto={t('instagram.ajustes.comentarios.texto')}>
        <Interruptor grande ligado={Boolean(form.comentarios_ativo)} aoMudar={campo('comentarios_ativo')} rotulo={form.comentarios_ativo ? t('instagram.ajustes.ligado') : t('instagram.ajustes.desligado')} />
        <div className="ig-linha-campos">
          <Numero rotulo={t('instagram.ajustes.comentarios.intervalo')} valor={form.comentarios_intervalo_min} min={5} max={240} sufixo={t('instagram.ajustes.minutos')} onChange={campo('comentarios_intervalo_min')} />
          <Numero rotulo={t('instagram.ajustes.comentarios.dias')} valor={form.comentarios_dias} min={1} max={90} sufixo={t('instagram.ajustes.dias')} onChange={campo('comentarios_dias')} dica={t('instagram.ajustes.comentarios.diasDica')} />
        </div>
      </Bloco>

      <Bloco icone={FileText} titulo={t('instagram.ajustes.relatorios.titulo')} texto={t('instagram.ajustes.relatorios.texto')}>
        <Interruptor ligado={Boolean(form.relatorio_semanal)} aoMudar={campo('relatorio_semanal')} rotulo={t('instagram.ajustes.relatorios.semanal')} />
        <div className="ig-linha-campos">
          <label className="ig-numero"><span>{t('instagram.ajustes.relatorios.dia')}</span>
            <select value={form.relatorio_dia} onChange={(e) => campo('relatorio_dia')(Number(e.target.value))}>
              {DIAS_SEMANA.map((d, i) => <option key={d} value={i}>{t(`instagram.semanaLonga.${d}`)}</option>)}
            </select>
          </label>
          <label className="ig-numero"><span>{t('instagram.ajustes.relatorios.hora')}</span>
            <input type="time" value={form.relatorio_hora} onChange={(e) => campo('relatorio_hora')(e.target.value)} />
          </label>
          <label className="ig-numero ig-numero-largo"><span>{t('instagram.ajustes.relatorios.modelo')}</span>
            <select value={form.relatorio_modelo} onChange={(e) => campo('relatorio_modelo')(e.target.value)}>
              {(cfg.modelos || []).map((m) => <option key={m.id} value={m.id}>{rotuloModelo(m)}</option>)}
            </select>
          </label>
          <Numero rotulo={t('instagram.ajustes.relatorios.teto')} valor={form.teto_relatorios_dia} min={0.05} max={200} passo={0.05} sufixo="US$" onChange={campo('teto_relatorios_dia')} />
        </div>
        <p className="suave pequeno">{t('instagram.ajustes.relatorios.fuso', { fuso: cfg.fuso })}</p>
        <label className="ig-texto-grande">
          <span className="ig-campo-topo">
            <span>{t('instagram.ajustes.relatorios.analista')}</span>
            <button type="button" className="link-botao pequeno" onClick={() => campo('prompt_analista')('')}><RotateCcw size={12} /> {t('instagram.ajustes.restaurar')}</button>
          </span>
          <textarea rows={8} value={form.prompt_analista} onChange={(e) => campo('prompt_analista')(e.target.value)} maxLength={8000} placeholder={t('instagram.ajustes.padraoSeVazio')} />
        </label>
      </Bloco>

      <Bloco icone={Database} titulo={t('instagram.ajustes.coleta.titulo')} texto={t('instagram.ajustes.coleta.texto')}>
        <div className="ig-linha-campos">
          <label className="ig-numero"><span>{t('instagram.ajustes.coleta.hora')}</span>
            <input type="time" value={form.coleta_hora} onChange={(e) => campo('coleta_hora')(e.target.value)} />
          </label>
          <Numero rotulo={t('instagram.ajustes.coleta.evolucao')} valor={form.posts_diario_dias} min={7} max={730} sufixo={t('instagram.ajustes.dias')} onChange={campo('posts_diario_dias')} dica={t('instagram.ajustes.coleta.evolucaoDica')} />
        </div>
        <Interruptor ligado={Boolean(form.anuncios_ativo)} aoMudar={campo('anuncios_ativo')} rotulo={<><Megaphone size={14} /> {t('instagram.ajustes.coleta.anuncios')}</>} />
        <div className="ig-linha-campos">
          <Numero rotulo={t('instagram.ajustes.coleta.anunciosDias')} valor={form.anuncios_dias} min={7} max={1095} sufixo={t('instagram.ajustes.dias')} onChange={campo('anuncios_dias')} dica={t('instagram.ajustes.coleta.anunciosDiasDica')} />
        </div>
        <button type="button" className="btn btn-pequeno ig-botao-sozinho" disabled={buscando || !temPerfis} onClick={buscarAnuncios}>
          <Megaphone size={13} /> {t('instagram.ajustes.coleta.anunciosAgora')}
        </button>
      </Bloco>
    </div>
  );
}
