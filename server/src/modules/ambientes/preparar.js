// Preparação dos ambientes na subida do CRM (depois das migrações). Idempotente: rodar de novo não duplica nada.
//  - cada pessoa tem o seu ambiente;
//  - as configurações que eram únicas (IA, follow-up, lembretes, organizador, Calendly...) passam a ser do ambiente
//    principal (cópia; a linha antiga fica guardada);
//  - a chave da API da Anthropic vira a "chave global";
//  - o modelo base nasce do ambiente principal (sem o playbook);
//  - todo ambiente sem colunas no kanban recebe as do modelo;
//  - na primeira vez, grava o relatório da separação nos logs.
import { get, all, run, tx, agora } from '../../db.js';
import { lerJson } from '../../events.js';
import { ESTADOS_POR_AMBIENTE, lerEstado, salvarEstado } from '../../estado.js';
import { recarregarAmbientes, ambientePrincipal, listarAmbientes, nomeDoAmbiente } from '../../ambiente.js';
import { registrarLog } from '../../logs.js';
import { lerModelo, garantirEtapas } from './modelo.js';

const tem029 = () => Boolean(get("SELECT 1 AS ok FROM schema_migrations WHERE name = '029_ambientes.sql'"));

function garantirAmbientesDasPessoas() {
  for (const u of all('SELECT u.id, u.name FROM users u WHERE NOT EXISTS (SELECT 1 FROM ambientes a WHERE a.user_id = u.id) ORDER BY u.id')) {
    run("INSERT INTO ambientes (user_id, nome, origem) VALUES (?, ?, 'vazio')", [u.id, u.name || 'Ambiente']);
  }
  recarregarAmbientes();
  const salvo = lerEstado('ambientes');
  const p = ambientePrincipal();
  if (p && Number(salvo.principal) !== p) salvarEstado('ambientes', { principal: p });
  recarregarAmbientes();
}

// As configurações de antes (uma só para o CRM inteiro) viram as do ambiente principal
function copiarEstadosParaPrincipal(p) {
  const estado = lerEstado('ambientes');
  if (estado.estados_copiados) return [];
  const copiados = [];
  for (const nome of ESTADOS_POR_AMBIENTE) {
    const antigo = get('SELECT data FROM integration_state WHERE name = ?', [nome]);
    if (!antigo) continue;
    const destino = `${nome}@${p}`;
    if (get('SELECT 1 FROM integration_state WHERE name = ?', [destino])) continue;
    run('INSERT INTO integration_state (name, data, updated_at) VALUES (?, ?, ?)', [destino, antigo.data, agora()]);
    copiados.push(nome);
  }
  // Chave da API: vira a chave global (vale para todos os ambientes que escolherem "usar a chave global")
  const ia = lerJson(get("SELECT data FROM integration_state WHERE name = 'ia'")?.data);
  if (!get("SELECT 1 FROM integration_state WHERE name = 'ia_global'")) {
    run("INSERT INTO integration_state (name, data, updated_at) VALUES ('ia_global', ?, ?)", [
      JSON.stringify({ api_key_painel: ia.api_key_painel || null, workspace_id_painel: ia.workspace_id_painel || null }), agora(),
    ]);
  }
  salvarEstado('ambientes', { estados_copiados: agora() });
  return copiados;
}

