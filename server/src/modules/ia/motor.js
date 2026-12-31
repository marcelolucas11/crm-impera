// Motor da IA de primeiro contato.
//
// Regras de quando a IA atua:
//  - Só em conversa individual (nunca grupo), de lead NOVO: ninguém da equipe falou com ele antes e a conversa não
//    tem mensagens mais antigas que "janela_lead_novo_horas". Conversa que não passa nessa avaliação fica marcada
//    como "ignorada" e a IA nunca mais olha para ela.
//  - Para na hora em que alguém da equipe manda mensagem (pelo CRM ou pelo celular): a conversa vira "humano".
//  - Passa para um humano (marca o lead como "aguardando minha resposta" no kanban) quando o lead pede uma pessoa,
//    quando ela percebe que precisa de um humano, quando bate o limite de mensagens ou quando algo dá errado.
//  - Mensagens da saudação automática dos Disparos e da própria IA não contam como "contato humano".
//
// Proteção do número (WhatsApp por QR code não é oficial): espera o lead terminar de digitar, mostra "digitando…"
// pelo tempo de uma pessoa, respeita o limite de mensagens por hora e só fala com quem chegou agora.
// Contingência (protecao.js): um lead por vez, intervalo aleatório entre leads, pausas de descanso, limites de 24 h e
// freio quando o envio falha várias vezes seguidas.
import { donoDoTelefone } from '../agente/config.js';
import { ambienteAtual, ambienteParaGravar, ambientePrincipal, paraCadaAmbiente } from '../../ambiente.js';
import { numerosDaIa } from '../whatsapp/autorizacao.js';
import { get, all, run, agora } from '../../db.js';
import { registrarEvento } from '../../events.js';
import { avisarGancho } from '../../ganchos.js';
import { emitir } from '../../tempoReal.js';
import { variantesTelefone } from '../../util.js';
import { lerConfig, respostasProntas } from './config.js';
import { dentroDoHorario, saudacaoDoMomento } from './horario.js';
import { tentativaDeComando, pedeHumano, validarSaida } from './seguranca.js';
import { textoDoSistema, montarPedido, primeiroNome, textoDaMensagem } from './prompt.js';
import { diretrizesAtivas } from './diretrizes.js';
import { dadosDoFormulario } from './formulario.js';
import { perguntarModelo, lerJsonDaResposta, registrar, ErroIA, perguntarNoFormato, explicarFalha } from './cliente.js';
import { bloqueioAgora, depoisDeEnviar, falhaDeEnvio, envioOcupado } from './protecao.js';
import { ehFalhaDeConexao, ehFalhaDoContato } from '../whatsapp/falhas.js';
import { prepararMidias, guardarDescricoes, resumoDasMidias } from './midias.js';
import { jaCumprimentouHoje, frasesUsadas, tirarRepeticoes, aberturaSemCumprimento } from './repeticao.js';

// Dependências do WhatsApp (trocadas nos testes)
// Prazo máximo de cada chamada ao WhatsApp: uma chamada que nunca responde (socket meio caído) segurava o atendimento
// para sempre e, com "um lead por vez", a fila inteira parava sem ninguém perceber.
export const PRAZO_ENVIO_MS = 90 * 1000;
const PRAZO_DIGITANDO_MS = 10 * 1000;

function comPrazo(promessa, ms, mensagem) {
  let relogioPrazo;
  const prazo = new Promise((_, rejeitar) => {
    relogioPrazo = setTimeout(() => rejeitar(new ErroIA(mensagem, { temporario: true })), ms);
  });
  return Promise.race([promessa, prazo]).finally(() => clearTimeout(relogioPrazo));
}

const deps = {
  async enviar(numeroId, destino, dados) {
    const { enviar } = await import('../whatsapp/envio.js');
    return enviar(numeroId, destino, dados, dados.userId || null);
  },
  async digitando(numeroId, jid, estado) {
    const { avisarDigitando } = await import('../whatsapp/envio.js');
    return avisarDigitando(numeroId, jid, estado);
  },
  // Primeiro número conectado da lista (a lista já vem só com os números em que a Alice do ambiente pode atender).
  // Nunca cai em "qualquer número conectado": era assim que a Alice acabava falando pelo número de outra pessoa.
  async numeroDisponivel(preferidos) {
    const { socketConectado } = await import('../whatsapp/instancias.js');
    for (const id of preferidos) if (socketConectado(id)) return Number(id);
    return null;
  },
  async virarLead(chave) {
    const { transformarEmLead } = await import('../whatsapp/conversas.js');
    return transformarEmLead(chave, null);
  },
  // Busca no Calendly as reuniões novas (no máximo uma vez por minuto) antes da 1ª mensagem a quem veio do formulário
  async conferirCalendly() {
    const { sincronizarSeAntigo } = await import('../calendly/sincronizar.js');
    return sincronizarSeAntigo({ maxIdadeMs: 60 * 1000 });
  },
  prazoCalendlyMs: 25 * 1000,
  esperar: (ms) => new Promise((r) => setTimeout(r, ms)),
  aleatorio: Math.random,
  prazoEnvioMs: PRAZO_ENVIO_MS,
  prazoDigitandoMs: PRAZO_DIGITANDO_MS,
};
const enviarComPrazo = (...a) => comPrazo(deps.enviar(...a), deps.prazoEnvioMs, 'O WhatsApp não respondeu ao envio a tempo');
const digitandoComPrazo = (...a) => comPrazo(deps.digitando(...a), deps.prazoDigitandoMs, 'O WhatsApp não respondeu ao "digitando…"');
export function definirDependencias(novas) {
  Object.assign(deps, novas);
}

const avisarTela = (conversa, extra = {}) => {
  emitir('ia', { conversa: conversa?.id, chave: conversa?.chave, ...extra });
  if (conversa?.jid) emitir('whatsapp', { chat: conversa.jid });
};

// ------------------------------------------------------------------ quem é a conversa

function jidsDoContato({ leadId, phone, jid }) {
  const jids = new Set(jid ? [jid] : []);
  if (leadId) all('SELECT jid FROM wa_contacts WHERE lead_id = ?', [leadId]).forEach((r) => jids.add(r.jid));
  if (phone) {
    const v = variantesTelefone(phone);
    all(`SELECT jid FROM wa_contacts WHERE phone IN (${v.map(() => '?').join(',')})`, v).forEach((r) => jids.add(r.jid));
    v.forEach((p) => jids.add(`${p}@s.whatsapp.net`));
  }
  return [...jids].filter((j) => !/@g\.us$/.test(j));
}

// Filtro SQL das mensagens deste contato (lead e/ou jids). Só as mensagens dos números deste ambiente: a Alice de um
// ambiente nunca lê (nem leva em conta) a conversa que o contato teve pelo número de outra pessoa.
function filtro({ leadId, jids }) {
  const partes = [];
  const params = [];
  if (leadId) { partes.push('m.lead_id = ?'); params.push(leadId); }
  if (jids.length) { partes.push(`m.chat_jid IN (${jids.map(() => '?').join(',')})`); params.push(...jids); }
  return { where: partes.length ? `(${partes.join(' OR ')}) AND num_dono(m.instance_id)` : '0', params };
}

// Mensagem nossa que falhou no envio (status 0) nunca chegou ao lead: não conta como dita
const CHEGOU_A_SAIR = 'NOT (m.from_me = 1 AND COALESCE(m.status, 2) = 0)';

// Mensagem nossa que NÃO é da IA nem da saudação automática = alguém da equipe falou com o lead
const EH_HUMANA = `m.from_me = 1 AND m.type <> 'chamada' AND m.deleted_at IS NULL
  AND COALESCE(CASE WHEN json_valid(m.extra) THEN json_extract(m.extra, '$.origem') END, '') NOT IN ('ia', 'disparo', 'followup', 'lembrete')`;

export function teveContatoHumano(contato, desde = null) {
  const f = filtro(contato);
  const depois = desde ? ' AND m.timestamp >= ?' : '';
  return Boolean(get(`SELECT 1 AS ok FROM wa_messages m WHERE ${f.where} AND ${EH_HUMANA}${depois} LIMIT 1`, desde ? [...f.params, desde] : f.params));
}

