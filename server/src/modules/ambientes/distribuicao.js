// Distribuição dos leads do Yay! Forms entre os ambientes (Administração → Distribuição de leads).
//
// Modos:
//  1) fixo        — um WhatsApp escolhido: o lead vai para o ambiente dono desse número e o 1º contato sai por ele;
//  2) rodizio     — entre os números marcados "participa do rodízio", um por vez, em ordem (pula número desconectado e
//                   ambiente arquivado). A posição fica no banco: reiniciar o CRM não volta ao começo;
//  3) onde_chamou — o lead vai para o ambiente do número que recebeu a 1ª mensagem dele. Se ele ainda não chamou
//                   ninguém, o CRM espera X minutos (o webhook fica guardado) e então usa o modo reserva (fixo ou rodízio).
// Sempre: se o telefone ou e-mail já existe como lead em algum ambiente, a resposta vai para esse lead (sem distribuir).
import { get, all } from '../../db.js';
import { lerEstado, salvarEstado } from '../../estado.js';
import { variantesTelefone, ErroHttp } from '../../util.js';
import { semAmbiente, donoDoNumero, dadosDoAmbiente, ambientePrincipal, nomeDoAmbiente } from '../../ambiente.js';

const ESTADO = 'distribuicao';
export const MODOS = ['fixo', 'rodizio', 'onde_chamou'];
const PADRAO = { modo: 'fixo', numero_id: null, reserva: 'fixo', espera_min: 10, ultimo_rodizio: null };

export function lerDistribuicao() {
  const salvo = lerEstado(ESTADO);
  return { ...PADRAO, ...salvo };
}

export function salvarDistribuicao(entrada = {}) {
  const atual = lerDistribuicao();
  const modo = MODOS.includes(entrada.modo) ? entrada.modo : atual.modo;
  const reserva = ['fixo', 'rodizio'].includes(entrada.reserva) ? entrada.reserva : atual.reserva;
  const numero = entrada.numero_id === undefined ? atual.numero_id : Number(entrada.numero_id) || null;
  if (numero && !get('SELECT 1 AS ok FROM wa_instances WHERE id = ?', [numero])) throw new ErroHttp(400, 'Número não existe');
  if ((modo === 'fixo' || (modo === 'onde_chamou' && reserva === 'fixo')) && !numero) throw new ErroHttp(400, 'Escolha o WhatsApp que recebe os leads');
  const espera = Math.min(240, Math.max(0, Math.round(Number(entrada.espera_min ?? atual.espera_min)) || 0));
  salvarEstado(ESTADO, { modo, reserva, numero_id: numero, espera_min: espera });
  return lerDistribuicao();
}

// Ambiente válido (existe e não está arquivado)
const ativo = (amb) => Boolean(amb && dadosDoAmbiente(amb) && !dadosDoAmbiente(amb).arquivado_em);

async function conectado(id) {
  try {
    const { socketConectado } = await import('../whatsapp/instancias.js');
    return Boolean(socketConectado(id));
  } catch { return false; }
}

/** Próximo número do rodízio (e já avança a posição). Devolve o id do número ou null. */
export async function proximoDoRodizio() {
  const cfg = lerDistribuicao();
  const lista = all('SELECT id, ambiente_id FROM wa_instances WHERE rodizio = 1 ORDER BY id').filter((n) => ativo(n.ambiente_id || ambientePrincipal()));
  if (!lista.length) return null;
  const ligados = [];
  for (const n of lista) if (await conectado(n.id)) ligados.push(n);
  const candidatos = ligados.length ? ligados : lista; // ninguém conectado: segue a ordem mesmo assim
  const depois = candidatos.find((n) => n.id > (Number(cfg.ultimo_rodizio) || 0)) || candidatos[0];
  salvarEstado(ESTADO, { ultimo_rodizio: depois.id });
  return depois.id;
}

/** Número que recebeu a 1ª mensagem deste telefone (ou null) */
export function numeroOndeChamou(phone) {
  const v = variantesTelefone(phone);
  if (!v.length) return null;
  const jids = v.map((t) => `${t}@s.whatsapp.net`);
  return semAmbiente(() => get(
    `SELECT m.instance_id FROM wa_messages m
      WHERE m.from_me = 0 AND m.instance_id IS NOT NULL
        AND (m.chat_jid IN (${jids.map(() => '?').join(',')})
             OR m.chat_jid IN (SELECT jid FROM wa_contacts WHERE phone IN (${v.map(() => '?').join(',')})))
      ORDER BY m.timestamp ASC, m.id ASC LIMIT 1`,
    [...jids, ...v]
  ))?.instance_id || null;
}

/** Lead que já existe (qualquer ambiente) com este telefone ou e-mail: { id, ambiente_id } do mais recente ativo */
export function leadExistenteEmQualquerAmbiente({ phone, email }) {
  const conds = [];
  const params = [];
  const v = variantesTelefone(phone);
  if (v.length) { conds.push(`phone IN (${v.map(() => '?').join(',')})`); params.push(...v); }
  if (email) { conds.push('lower(email) = ?'); params.push(String(email).toLowerCase()); }
  if (!conds.length) return null;
  const lista = semAmbiente(() => all(`SELECT id, ambiente_id FROM leads WHERE ${conds.join(' OR ')} ORDER BY created_at DESC, id DESC LIMIT 20`, params));
  return lista.find((l) => ativo(l.ambiente_id ?? ambientePrincipal())) || null;
}

async function porModo(modo, cfg) {
  if (modo === 'rodizio') {
    const n = await proximoDoRodizio();
    if (n) return { numero: n, motivo: 'rodízio' };
  }
  if (cfg.numero_id && get('SELECT 1 AS ok FROM wa_instances WHERE id = ?', [cfg.numero_id])) return { numero: cfg.numero_id, motivo: 'WhatsApp fixo' };
  return { numero: null, motivo: 'sem número configurado: ambiente principal' };
}

/**
 * Decide para qual ambiente vai a resposta do formulário.
 *  esperouMs: há quanto tempo o webhook está esperando (modo "onde chamou")
 * Devolve { ambienteId, numeroId, modo, motivo } ou { esperar: true } (modo "onde chamou", ainda dentro da espera).
 */
export async function decidirDestino({ phone, email }, { esperouMs = 0 } = {}) {
  const existente = leadExistenteEmQualquerAmbiente({ phone, email });
  if (existente) {
    const amb = existente.ambiente_id ?? ambientePrincipal();
    return { ambienteId: amb, numeroId: null, modo: 'existente', motivo: `já é lead no ambiente de ${nomeDoAmbiente(amb)}`, leadId: existente.id };
  }
  const cfg = lerDistribuicao();
  let escolha;
  if (cfg.modo === 'onde_chamou') {
    const n = phone ? numeroOndeChamou(phone) : null;
    if (n && ativo(donoDoNumero(n))) escolha = { numero: n, motivo: 'número onde o lead chamou' };
    else if (phone && esperouMs < cfg.espera_min * 60000) return { esperar: true };
    else escolha = { ...(await porModo(cfg.reserva, cfg)), motivo: `não chamou em ${cfg.espera_min} min: ${cfg.reserva === 'rodizio' ? 'rodízio' : 'WhatsApp fixo'}` };
  } else {
    escolha = await porModo(cfg.modo, cfg);
  }
  const amb = escolha.numero ? donoDoNumero(escolha.numero) : ambientePrincipal();
  return { ambienteId: ativo(amb) ? amb : ambientePrincipal(), numeroId: escolha.numero || null, modo: cfg.modo, motivo: escolha.motivo };
}