function montarRelatorio(p, copiados) {
  const temTabela = (n) => Boolean(get("SELECT 1 AS ok FROM sqlite_master WHERE type = 'table' AND name = ?", [n]));
  const numeros = all('SELECT id, name, phone, ambiente_id, ia_atende FROM wa_instances ORDER BY id').map((n) => ({
    numero: n.name, telefone: n.phone || null, ambiente: nomeDoAmbiente(n.ambiente_id), alice_atende: Boolean(n.ia_atende),
  }));
  const canceladas = temTabela('_ambientes_029_canceladas')
    ? all('SELECT tipo, count(*) AS n FROM _ambientes_029_canceladas GROUP BY tipo').reduce((o, r) => ({ ...o, [r.tipo]: r.n }), {})
    : {};
  let desligadas = 0;
  let leadsSoNoOutro = [];
  if (temTabela('_ambientes_029_ligacoes')) {
    desligadas = get('SELECT count(*) AS n FROM _ambientes_029_ligacoes').n;
    // Leads do ambiente principal que só tinham conversa num número de outro ambiente
    leadsSoNoOutro = all(
      `SELECT DISTINCT x.lead_id AS id, l.name AS nome, l.phone AS telefone FROM _ambientes_029_ligacoes x
         JOIN leads l ON l.id = x.lead_id
        WHERE NOT EXISTS (SELECT 1 FROM wa_messages m WHERE m.lead_id = x.lead_id)
        ORDER BY l.created_at DESC LIMIT 500`
    );
  }
  return {
    gerado_em: agora(),
    principal: { id: p, nome: nomeDoAmbiente(p) },
    ambientes: listarAmbientes({ incluirArquivados: true }).map((a) => a.nome),
    adms: all("SELECT name FROM users WHERE role = 'admin' AND active = 1 ORDER BY id").map((u) => u.name),
    numeros,
    configuracoes_copiadas_para_principal: copiados,
    pausadas: {
      conversas_da_alice: canceladas.ia_conversa || 0,
      followups: canceladas.followup || 0,
      campanhas_de_disparo: canceladas.disparo || 0,
    },
    mensagens_desligadas_de_leads: desligadas,
    leads_so_com_conversa_em_numero_de_outro_ambiente: leadsSoNoOutro,
  };
}

// Linhas sem ambiente gravado (de antes de haver pessoas cadastradas, ou de código antigo) já valem como do ambiente
// principal; aqui o principal passa a ficar gravado nelas (as colunas do kanban, principalmente, para o modelo base).
const TABELAS_COM_AMBIENTE = ['stages', 'leads', 'ia_diretrizes', 'ia_conversas', 'ia_registro', 'ia_followups', 'organizador_uso',
  'calendly_events', 'disparo_campanhas', 'disparo_listas', 'disparo_modelos', 'wa_instances', 'ig_perfis'];
function adotarSemDono(p) {
  for (const tabela of TABELAS_COM_AMBIENTE) {
    try { run(`UPDATE ${tabela} SET ambiente_id = ? WHERE ambiente_id IS NULL`, [p]); } catch { /* tabela sem a coluna */ }
  }
  recarregarAmbientes();
}

export function prepararAmbientes() {
  if (!tem029()) return null;
  let relatorio = null;
  tx(() => {
    garantirAmbientesDasPessoas();
    const p = ambientePrincipal();
    if (!p) return;
    const copiados = copiarEstadosParaPrincipal(p);
    adotarSemDono(p);
    lerModelo();
    if (!lerEstado('ambientes').relatorio) {
      relatorio = montarRelatorio(p, copiados);
      salvarEstado('ambientes', { relatorio });
    }
  });
  for (const a of listarAmbientes({ incluirArquivados: true })) {
    try { garantirEtapas(a.id); } catch (err) { console.error(`[ambientes] colunas do ambiente #${a.id}:`, err.message); }
  }
  if (relatorio) {
    const comAlice = relatorio.numeros.filter((n) => n.alice_atende).map((n) => n.numero);
    registrarLog({
      nivel: 'info', origem: 'servidor', codigo: 'AMBIENTES_SEPARADOS',
      mensagem: `Ambientes separados. Principal: ${relatorio.principal.nome}. Alice ligada em: ${comAlice.join(', ') || 'nenhum número'}. ` +
        `Pausados: ${relatorio.pausadas.conversas_da_alice} conversa(s) da Alice, ${relatorio.pausadas.followups} follow-up(s), ` +
        `${relatorio.pausadas.campanhas_de_disparo} campanha(s). Leads só com conversa em número de outro ambiente: ${relatorio.leads_so_com_conversa_em_numero_de_outro_ambiente.length}.`,
      detalhe: JSON.stringify(relatorio, null, 2),
    });
    console.log('[ambientes] separação concluída:', JSON.stringify({ principal: relatorio.principal, numeros: relatorio.numeros }));
  }
  return relatorio;
}