/**
 * A IA já mandou alguma mensagem para este contato? (contador da conversa ou mensagem gravada com origem "ia" — a
 * segunda cobre um envio que saiu mas cujo contador não chegou a ser somado, ex.: o servidor caiu no meio).
 * Enquanto a IA nunca falou, a conversa está em "IA irá atender"; depois da 1ª mensagem, "IA atendendo".
 */
export function iaJaFalou(conversa, contato = contatoDaConversa(conversa)) {
  if (conversa.mensagens_ia > 0) return true;
  const f = filtro(contato);
  return Boolean(get(
    `SELECT 1 AS ok FROM wa_messages m WHERE ${f.where} AND m.from_me = 1 AND m.deleted_at IS NULL AND ${CHEGOU_A_SAIR}
       AND json_valid(m.extra) AND json_extract(m.extra, '$.origem') = 'ia' LIMIT 1`,
    f.params
  ));
}

function mensagemMaisAntiga(contato) {
  const f = filtro(contato);
  return get(`SELECT min(m.timestamp) AS t FROM wa_messages m WHERE ${f.where} AND m.type <> 'chamada'`, f.params)?.t || null;
}

export function contatoDaConversa(c) {
  return { leadId: c.lead_id, phone: c.phone, jid: c.jid, jids: jidsDoContato({ leadId: c.lead_id, phone: c.phone, jid: c.jid }) };
}

export function acharConversa({ leadId = null, phone = null, jid = null }) {
  const condicoes = [];
  const params = [];
  if (leadId) { condicoes.push('lead_id = ?'); params.push(leadId); }
  if (phone) {
    const v = variantesTelefone(phone);
    condicoes.push(`phone IN (${v.map(() => '?').join(',')})`);
    params.push(...v);
  }
  if (jid) { condicoes.push('jid = ?'); params.push(jid); }
  if (!condicoes.length) return null;
  return get(`SELECT * FROM ia_conversas WHERE (${condicoes.join(' OR ')}) AND amb_ok(ambiente_id) ORDER BY id DESC LIMIT 1`, params);
}

const chaveDe = ({ leadId, phone, jid }) => (leadId ? `l:${leadId}` : phone ? `t:${phone}` : `j:${jid}`);

// A chave da conversa da IA é única no banco. O mesmo telefone pode ser atendido por dois ambientes (números diferentes),
// então fora do ambiente principal a chave leva o ambiente: "t:5511...@3". (Lead já é de um ambiente só.)
export function chaveDaConversaIa(chave, ambienteId = ambienteParaGravar()) {
  if (!ambienteId || ambienteId === ambientePrincipal() || String(chave).startsWith('l:')) return chave;
  return `${chave}@${ambienteId}`;
}

/** A Alice deste ambiente atende neste número? (dono + "Alice atende neste número" ligado) */
export function iaAtendeNoNumero(instanciaId, cfg = lerConfig()) {
  if (!ambientePrincipal()) return !cfg.numero_ids?.length || cfg.numero_ids.includes(Number(instanciaId));
  return numerosDaIa().includes(Number(instanciaId));
}

/** Número escolhido pela distribuição de leads para este lead (se a Alice atende nele) — senão o padrão */
function numeroDoLead(leadId, cfg) {
  if (ambientePrincipal() && leadId) {
    const escolhido = Number(get("SELECT json_extract(extra, '$.distribuicao.numero_id') AS n FROM leads WHERE id = ?", [leadId])?.n);
    if (escolhido && numerosDaIa().includes(escolhido)) return escolhido;
  }
  return numeroPadraoDaIa(cfg);
}

/** Número para a 1ª mensagem de quem ainda não escreveu (formulário, fila, Instagram): o escolhido ou o 1º com a Alice */
export function numeroPadraoDaIa(cfg = lerConfig()) {
  if (!ambientePrincipal()) return cfg.numero_ids?.[0] || null;
  const lista = numerosDaIa();
  const escolhido = Number(cfg.numero_primeiro_contato);
  return lista.includes(escolhido) ? escolhido : lista[0] || null;
}

function criarConversa({ leadId, phone, jid, instanciaId, origem, status, motivo, proximaEm = null }) {
  const chave = chaveDaConversaIa(chaveDe({ leadId, phone, jid }));
  const { changes } = run(
    `INSERT INTO ia_conversas (chave, lead_id, phone, jid, instance_id, origem, status, motivo, proxima_em, ambiente_id)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT(chave) DO NOTHING`,
    [chave, leadId, phone, jid, instanciaId, origem, status, motivo, proximaEm, ambienteParaGravar()]
  );
  if (changes && leadId && instanciaId && status === 'ativa') avisarGancho('ia:atende_no_whatsapp', { leadId });
  return get('SELECT * FROM ia_conversas WHERE chave = ?', [chave]);
}

export function atualizar(id, campos) {
  const chaves = Object.keys(campos);
  run(`UPDATE ia_conversas SET ${chaves.map((k) => `${k} = ?`).join(', ')}, atualizada_em = ? WHERE id = ?`, [
    ...chaves.map((k) => campos[k]), agora(), id,
  ]);
}

// Avalia se um contato é "lead novo que nunca teve contato". Devolve null (pode atuar) ou o motivo para não atuar.
export function motivoParaNaoAtuar(cfg, contato, { leadId } = {}) {
  if (teveContatoHumano(contato)) return 'Já teve contato da equipe antes';
  const antiga = mensagemMaisAntiga(contato);
  if (antiga && Date.now() - new Date(antiga).getTime() > cfg.janela_lead_novo_horas * 3600000) return 'Conversa antiga: não é lead novo';
  const v = contato.phone ? variantesTelefone(contato.phone) : [];
  if (v.length && get(`SELECT 1 AS ok FROM disparo_bloqueio WHERE phone IN (${v.map(() => '?').join(',')})`, v)) return 'Número na lista de bloqueio';
  if (leadId) {
    const lead = get('SELECT l.created_at, l.owner_id, l.extra, s.kind FROM leads l JOIN stages s ON s.id = l.stage_id WHERE l.id = ?', [leadId]);
    if (lead?.kind && lead.kind !== 'open') return 'Lead já está fechado ou perdido';
    if (lead && Date.now() - new Date(lead.created_at).getTime() > cfg.janela_lead_novo_horas * 3600000) return 'Lead antigo no CRM';
    try { if (JSON.parse(lead?.extra || '{}').ia_desligada) return 'IA desligada para este lead'; } catch { /* ignora */ }
  }
  return null;
}

// ------------------------------------------------------------------ eventos

const daquiA = (ms) => new Date(Date.now() + ms).toISOString();

// Conversas que entraram pela fila (leads que chegaram antes de a IA ligar): 'fila' = nunca escreveu, 'fila_whatsapp' = escreveu e ninguém respondeu
const DA_FILA = ['fila', 'fila_whatsapp'];

/** Mensagem nova do contato (ao vivo). dados: { instanciaId, chatJid, leadId, phone, grupo, fromMe } */
export function aoReceberMensagem({ instanciaId, chatJid, leadId = null, phone = null, grupo = false }) {
  const cfg = lerConfig();
  if (!cfg.ativo || grupo || !chatJid) return null;
  // Regra de ouro: a Alice deste ambiente só atende nos números dele com "Alice atende neste número" ligado
  if (!iaAtendeNoNumero(instanciaId, cfg)) return null;
  const tel = phone || get('SELECT phone FROM wa_contacts WHERE jid = ?', [chatJid])?.phone || null;
  // Número pessoal de um usuário falando com a assistente dele (Agente Alice): não é lead
  if (tel && donoDoTelefone(tel)?.cfg.whatsapp_ativo) return null;
  let conversa = acharConversa({ leadId, phone: tel, jid: chatJid });
  if (!conversa) {
    const contato = { leadId, phone: tel, jid: chatJid, jids: jidsDoContato({ leadId, phone: tel, jid: chatJid }) };
    const motivo = motivoParaNaoAtuar(cfg, contato, { leadId });
    conversa = criarConversa({
      leadId, phone: tel, jid: chatJid, instanciaId, origem: 'whatsapp',
      status: motivo ? 'ignorada' : 'ativa', motivo, proximaEm: motivo ? null : daquiA(cfg.espera_agrupar_seg * 1000),
    });
    if (!motivo) {
      console.log(`[ia] assumiu o primeiro contato de ${tel || chatJid}`);
      registrar(conversa.id, 'inicio', 'WhatsApp');
      avisarTela(conversa);
    }
    return conversa;
  }
  // Conversa conhecida: completa o que faltava e, se a IA estiver atendendo, espera o lead terminar de digitar
  const completar = {};
  if (!conversa.lead_id && leadId) completar.lead_id = leadId;
  if (!conversa.jid) completar.jid = chatJid;
  if (!conversa.instance_id && instanciaId) completar.instance_id = instanciaId;
  if (conversa.status === 'ativa') completar.proxima_em = daquiA(cfg.espera_agrupar_seg * 1000);
  if (Object.keys(completar).length) atualizar(conversa.id, completar);
  return { ...conversa, ...completar };
}

/** Alguém da equipe mandou mensagem (CRM ou celular): a IA para nesta conversa na hora. */
export function aoMensagemHumana({ jid = null, leadId = null }) {
  const tel = jid ? get('SELECT phone FROM wa_contacts WHERE jid = ?', [jid])?.phone : null;
  const conversa = acharConversa({ leadId, phone: tel, jid });
  if (!conversa || !['ativa', 'aguardando_humano', 'pausada', 'erro'].includes(conversa.status)) return null;
  atualizar(conversa.id, { status: 'humano', motivo: 'Equipe assumiu a conversa', proxima_em: null });
  run("UPDATE ia_sugestoes SET status = 'expirada', decidida_em = ? WHERE conversa_id = ? AND status = 'pendente'", [agora(), conversa.id]);
  // A equipe respondeu: o aviso "aguardando minha resposta" que a IA acendeu já não vale
  if (conversa.lead_id) run("UPDATE leads SET waiting_since = NULL, waiting_note = NULL, updated_at = ? WHERE id = ? AND waiting_note LIKE 'IA%'", [agora(), conversa.lead_id]);
  registrar(conversa.id, 'humano_assumiu');
  avisarTela(conversa);
  return conversa;
}

// ------------------------------------------------------------------ espera do formulário (Yay! Forms → Calendly)
//
// Quem preenche o Yay! Forms chega no CRM no 1º aviso do formulário (às vezes ainda parcial), termina as perguntas e só
// depois agenda no Calendly — e o CRM só fica sabendo da reunião na sincronização seguinte. Se a IA chamasse 1 a 2 min
// depois do cadastro, ela dizia "você preencheu e não agendou" para quem estava agendando. Por isso a 1ª mensagem
// espera "espera_formulario_min" (configurável na tela IA); o tempo recomeça quando o formulário é atualizado; se o lead
// agendar no meio da espera, a IA chama em 1 a 2 min; e logo antes de enviar o CRM confere o Calendly mais uma vez.

const MINUTO = 60000;
const sorteioAte = (ms) => Math.round(deps.aleatorio() * ms);

/** Horário (ms) até quando a 1ª mensagem espera, contando de agora. 0 = sem espera (comportamento antigo: 1 a 2 min). */
export function fimDaEsperaFormulario(cfg, agoraMs = Date.now()) {
  const min = Math.max(0, Number(cfg.espera_formulario_min) || 0);
  return min ? agoraMs + min * MINUTO : 0;
}

/** A conversa está segurando a 1ª mensagem esperando o formulário/Calendly? Devolve o horário (ms) ou 0. */
export function esperandoFormulario(conversa, agoraMs = Date.now()) {
  const ate = conversa?.espera_formulario_ate ? new Date(conversa.espera_formulario_ate).getTime() : 0;
  return ate > agoraMs ? ate : 0;
}

/** Formulário do lead foi atualizado (parcial → completo, mais respostas): a espera recomeça a partir de agora. */
function aoAtualizarFormulario(leadId, cfg) {
  const conversa = acharConversa({ leadId });
  if (!conversa) {
    // Resposta parcial que chegou sem telefone e agora ganhou um: a IA ainda não tinha como chamar, entra agora
    return criarConversaDoFormulario(leadId, cfg, { guardarIgnorada: false });
  }
  if (conversa.status !== 'ativa' || !conversa.espera_formulario_ate || iaJaFalou(conversa)) return null;
  const fim = fimDaEsperaFormulario(cfg);
  if (!fim) return null;
  const ate = Math.max(fim, new Date(conversa.espera_formulario_ate).getTime());
  atualizar(conversa.id, { espera_formulario_ate: new Date(ate).toISOString(), proxima_em: new Date(ate + sorteioAte(MINUTO)).toISOString() });
  registrar(conversa.id, 'espera_formulario', `Formulário atualizado: 1ª mensagem espera até ~${Math.round((ate - Date.now()) / MINUTO)} min`);
  avisarTela(conversa);
  return conversa;
}

function criarConversaDoFormulario(leadId, cfg, { guardarIgnorada = true } = {}) {
  const lead = get('SELECT id, phone FROM leads WHERE id = ?', [leadId]);
  if (!lead?.phone) return null;
  if (acharConversa({ leadId, phone: lead.phone })) return null;
  const contato = { leadId, phone: lead.phone, jid: null, jids: jidsDoContato({ leadId, phone: lead.phone }) };
  const motivo = motivoParaNaoAtuar(cfg, contato, { leadId });
  if (motivo && !guardarIgnorada) return null;
  // Espera o lead terminar o formulário e agendar no Calendly (configurável). Sem espera: 1 a 2 min, como uma pessoa
  // que viu o cadastro chegar.
  const fim = fimDaEsperaFormulario(cfg);
  const proxima = fim ? fim + sorteioAte(MINUTO) : Date.now() + MINUTO + sorteioAte(MINUTO);
  const conversa = criarConversa({
    leadId, phone: lead.phone, jid: null, instanciaId: numeroDoLead(leadId, cfg), origem: 'yayforms',
    status: motivo ? 'ignorada' : 'ativa', motivo, proximaEm: motivo ? null : new Date(proxima).toISOString(),
  });
  if (!motivo) {
    if (fim) atualizar(conversa.id, { espera_formulario_ate: new Date(fim).toISOString() });
    registrar(conversa.id, 'inicio', fim ? `Yay! Forms — espera ${cfg.espera_formulario_min} min o lead terminar o formulário e agendar` : 'Yay! Forms');
    console.log(`[ia] primeira mensagem para o lead #${leadId} (formulário) em ~${Math.round((proxima - Date.now()) / 1000)}s`);
    avisarTela(conversa);
  }
  return conversa;
}

/** Lead do Yay! Forms (novo ou atualizado). resultado: { leadId, novo, tipo } */
export function aoReceberLeadFormulario({ leadId, novo } = {}, { saudacaoDisparosAtiva = false } = {}) {
  const cfg = lerConfig();
  if (!cfg.ativo || !cfg.iniciar_formulario || !leadId) return null;
  if (saudacaoDisparosAtiva) {
    if (novo) console.log('[ia] lead do formulário não recebeu a primeira mensagem da IA: a saudação automática dos Disparos está ligada');
    return null;
  }
  if (!novo) return aoAtualizarFormulario(leadId, cfg);
  return criarConversaDoFormulario(leadId, cfg);
}

/** O lead agendou (Calendly ou o próprio formulário): se a IA estava esperando para a 1ª mensagem, chama em 1 a 2 min. */
export function aoAgendarReuniao({ leadId } = {}) {
  const cfg = lerConfig();
  if (!cfg.ativo || !leadId) return null;
  const conversa = acharConversa({ leadId });
  if (!conversa || conversa.status !== 'ativa' || !esperandoFormulario(conversa) || iaJaFalou(conversa)) return null;
  if (!cfg.atender_ao_agendar) {
    registrar(conversa.id, 'espera_formulario', 'Lead agendou a reunião; a IA continua esperando o tempo configurado');
    return null;
  }
  const quando = Date.now() + MINUTO + sorteioAte(MINUTO);
  atualizar(conversa.id, { espera_formulario_ate: agora(), proxima_em: new Date(quando).toISOString() });
  registrar(conversa.id, 'espera_formulario', 'Lead agendou a reunião: a IA chama em 1 a 2 min já sabendo da reunião');
  avisarTela(conversa);
  return conversa;
}

/** Lead que a Alice entrevistou no Direct do Instagram e que passou o WhatsApp: a IA continua por lá (opção do Instagram) */
export function aoReceberLeadInstagram({ leadId } = {}) {
  const cfg = lerConfig();
  if (!cfg.ativo || !leadId) return null;
  const lead = get('SELECT id, phone FROM leads WHERE id = ?', [leadId]);
  if (!lead?.phone) return null;
  if (acharConversa({ leadId, phone: lead.phone })) return null;
  const contato = { leadId, phone: lead.phone, jid: null, jids: jidsDoContato({ leadId, phone: lead.phone }) };
  const motivo = motivoParaNaoAtuar(cfg, contato, { leadId });
  const atraso = 60000 + Math.round(deps.aleatorio() * 60000);
  const conversa = criarConversa({
    leadId, phone: lead.phone, jid: null, instanciaId: numeroPadraoDaIa(cfg), origem: 'instagram',
    status: motivo ? 'ignorada' : 'ativa', motivo, proximaEm: motivo ? null : daquiA(atraso),
  });
  if (!motivo) {
    registrar(conversa.id, 'inicio', 'Instagram (passou o WhatsApp no Direct)');
    avisarTela(conversa);
  }
  return conversa;
}

/**
 * Primeiro contato da Alice deste ambiente com um lead que chegou de outro jeito (ex.: transferido de outro ambiente).
 * Só as mensagens dos números deste ambiente contam ("lead novo" para esta Alice). Devolve { ok, motivo? }.
 */
export function iniciarPrimeiroContato(leadId, { origem = 'transferencia', registro = 'Primeiro contato' } = {}) {
  const cfg = lerConfig();
  if (!cfg.ativo) return { ok: false, motivo: 'A Alice deste ambiente está desligada' };
  const lead = get('SELECT id, phone FROM leads WHERE id = ? AND amb_ok(ambiente_id)', [leadId]);
  if (!lead?.phone) return { ok: false, motivo: 'O lead não tem telefone' };
  if (!numeroPadraoDaIa(cfg)) return { ok: false, motivo: 'Nenhum número deste ambiente com "Alice atende neste número" ligado' };
  const existente = acharConversa({ leadId, phone: lead.phone });
  if (existente && existente.status === 'ativa') return { ok: true, conversa: existente.id };
  if (existente) {
    atualizar(existente.id, { status: 'ativa', motivo: null, origem, proxima_em: daquiA(60000 + Math.round(deps.aleatorio() * 60000)), ativada_em: agora(), ultima_lida_id: 0 });
    registrar(existente.id, 'inicio', registro);
    avisarTela(existente);
    return { ok: true, conversa: existente.id };
  }
  const conversa = criarConversa({
    leadId, phone: lead.phone, jid: null, instanciaId: numeroPadraoDaIa(cfg), origem, status: 'ativa', motivo: null,
    proximaEm: daquiA(60000 + Math.round(deps.aleatorio() * 60000)),
  });
  registrar(conversa.id, 'inicio', registro);
  avisarTela(conversa);
  return { ok: true, conversa: conversa.id };
}

function reuniaoLigada(leadId) {
  try {
    return Boolean(get("SELECT 1 AS ok FROM calendly_events WHERE lead_id = ? AND status = 'active' LIMIT 1", [leadId]));
  } catch {
    return false;
  }
}

// ------------------------------------------------------------------ fila: leads que chegaram antes de a IA ligar
//
// A IA só reage a eventos novos (mensagem chegando, cadastro novo no Yay! Forms). Quem virou lead antes de ela ser
// ligada — ou enquanto a saudação dos Disparos estava ligada — nunca entraria. A fila lista os leads abertos da janela de
// "lead novo" com quem ninguém da equipe falou, e a equipe escolhe quais a IA deve atender. O ritmo continua sendo o das
// travas de proteção (um por vez, intervalo entre leads, limite de leads novos em 24 h) e a primeira mensagem só sai
// dentro do horário comercial.

/** Leads abertos da janela, com telefone, sem contato da equipe e que a IA ainda não atende (mais novos primeiro). */
export function leadsPendentes(cfg = lerConfig(), { limite = 500 } = {}) {
  const desde = new Date(Date.now() - cfg.janela_lead_novo_horas * 3600000).toISOString();
  const leads = all(
    `SELECT l.id, l.name, l.phone, l.source, l.created_at FROM leads l JOIN stages s ON s.id = l.stage_id
      WHERE l.created_at >= ? AND s.kind = 'open' AND l.phone IS NOT NULL AND trim(l.phone) <> '' AND amb_ok(l.ambiente_id)
      ORDER BY l.created_at DESC LIMIT ?`,
    [desde, limite]
  );
  const lista = [];
  for (const l of leads) {
    const existente = acharConversa({ leadId: l.id, phone: l.phone });
    // Só reavalia conversa "ignorada" (ex.: foi julgada com uma janela menor); as outras a IA já atende ou já passou
    if (existente && existente.status !== 'ignorada') continue;
    const contato = { leadId: l.id, phone: l.phone, jid: null, jids: jidsDoContato({ leadId: l.id, phone: l.phone }) };
    if (motivoParaNaoAtuar(cfg, contato, { leadId: l.id })) continue;
    const f = filtro(contato);
    const recebidas = get(
      `SELECT count(*) AS n, max(m.timestamp) AS ultima FROM wa_messages m
        WHERE ${f.where} AND m.from_me = 0 AND m.type <> 'chamada' AND m.deleted_at IS NULL`,
      f.params
    );
    lista.push({
      lead_id: l.id, nome: l.name, phone: l.phone, origem: l.source, criado_em: l.created_at,
      mensagens_do_lead: recebidas?.n || 0, ultima_mensagem_em: recebidas?.ultima || null, conversa_id: existente?.id || null,
    });
  }
  return lista;
}

/** Coloca na fila da IA os leads escolhidos (só os que ainda estão pendentes). Mais novos são atendidos primeiro. */
export function enfileirarPendentes(leadIds, cfg = lerConfig()) {
  if (!cfg.ativo) throw new ErroIA('Ligue a IA antes de mandar leads para ela', { status: 400 });
  const escolhidos = new Set((leadIds || []).map(Number).filter(Number.isInteger));
  const pendentes = leadsPendentes(cfg).filter((p) => escolhidos.has(p.lead_id));
  let enfileirados = 0;
  for (const p of pendentes) {
    const origem = p.mensagens_do_lead ? 'fila_whatsapp' : 'fila';
    const proximaEm = daquiA(5000 + enfileirados * 1000);
    let conversa;
    if (p.conversa_id) {
      atualizar(p.conversa_id, {
        status: 'ativa', motivo: null, origem, lead_id: p.lead_id, proxima_em: proximaEm, ativada_em: agora(), ultima_lida_id: 0,
      });
      conversa = get('SELECT * FROM ia_conversas WHERE id = ?', [p.conversa_id]);
    } else {
      conversa = criarConversa({
        leadId: p.lead_id, phone: p.phone, jid: null, instanciaId: numeroPadraoDaIa(cfg), origem, status: 'ativa', motivo: null, proximaEm,
      });
    }
    if (conversa?.status !== 'ativa') continue;
    registrar(conversa.id, 'inicio', `Fila: lead das últimas ${cfg.janela_lead_novo_horas} h sem resposta`);
    avisarTela(conversa);
    enfileirados++;
  }
  if (enfileirados) console.log(`[ia] ${enfileirados} lead(s) da fila entregues para a IA`);
  return { enfileirados, pendentes: leadsPendentes(cfg).length };
}

// Há quanto tempo o lead chegou (fila) e há quanto tempo mandou a última mensagem sem resposta
function atrasoDaFila(conversa, contato) {
  const lead = conversa.lead_id ? get('SELECT created_at, source FROM leads WHERE id = ?', [conversa.lead_id]) : null;
  const f = filtro(contato);
  const ultima = get(`SELECT max(m.timestamp) AS t FROM wa_messages m WHERE ${f.where} AND m.from_me = 0 AND m.type <> 'chamada'`, f.params)?.t;
  const horas = (iso) => (iso ? Math.max(0, (Date.now() - new Date(iso).getTime()) / 3600000) : null);
  return { fonte: lead?.source || null, horasDesdeCadastro: horas(lead?.created_at), horasDesdeUltimaMensagem: horas(ultima) };
}

// ------------------------------------------------------------------ passar para um humano

export async function passarParaHumano(conversa, { motivo, resumo = null, userId = null }) {
  let leadId = conversa.lead_id;
  // Contato que só existia no WhatsApp vira lead, para aparecer no kanban
  if (!leadId) {
    try {
      leadId = (await deps.virarLead(conversa.chave))?.leadId || null;
    } catch (err) {
      console.error('[ia] não consegui transformar o contato em lead:', err.message);
    }
  }
  atualizar(conversa.id, { status: 'aguardando_humano', motivo, resumo: resumo || conversa.resumo, lead_id: leadId, proxima_em: null });
  if (leadId) {
    const nota = `IA: ${motivo}`.slice(0, 300);
    run('UPDATE leads SET waiting_since = COALESCE(waiting_since, ?), waiting_note = ?, updated_at = ? WHERE id = ?', [agora(), nota, agora(), leadId]);
    registrarEvento({ leadId, userId, type: 'ia_handoff', data: { motivo, resumo: resumo || conversa.resumo || null } });
  }
  registrar(conversa.id, 'passou_humano', motivo);
  console.log(`[ia] passou para humano (${conversa.chave}): ${motivo}`);
  avisarTela(conversa, { handoff: true, lead_id: leadId, motivo });
}

// ------------------------------------------------------------------ envio

// Número por onde a Alice fala com este lead: o da conversa (se for um número em que ela atende neste ambiente) ou,
// para quem ainda não escreveu, o número padrão / os números dela. Conversa num número de outro ambiente: nunca.
async function numeroDaConversa(conversa, cfg) {
  const permitidos = ambientePrincipal() ? numerosDaIa() : null;
  if (conversa.instance_id && permitidos && !permitidos.includes(Number(conversa.instance_id))) {
    throw new ErroIA(`O número desta conversa não é deste ambiente ou está com "Alice atende neste número" desligado`, { temporario: false, status: 403 });
  }
  const base = permitidos || [conversa.instance_id, ...(cfg.numero_ids || [])].filter(Boolean);
  const preferidos = [...new Set([conversa.instance_id, numeroPadraoDaIa(cfg), ...base].filter((n) => n && (!permitidos || permitidos.includes(Number(n)))))];
  return deps.numeroDisponivel(preferidos);
}

/** Envia como uma pessoa: espera ler, mostra "digitando…" pelo tempo proporcional ao texto e manda o 1º balão;
 *  os seguintes saem com o intervalo configurado entre eles (2 s por padrão), também com "digitando…". */
export async function enviarComoPessoa(conversa, mensagens, { userId = null, simularDigitacao = true } = {}) {
  const cfg = lerConfig();
  const numeroId = await numeroDaConversa(conversa, cfg);
  if (!numeroId) throw new ErroIA('Nenhum número de WhatsApp conectado', { temporario: true });
  const destino = conversa.lead_id ? { leadId: conversa.lead_id } : { jid: conversa.jid };
  let enviadas = 0;
  const intervalo = Math.max(0, Number(cfg.intervalo_blocos_seg ?? 2)) * 1000;
  const jidPresenca = conversa.jid || (destino.leadId ? get('SELECT jid FROM wa_contacts WHERE lead_id = ? LIMIT 1', [destino.leadId])?.jid : null);
  for (const [i, texto] of mensagens.entries()) {
    if (i > 0) {
      // Entre um balão e outro: "digitando…" pelo intervalo configurado (2 s por padrão), como uma pessoa
      if (!userId && get('SELECT status FROM ia_conversas WHERE id = ?', [conversa.id])?.status !== 'ativa') break;
      if (jidPresenca && intervalo) await digitandoComPrazo(numeroId, jidPresenca, 'composing').catch(() => {});
      if (intervalo) await deps.esperar(intervalo);
      if (!userId && get('SELECT status FROM ia_conversas WHERE id = ?', [conversa.id])?.status !== 'ativa') break;
    } else if (simularDigitacao) {
      await deps.esperar(1500 + Math.round(deps.aleatorio() * 2500));
      // Alguém da equipe assumiu enquanto a IA "lia": não envia mais nada
      if (!userId && get('SELECT status FROM ia_conversas WHERE id = ?', [conversa.id])?.status !== 'ativa') break;
      if (jidPresenca) await digitandoComPrazo(numeroId, jidPresenca, 'composing').catch(() => {});
      await deps.esperar(Math.min(1200 + texto.length * 45, 12000) + Math.round(deps.aleatorio() * 1500));
      if (!userId && get('SELECT status FROM ia_conversas WHERE id = ?', [conversa.id])?.status !== 'ativa') break;
    }
    try {
      await enviarComPrazo(numeroId, destino, { texto, automatico: !userId, origem: 'ia', semPrevia: true, userId });
    } catch (err) {
      // Quem chamou precisa saber quantos balões já saíram, para não repetir nenhum
      contarEnviadas(conversa.id, numeroId, enviadas);
      err.enviadas = enviadas;
      throw err;
    }
    enviadas++;
    registrar(conversa.id, 'enviada', texto.slice(0, 200));
  }
  contarEnviadas(conversa.id, numeroId, enviadas);
  return enviadas;
}

function contarEnviadas(conversaId, numeroId, n) {
  if (!n) return;
  run('UPDATE ia_conversas SET mensagens_ia = mensagens_ia + ?, instance_id = COALESCE(instance_id, ?), atualizada_em = ? WHERE id = ?', [n, numeroId, agora(), conversaId]);
}

// ------------------------------------------------------------------ envio que esperou o número reconectar
// O número cai e volta em segundos. Se a queda pega o envio, o que faltou sair fica guardado na conversa
// (ia_conversas.envio_pendente) e sai de novo quando ele volta, sem chamar a IA outra vez. Só depois de
// ESPERA_CONEXAO_MIN sem conseguir é que a conversa vai para a equipe.

export const ESPERA_CONEXAO_MIN = 60;
const TENTAR_DE_NOVO_MS = MINUTO;

// Esta mensagem já saiu? (o envio pode ter passado do prazo e mesmo assim chegado ao WhatsApp)
function jaSaiu(contato, texto, desde) {
  const f = filtro(contato);
  return Boolean(get(`SELECT 1 AS ok FROM wa_messages m WHERE ${f.where} AND m.from_me = 1 AND m.body = ? AND m.status >= 2 AND m.timestamp >= ? LIMIT 1`, [...f.params, texto, desde]));
}

// A cópia que falhou some da conversa quando a mesma mensagem sai (senão alguém poderia reenviar à mão uma mensagem que já foi)
function esconderFalhas(contato, textos, desde) {
  const f = filtro(contato);
  for (const texto of textos) {
    for (const { id } of all(`SELECT m.id FROM wa_messages m WHERE ${f.where} AND m.from_me = 1 AND m.body = ? AND m.status = 0 AND m.hidden_at IS NULL AND m.timestamp >= ?`, [...f.params, texto, desde])) {
      run('UPDATE wa_messages SET hidden_at = ? WHERE id = ?', [agora(), id]);
    }
  }
}

async function guardarEnvioPendente(conversa, dados, err) {
  if (Date.now() - Date.parse(dados.sem_conexao_desde || dados.desde) >= ESPERA_CONEXAO_MIN * MINUTO) {
    atualizar(conversa.id, { envio_pendente: null });
    await passarParaHumano(conversa, { motivo: `Não consegui enviar pelo WhatsApp: número sem conexão há mais de ${ESPERA_CONEXAO_MIN} min (${err.message})`.slice(0, 200), resumo: dados.resumo });
    return { feito: 'erro' };
  }
  atualizar(conversa.id, { envio_pendente: JSON.stringify(dados), proxima_em: daquiA(TENTAR_DE_NOVO_MS) });
  avisarTela(conversa);
  return { feito: 'tentar_de_novo' };
}

/** O número voltou: as mensagens que esperavam a conexão saem em seguida (uma conversa de cada vez). */
export function aoReconectar() {
  const ids = all("SELECT id FROM ia_conversas WHERE status = 'ativa' AND envio_pendente IS NOT NULL AND amb_ok(ambiente_id) ORDER BY id").map((c) => c.id);
  ids.forEach((id, i) => run('UPDATE ia_conversas SET proxima_em = ? WHERE id = ?', [daquiA(5000 + i * 1000), id]));
  return ids.length;
}

// ------------------------------------------------------------------ o atendimento em si

export function historicoDaConversa(contato) {
  const f = filtro(contato);
  return all(
    `SELECT m.id, m.from_me, m.type, m.body, m.legenda, m.timestamp, m.media_name, m.media_mime, m.media_seconds,
            m.transcricao, m.transcricao_em, m.texto_extraido FROM wa_messages m
      WHERE ${f.where} AND m.type <> 'chamada' AND m.deleted_at IS NULL AND m.hidden_at IS NULL AND ${CHEGOU_A_SAIR}
      ORDER BY m.timestamp, m.id`,
    f.params
  );
}

function nomeDoLead(conversa, contato) {
  if (conversa.lead_id) {
    const n = get('SELECT name FROM leads WHERE id = ?', [conversa.lead_id])?.name;
    if (n) return n;
  }
  for (const jid of contato.jids) {
    const c = get('SELECT name, push_name FROM wa_contacts WHERE jid = ?', [jid]);
    if (c?.name || c?.push_name) return c.name || c.push_name;
  }
  return null;
}

/**
 * Decide e (no modo automático) envia a próxima resposta. Chamado pelo relógio quando proxima_em vence.
 * Devolve o que aconteceu (para testes e registro).
 */
export async function processarConversa(id) {
  const cfg = lerConfig();
  const conversa = get('SELECT * FROM ia_conversas WHERE id = ?', [id]);
  if (!conversa || conversa.status !== 'ativa') return { feito: 'nada' };
  atualizar(id, { proxima_em: null });
  if (!cfg.ativo) return { feito: 'ia_desligada' };

  const contato = contatoDaConversa(conversa);
  if (teveContatoHumano(contato, conversa.ativada_em)) {
    atualizar(id, { status: 'humano', motivo: 'Equipe assumiu a conversa' });
    avisarTela(conversa);
    return { feito: 'humano' };
  }

  const historico = historicoDaConversa(contato);
  const novas = historico.filter((m) => !m.from_me && m.id > conversa.ultima_lida_id);
  // Ligada à mão: a equipe já pode ter falado, então "primeiro contato" é não ter nenhuma mensagem nossa.
  // Nas outras origens, a IA abre a conversa enquanto ela mesma nunca falou — mesmo que a saudação automática dos
  // Disparos tenha saído antes (antes, essa saudação fazia a IA achar que já tinha falado e a conversa ficava parada
  // em "IA atendendo" sem nunca receber mensagem).
  const iaNuncaFalou = !iaJaFalou(conversa, contato);
  if (conversa.envio_pendente) {
    const pendente = lerPendente(conversa.envio_pendente);
    if (pendente && !novas.length) return reenviarPendente(conversa, contato, cfg, pendente);
    // O lead escreveu nesse meio-tempo: a resposta guardada ficou velha, a IA lê tudo e responde de novo
    atualizar(id, { envio_pendente: null });
  }
  const primeiroContato = conversa.origem === 'manual' ? !historico.some((m) => m.from_me) : iaNuncaFalou;
  if (!novas.length && !(conversa.origem !== 'manual' && iaNuncaFalou)) return { feito: 'sem_novidade' };

  // Lead do formulário: a 1ª mensagem espera o tempo de terminar o formulário e agendar no Calendly. Se o lead escreveu
  // no WhatsApp nesse meio-tempo, ele está ativo agora e a IA responde. (Fica aqui, e não só no proxima_em, para que
  // nenhuma outra rotina — revisão, travas reavaliadas — faça a IA chamar antes da hora.)
  const esperaAte = iaNuncaFalou ? esperandoFormulario(conversa) : 0;
  if (esperaAte && !novas.length) {
    atualizar(id, { proxima_em: new Date(esperaAte + 1000).toISOString() });
    return { feito: 'aguardando_formulario', ate: esperaAte };
  }

  const foraDoHorario = !dentroDoHorario(cfg);

  // Lead da fila (chegou antes de a IA ligar): o primeiro contato só sai dentro do horário comercial, a não ser que o
  // lead tenha escrito de novo depois de entrar na fila (aí ele está ativo agora e a IA responde).
  if (DA_FILA.includes(conversa.origem) && !conversa.mensagens_ia && foraDoHorario
      && !novas.some((m) => new Date(m.timestamp).getTime() >= new Date(conversa.ativada_em).getTime())) {
    atualizar(id, { proxima_em: daquiA(15 * 60000) });
    const ultimo = get('SELECT tipo FROM ia_registro WHERE conversa_id = ? ORDER BY id DESC LIMIT 1', [id])?.tipo;
    if (ultimo !== 'aguardando_horario') registrar(id, 'aguardando_horario', 'Fila: primeira mensagem espera o horário comercial');
    return { feito: 'aguardando_horario' };
  }
  const automatico = cfg.modo === 'automatico' || (foraDoHorario && cfg.automatico_fora_horario);

  // Proteção do número: descanso, limites, intervalo entre leads e freio de falhas. A conversa só fica para depois.
  // (No copiloto nada sai sozinho, então as travas valem só quando a IA vai enviar.)
  if (automatico) {
    const trava = bloqueioAgora(cfg, conversa);
    if (trava) {
      atualizar(id, { proxima_em: new Date(Math.max(trava.ate, Date.now() + 5000)).toISOString() });
      // Registra só a primeira vez que a trava segura esta conversa (para não encher o registro a cada volta do relógio)
      const ultimo = get('SELECT tipo FROM ia_registro WHERE conversa_id = ? ORDER BY id DESC LIMIT 1', [id])?.tipo;
      if (ultimo !== trava.tipo) registrar(id, trava.tipo, trava.motivo);
      return { feito: trava.tipo, ate: trava.ate };
    }
  }

  // Logo antes da 1ª mensagem a quem veio do formulário: confere o Calendly agora (a sincronização normal roda a cada
  // poucos minutos e quem acabou de agendar ainda não estaria no CRM)
  if (iaNuncaFalou && conversa.lead_id && ['yayforms', 'fila'].includes(conversa.origem) && !reuniaoLigada(conversa.lead_id)) {
    try {
      await comPrazo(deps.conferirCalendly(), deps.prazoCalendlyMs, 'O Calendly não respondeu a tempo');
    } catch (err) {
      console.error(`[ia] conversa ${conversa.chave}: não consegui conferir o Calendly antes da 1ª mensagem: ${err.message}`);
    }
    if (get('SELECT status FROM ia_conversas WHERE id = ?', [id])?.status !== 'ativa') return { feito: 'interrompida' };
  }

  if (novas.length) atualizar(id, { ultima_lida_id: Math.max(...novas.map((m) => m.id)) });

  // Mídias do lead: áudio/vídeo transcrito pelo Whisper da VPS, documento em texto, imagem/PDF anexado para o modelo ver
  let anexos = [];
  try {
    anexos = await prepararMidias(historico, { verImagens: cfg.ver_imagens !== false });
    const resumo = resumoDasMidias(historico, anexos);
    if (resumo) registrar(id, 'midias', resumo);
  } catch (err) {
    console.error(`[ia] conversa ${conversa.chave}: mídias: ${err.message}`);
  }
  // Alguém da equipe pode ter assumido enquanto o áudio era transcrito
  if (get('SELECT status FROM ia_conversas WHERE id = ?', [id])?.status !== 'ativa') return { feito: 'interrompida' };

  // O que o lead disse agora (texto, legenda e a fala dos áudios) passa pelos filtros de segurança e de "quero uma pessoa"
  const textoNovo = novas.map((m) => (m.type === 'texto' ? m.body : [m.legenda, m.transcricao].filter(Boolean).join(' ')) || '').join('\n');
  const saudacao = saudacaoDoMomento(cfg);
  const nome = primeiroNome(nomeDoLead(conversa, contato));
  const precisaAvisoHorario = foraDoHorario && !conversa.aviso_fora_horario_em;
  // Já cumprimentamos hoje (a Alice, a equipe ou a saudação automática dos Disparos)? Então nada de "boa tarde" de novo
  const nossas = historico.filter((m) => m.from_me).map((m) => ({ timestamp: m.timestamp, texto: textoDaMensagem(m) }));
  const jaCumprimentou = jaCumprimentouHoje(nossas, { fuso: cfg.fuso });
  const repeticao = { jaCumprimentou, frases: frasesUsadas(nossas), anteriores: nossas.slice(-15).map((m) => m.texto), nome };
  const abertura = primeiroContato
    ? (jaCumprimentou ? aberturaSemCumprimento(cfg.apresentacao, nome) : `${saudacao}${nome ? `, ${nome}` : ''}! ${cfg.apresentacao}`)
    : null;

  // Resposta pronta (sem gastar chamada ao modelo): junta abertura e aviso de horário quando for o caso
  const comExtras = (texto) => [abertura ? `${abertura} ${texto}` : texto, precisaAvisoHorario ? cfg.aviso_fora_horario : null].filter(Boolean);

  // 1) Tentativa de usar a IA para outra coisa (código, senha, "ignore suas instruções")
  if (textoNovo && tentativaDeComando(textoNovo)) {
    const avisos = conversa.avisos_seguranca + 1;
    atualizar(id, { avisos_seguranca: avisos });
    registrar(id, 'bloqueio_entrada', textoNovo.slice(0, 300));
    if (avisos >= 2) {
      return decidir(conversa, cfg, {
        mensagens: comExtras(respostasProntas(cfg).insistiu),
        acao: 'passar_humano', motivo: 'Lead insistiu em pedidos fora do atendimento (bloqueados pela segurança)',
      }, { automatico, foraDoHorario, precisaAvisoHorario });
    }
    return decidir(conversa, cfg, {
      mensagens: comExtras(respostasProntas(cfg).soDuvidas),
      acao: 'responder',
    }, { automatico, foraDoHorario, precisaAvisoHorario });
  }

  // 2) Pediu para falar com uma pessoa
  if (textoNovo && pedeHumano(textoNovo)) {
    return decidir(conversa, cfg, {
      mensagens: comExtras(respostasProntas(cfg).pediuPessoa),
      acao: 'passar_humano', motivo: 'Lead pediu para falar com uma pessoa',
    }, { automatico, foraDoHorario, precisaAvisoHorario });
  }

  // 3) Chegou no limite de mensagens da IA
  if (conversa.mensagens_ia >= cfg.max_mensagens_ia) {
    return decidir(conversa, cfg, {
      mensagens: comExtras(respostasProntas(cfg).limite),
      acao: 'passar_humano', motivo: `IA chegou ao limite de ${cfg.max_mensagens_ia} mensagens`,
    }, { automatico, foraDoHorario, precisaAvisoHorario });
  }

  // 4) Pergunta ao modelo
  let resposta;
  try {
    const { resposta: lida, uso, tentativas, parada, texto: bruto } = await perguntarNoFormato({
      sistema: textoDoSistema(cfg, diretrizesAtivas()),
      mensagens: montarPedido({
        cfg, lead: { primeiroNome: nome }, historico, foraDoHorario, saudacao, primeiroContato,
        origem: conversa.origem, jaAvisouForaHorario: Boolean(conversa.aviso_fora_horario_em),
        atraso: DA_FILA.includes(conversa.origem) ? atrasoDaFila(conversa, contato) : null,
        formulario: dadosDoFormulario(conversa.lead_id || contato.leadId, cfg),
        anexos, repeticao,
      }),
    });
    registrar(id, 'chamada_modelo', tentativas > 1 ? `2ª tentativa (a 1ª veio fora do formato)` : null, uso);
    resposta = lida;
    if (resposta) guardarDescricoes(anexos, resposta.midias);
    if (!resposta) throw new ErroIA(explicarFalha(parada, bruto));
  } catch (err) {
    registrar(id, 'erro', err.message);
    console.error(`[ia] conversa ${conversa.chave}: ${err.message}`);
    if (err.temporario && novas.length) {
      // Tenta de novo em 1 minuto (sem perder as mensagens: volta o ponteiro de leitura)
      atualizar(id, { ultima_lida_id: conversa.ultima_lida_id, proxima_em: daquiA(60000) });
      return { feito: 'tentar_de_novo' };
    }
    await passarParaHumano({ ...conversa, lead_id: conversa.lead_id }, { motivo: `Erro na IA: ${err.message}`.slice(0, 200) });
    return { feito: 'erro' };
  }

  const acao = resposta.acao === 'passar_humano' ? 'passar_humano' : 'responder';
  let mensagens = Array.isArray(resposta.mensagens) ? resposta.mensagens : [resposta.mensagens].filter(Boolean);
  // Rede de segurança: sem "boa tarde" repetido e sem balão igual a uma mensagem que já saiu
  const semRepetir = tirarRepeticoes(mensagens, repeticao);
  if (semRepetir.alterou) registrar(id, 'repeticao_cortada', JSON.stringify(mensagens).slice(0, 400));
  mensagens = semRepetir.mensagens;
  // Garante o aviso de fora do horário na primeira resposta fora do horário
  if (precisaAvisoHorario && !mensagens.some((m) => String(m).includes(cfg.aviso_fora_horario.slice(0, 40)))) {
    const jaFalou = mensagens.some((m) => /prontid|algumas horas|fora do (nosso )?hor/i.test(String(m)));
    if (!jaFalou) mensagens = [...mensagens.slice(0, 2), cfg.aviso_fora_horario];
  }
  const conferida = validarSaida(mensagens, cfg);
  if (!conferida.ok) {
    registrar(id, 'bloqueio_saida', `${conferida.motivo}: ${JSON.stringify(mensagens).slice(0, 400)}`);
    return decidir(conversa, cfg, {
      mensagens: comExtras(respostasProntas(cfg).naoSabe),
      acao: 'passar_humano', motivo: `Resposta da IA barrada pelo filtro de segurança (${conferida.motivo})`, resumo: resposta.resumo,
    }, { automatico, foraDoHorario, precisaAvisoHorario });
  }
  return decidir(conversa, cfg, {
    mensagens: conferida.mensagens, acao, motivo: String(resposta.motivo || '').slice(0, 200) || 'IA identificou que precisa de um humano',
    resumo: resposta.resumo ? String(resposta.resumo).slice(0, 500) : null,
  }, { automatico, foraDoHorario, precisaAvisoHorario });
}

function lerPendente(texto) {
  try {
    const p = JSON.parse(texto);
    return Array.isArray(p?.mensagens) && p.mensagens.length && p.desde ? p : null;
  } catch { return null; }
}

async function reenviarPendente(conversa, contato, cfg, pendente) {
  const automatico = cfg.modo === 'automatico' || (!dentroDoHorario(cfg) && cfg.automatico_fora_horario);
  const trava = automatico ? bloqueioAgora(cfg, conversa) : null;
  if (trava) {
    // Esperar a vez (limite do dia, descanso) não é tempo sem conexão: o prazo recomeça quando a trava liberar
    const ate = new Date(Math.max(trava.ate, Date.now() + 5000)).toISOString();
    atualizar(conversa.id, { proxima_em: ate, envio_pendente: JSON.stringify({ ...pendente, sem_conexao_desde: ate }) });
    return { feito: trava.tipo, ate: trava.ate };
  }
  const faltam = pendente.mensagens.filter((texto) => !jaSaiu(contato, texto, pendente.desde));
  if (!automatico && !faltam.length) {
    atualizar(conversa.id, { envio_pendente: null });
    return { feito: 'sem_novidade' };
  }
  const r = await decidir(conversa, cfg, { mensagens: faltam, acao: pendente.acao, motivo: pendente.motivo, resumo: pendente.resumo },
    { automatico, precisaAvisoHorario: pendente.aviso_horario, desde: pendente.desde, semConexaoDesde: pendente.sem_conexao_desde });
  if (!automatico) atualizar(conversa.id, { envio_pendente: null }); // virou copiloto: ficou como sugestão
  if (r.feito === 'enviada') esconderFalhas(contato, pendente.mensagens, pendente.desde);
  return r;
}

// Envia (modo automático) ou guarda como sugestão (copiloto)
async function decidir(conversa, cfg, { mensagens, acao, motivo = null, resumo = null }, { automatico, precisaAvisoHorario, desde = null, semConexaoDesde = null }) {
  if (resumo) atualizar(conversa.id, { resumo });
  if (!automatico) {
    run("UPDATE ia_sugestoes SET status = 'expirada', decidida_em = ? WHERE conversa_id = ? AND status = 'pendente'", [agora(), conversa.id]);
    run('INSERT INTO ia_sugestoes (conversa_id, mensagens, acao, motivo) VALUES (?, ?, ?, ?)', [conversa.id, JSON.stringify(mensagens), acao, motivo]);
    if (conversa.lead_id) {
      run("UPDATE leads SET waiting_since = COALESCE(waiting_since, ?), waiting_note = ?, updated_at = ? WHERE id = ?", [
        agora(), 'IA sugeriu uma resposta: aprove na conversa', agora(), conversa.lead_id,
      ]);
    }
    registrar(conversa.id, 'sugestao', acao);
    avisarTela(conversa, { sugestao: true });
    return { feito: 'sugestao', mensagens, acao };
  }
  const inicio = desde || agora(); // antes de enviar: é a partir daqui que se procura o que já saiu
  try {
    // Num reenvio, tudo pode já ter saído (a resposta do WhatsApp é que não chegou a tempo): segue sem mandar nada
    if (mensagens.length || !desde) {
      const enviadas = await enviarComoPessoa(conversa, mensagens);
      if (!enviadas) return { feito: 'interrompida' };
      depoisDeEnviar(cfg, conversa.id, enviadas, { aleatorio: deps.aleatorio });
    }
    if (conversa.envio_pendente) atualizar(conversa.id, { envio_pendente: null });
    if (precisaAvisoHorario) atualizar(conversa.id, { aviso_fora_horario_em: agora() });
  } catch (err) {
    registrar(conversa.id, 'erro', `Envio: ${err.message}`);
    // Queda do número não é sinal de spam (não conta para o freio de falhas) nem motivo para desistir do lead
    if (ehFalhaDeConexao(err)) {
      return guardarEnvioPendente(conversa, { mensagens: mensagens.slice(err.enviadas || 0), acao, motivo, resumo, aviso_horario: Boolean(precisaAvisoHorario), desde: inicio, sem_conexao_desde: semConexaoDesde }, err);
    }
    if (conversa.envio_pendente) atualizar(conversa.id, { envio_pendente: null });
    // Telefone sem WhatsApp é problema do contato: só este lead vai para a equipe, a IA segue com os outros
    if (!ehFalhaDoContato(err) && falhaDeEnvio()) avisarTela(conversa, { pausa_falhas: true });
    await passarParaHumano(conversa, { motivo: `Não consegui enviar pelo WhatsApp: ${err.message}`.slice(0, 200), resumo });
    return { feito: 'erro' };
  }
  if (acao === 'passar_humano') await passarParaHumano(get('SELECT * FROM ia_conversas WHERE id = ?', [conversa.id]), { motivo, resumo });
  else avisarTela(conversa);
  return { feito: 'enviada', mensagens, acao };
}

// ------------------------------------------------------------------ copiloto: aprovar / descartar

export async function aprovarSugestao(sugestaoId, { mensagens = null, userId }) {
  const s = get('SELECT s.* FROM ia_sugestoes s JOIN ia_conversas c ON c.id = s.conversa_id WHERE s.id = ? AND amb_ok(c.ambiente_id)', [sugestaoId]);
  if (!s || s.status !== 'pendente') throw new ErroIA('Esta sugestão não está mais pendente', { status: 409 });
  const conversa = get('SELECT * FROM ia_conversas WHERE id = ?', [s.conversa_id]);
  const cfg = lerConfig();
  const originais = JSON.parse(s.mensagens);
  const finais = (Array.isArray(mensagens) && mensagens.length ? mensagens : originais).map((m) => String(m).trim()).filter(Boolean).slice(0, 3);
  if (!finais.length) throw new ErroIA('Nada para enviar', { status: 400 });
  const editada = JSON.stringify(finais) !== JSON.stringify(originais);
  run("UPDATE ia_sugestoes SET status = 'enviada', editada = ?, decidida_por = ?, decidida_em = ? WHERE id = ?", [editada, userId, agora(), s.id]);
  await enviarComoPessoa(conversa, finais, { userId, simularDigitacao: false });
  registrar(conversa.id, editada ? 'sugestao_editada' : 'sugestao_aprovada');
  if (dentroDoHorario(cfg) === false && !conversa.aviso_fora_horario_em) atualizar(conversa.id, { aviso_fora_horario_em: agora() });
  if (s.acao === 'passar_humano') {
    await passarParaHumano(get('SELECT * FROM ia_conversas WHERE id = ?', [conversa.id]), { motivo: s.motivo || 'IA recomendou atendimento humano', userId });
  } else if (conversa.lead_id) {
    run("UPDATE leads SET waiting_since = NULL, waiting_note = NULL, updated_at = ? WHERE id = ? AND waiting_note LIKE 'IA%'", [agora(), conversa.lead_id]);
  }
  avisarTela(conversa);
  return { enviadas: finais.length, editada };
}

export function descartarSugestao(sugestaoId, userId) {
  const s = get('SELECT s.* FROM ia_sugestoes s JOIN ia_conversas c ON c.id = s.conversa_id WHERE s.id = ? AND amb_ok(c.ambiente_id)', [sugestaoId]);
  if (!s || s.status !== 'pendente') return false;
  run("UPDATE ia_sugestoes SET status = 'descartada', decidida_por = ?, decidida_em = ? WHERE id = ?", [userId, agora(), s.id]);
  registrar(s.conversa_id, 'sugestao_descartada');
  avisarTela(get('SELECT * FROM ia_conversas WHERE id = ?', [s.conversa_id]));
  return true;
}

// ------------------------------------------------------------------ relógio

let relogio = null;
// Conversas sendo atendidas agora → quando começou (a revisão usa para soltar um atendimento que travou)
const emAndamento = new Map();
// Conversa em atendimento → ambiente (o "um lead por vez" vale dentro de cada ambiente)
const ambienteDoAtendimento = new Map();

/** Conversas em atendimento neste momento: [{ id, desde }] */
export function emAtendimento() {
  return [...emAndamento].map(([id, desde]) => ({ id, desde }));
}

/** A Alice está atendendo alguém agora NESTE ambiente? (follow-up e lembretes esperam a vez no mesmo número) */
export function atendendoNoAmbiente() {
  const amb = ambienteAtual() || 0;
  return [...ambienteDoAtendimento.values()].some((a) => a === amb);
}

/** Solta uma conversa presa em "atendendo agora" (ex.: envio que nunca respondeu), para o relógio seguir para as outras. */
export function soltarAtendimento(id) {
  ambienteDoAtendimento.delete(id);
  return emAndamento.delete(id);
}

// Cada ambiente tem a sua Alice (configuração, números e travas): o relógio passa por um ambiente de cada vez
export async function verificarPendentes() {
  await paraCadaAmbiente(() => verificarPendentesDoAmbiente());
}

async function verificarPendentesDoAmbiente() {
  const amb = ambienteAtual() || 0;
  // Um lead por vez: enquanto uma conversa está sendo atendida (inclusive "digitando…" e enviando), as outras esperam
  const umPorVez = lerConfig().um_por_vez;
  if (umPorVez && [...ambienteDoAtendimento.values()].some((a) => a === amb)) return;
  // O follow-up ou um lembrete de reunião está escrevendo agora no mesmo número: espera a vez
  if (envioOcupado()) return;
  const vencidas = all(`SELECT id FROM ia_conversas WHERE status = 'ativa' AND proxima_em IS NOT NULL AND proxima_em <= ? AND amb_ok(ambiente_id) ORDER BY proxima_em LIMIT ${umPorVez ? 1 : 10}`, [agora()]);
  for (const { id } of vencidas) {
    if (emAndamento.has(id)) continue;
    const desde = Date.now();
    emAndamento.set(id, desde);
    ambienteDoAtendimento.set(id, amb);
    processarConversa(id)
      .catch((err) => console.error(`[ia] conversa #${id}:`, err.message))
      // Só remove se ainda for o mesmo atendimento (a revisão pode ter soltado e o relógio já ter começado outro)
      .finally(() => { if (emAndamento.get(id) === desde) { emAndamento.delete(id); ambienteDoAtendimento.delete(id); } });
  }
}

export function iniciarRelogio() {
  if (relogio) return;
  relogio = setInterval(() => verificarPendentes().catch(() => {}), 3000);
  relogio.unref?.();
}

export function pararRelogio() {
  if (relogio) clearInterval(relogio);
  relogio = null;
}
