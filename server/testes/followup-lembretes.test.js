// Follow-up da Alice SDR (11 toques, quebra quando o lead responde, travas) e lembretes de reunião (3d, 24h, 12h, 3h, 30m).
import { prepararBanco, limparBanco, criarLeadDireto } from './ajuda.js';
import test from 'node:test';
import assert from 'node:assert/strict';

process.env.ANTHROPIC_API_KEY = 'sk-ant-teste-00000000000000000000000000';
await prepararBanco();
const { run, get, all, exec } = await import('../src/db.js');
const { salvarConfig, lerConfig } = await import('../src/modules/ia/config.js');
const { definirChamadaFalsa } = await import('../src/modules/ia/cliente.js');
const fu = await import('../src/modules/ia/followup.js');
const lb = await import('../src/modules/ia/lembretes.js');
const protecao = await import('../src/modules/ia/protecao.js');
const { provaDeReuniao } = await import('../src/modules/organizador/etapas.js');
const { teveContatoHumano, contatoDaConversa } = await import('../src/modules/ia/motor.js');

const SEMPRE = Object.fromEntries([0, 1, 2, 3, 4, 5, 6].map((d) => [d, { inicio: '00:00', fim: '23:59' }]));
const TODOS_DIAS = [0, 1, 2, 3, 4, 5, 6];
const H = 3600000;
let enviadas = [];
let relogio = Date.now();
let pedidos = [];
let respostaModelo = { enviar: true, mensagens: ['Oi, Ana! Conseguiu pensar no que conversamos?'] };

const gravarEnviada = (destino, dados) => {
  enviadas.push({ destino, ...dados });
  run(`INSERT INTO wa_messages (instance_id, lead_id, chat_jid, wa_id, from_me, type, body, timestamp, extra)
       VALUES (1, ?, ?, ?, 1, 'texto', ?, ?, ?)`, [destino.leadId, `${destino.leadId}@s.whatsapp.net`, `X${Math.random()}`, dados.texto, new Date(relogio).toISOString(), JSON.stringify({ origem: dados.origem })]);
};
const comuns = {
  esperar: async () => {}, aleatorio: () => 0.5, digitando: async () => {}, numeroDisponivel: async () => 1,
  emAtendimentoAlice: async () => false, enviar: async (n, destino, dados) => gravarEnviada(destino, dados), agora: () => relogio,
};
fu.definirDependencias(comuns);
lb.definirDependencias(comuns);
definirChamadaFalsa(async (corpo) => { pedidos.push(corpo); return { texto: JSON.stringify(respostaModelo), uso: { input_tokens: 10, output_tokens: 5 } }; });

async function preparar(extraFu = {}) {
  await limparBanco();
  exec('DELETE FROM ia_followups; DELETE FROM ia_lembretes; DELETE FROM ia_registro; DELETE FROM ia_conversas; DELETE FROM wa_instances; DELETE FROM calendly_events;');
  run("INSERT INTO wa_instances (id, name) VALUES (1, 'Comercial')");
  salvarConfig({ ativo: false, horario: SEMPRE, intervalo_leads_min_seg: 0, intervalo_leads_max_seg: 0, descanso_ativo: false });
  fu.salvarConfigFollowup({ ativo: true, dias: TODOS_DIAS, janela_inicio: '00:00', janela_fim: '23:59', variacao_min: 0, intervalo_min_seg: 0, intervalo_max_seg: 0, espera_apos_equipe_horas: 0, toques: fu.PADRAO.toques, ...extraFu });
  protecao.zerarProtecao();
  fu.zerarRitmo();
  enviadas = [];
  pedidos = [];
  relogio = Date.now();
  respostaModelo = { enviar: true, mensagens: ['Oi, Ana! Conseguiu pensar no que conversamos?'] };
}
const linha = (leadId) => get('SELECT * FROM ia_followups WHERE lead_id = ? ORDER BY id DESC LIMIT 1', [leadId]);
const vencer = (leadId) => run("UPDATE ia_followups SET proximo_em = ? WHERE lead_id = ? AND status = 'ativo'", [new Date(relogio - 1000).toISOString(), leadId]);
const msgDoLead = (leadId, texto, quando = relogio) => run(
  `INSERT INTO wa_messages (instance_id, lead_id, chat_jid, wa_id, from_me, type, body, timestamp) VALUES (1, ?, ?, ?, 0, 'texto', ?, ?)`,
  [leadId, `${leadId}@s.whatsapp.net`, `L${Math.random()}`, texto, new Date(quando).toISOString()]
);

test('colocar no follow-up: 11 toques, o 1º em 24 h, contados da entrada na lista', async () => {
  await preparar();
  const leadId = await criarLeadDireto({ nome: 'Ana Souza', telefone: '5511911113001' });
  const e = fu.colocarNoFollowup(leadId);
  assert.equal(e.total, 11);
  assert.equal(e.ativo.proximo_toque, 1);
  const horas = (Date.parse(linha(leadId).proximo_em) - relogio) / H;
  assert.ok(horas > 23.9 && horas < 24.1, `1º toque em ${horas} h`);
  assert.equal(get("SELECT count(*) AS n FROM lead_events WHERE lead_id = ? AND type = 'followup_on'", [leadId]).n, 1);
});

test('toque vencido: a IA lê a conversa e envia; o próximo fica para 48 h depois da entrada', async () => {
  await preparar();
  const leadId = await criarLeadDireto({ nome: 'Ana Souza', telefone: '5511911113002' });
  msgDoLead(leadId, 'Quero anunciar minha rifa', relogio - 3 * H);
  fu.colocarNoFollowup(leadId);
  relogio += 24 * H + 60000;
  vencer(leadId);
  const r = await fu.processarFollowup(linha(leadId).id);
  assert.equal(r.feito, 'enviado');
  assert.equal(enviadas.length, 1);
  assert.equal(enviadas[0].origem, 'followup');
  // O modelo recebeu a conversa e a orientação do toque 1
  const pedido = JSON.stringify(pedidos[0]);
  assert.match(pedido, /Quero anunciar minha rifa/);
  assert.match(pedido, /TOQUE 1 de 11/);
  const l = linha(leadId);
  assert.equal(l.etapa, 1);
  const horas = (Date.parse(l.proximo_em) - Date.parse(l.base_em)) / H;
  assert.ok(horas >= 47.9 && horas <= 48.1, `2º toque em ${horas} h da entrada`);
  // Mensagem do follow-up não conta como "a equipe falou" para a Alice de primeiro contato
  assert.equal(teveContatoHumano(contatoDaConversa({ lead_id: leadId, phone: '5511911113002', jid: null })), false);
});

test('o lead respondeu: o follow-up quebra na hora (gancho) e acende "aguardando sua resposta"', async () => {
  await preparar();
  const leadId = await criarLeadDireto({ nome: 'Bia', telefone: '5511911113003' });
  fu.colocarNoFollowup(leadId);
  msgDoLead(leadId, 'Oi, ainda tenho interesse', relogio + 1000);
  fu.aoReceberMensagem({ leadId });
  assert.equal(linha(leadId).status, 'respondeu');
  assert.match(get('SELECT waiting_note FROM leads WHERE id = ?', [leadId]).waiting_note, /follow-up/);
});

test('resposta que chegou sem passar pelo gancho (WhatsApp offline): quebra antes de enviar', async () => {
  await preparar();
  const leadId = await criarLeadDireto({ nome: 'Carla', telefone: '5511911113004' });
  fu.colocarNoFollowup(leadId);
  relogio += 25 * H;
  msgDoLead(leadId, 'oi', relogio - H);
  vencer(leadId);
  const r = await fu.processarFollowup(linha(leadId).id);
  assert.equal(r.feito, 'respondeu');
  assert.equal(enviadas.length, 0);
});

test('o número caiu na hora do toque: espera ele voltar, sem contar como erro nem como envio', async () => {
  await preparar();
  const leadId = await criarLeadDireto({ nome: 'Ana Souza', telefone: '5511911113041' });
  fu.colocarNoFollowup(leadId);
  relogio += 24 * H + 60000;
  fu.definirDependencias({ enviar: async () => { throw new Error('O WhatsApp não aceitou a mensagem: Connection Closed'); } });
  for (let i = 0; i < 4; i++) {
    vencer(leadId);
    assert.equal((await fu.processarFollowup(linha(leadId).id)).feito, 'tentar_de_novo');
  }
  assert.equal(linha(leadId).status, 'ativo');
  assert.equal(linha(leadId).falhas, 0);
  assert.equal(linha(leadId).etapa, 0);
  assert.match(linha(leadId).motivo, /reconectar/);
  fu.definirDependencias({ enviar: async (n, destino, dados) => gravarEnviada(destino, dados) });
  vencer(leadId);
  assert.equal((await fu.processarFollowup(linha(leadId).id)).feito, 'enviado');
  assert.equal(enviadas.length, 1);
});

test('a IA vê que o lead pediu para parar: não envia e encerra como "pulado"', async () => {
  await preparar();
  const leadId = await criarLeadDireto({ nome: 'Dani', telefone: '5511911113005' });
  fu.colocarNoFollowup(leadId);
  respostaModelo = { enviar: false, mensagens: [], motivo: 'O lead disse que já contratou outra agência' };
  relogio += 25 * H;
  vencer(leadId);
  const r = await fu.processarFollowup(linha(leadId).id);
  assert.equal(r.feito, 'pulado');
  assert.equal(linha(leadId).status, 'pulado');
  assert.equal(enviadas.length, 0);
});

test('texto fixo no toque substitui a IA (com variáveis e versões "---")', async () => {
  await preparar();
  const toques = fu.PADRAO.toques.map((t, i) => (i === 0 ? { ...t, texto: 'Oi, {nome}! Tudo certo?\n---\nE aí, {nome}, conseguiu ver?' } : t));
  fu.salvarConfigFollowup({ toques });
  const leadId = await criarLeadDireto({ nome: 'Eva Lima', telefone: '5511911113006' });
  fu.colocarNoFollowup(leadId);
  relogio += 25 * H;
  vencer(leadId);
  await fu.processarFollowup(linha(leadId).id);
  assert.equal(pedidos.length, 0);
  assert.equal(enviadas[0].texto, 'E aí, Eva, conseguiu ver?');
});

test('travas: fora da janela não envia; limite do dia segura; intervalo entre follow-ups', async () => {
  await preparar();
  const a = await criarLeadDireto({ nome: 'Fê', telefone: '5511911113007' });
  const b = await criarLeadDireto({ nome: 'Gabi', telefone: '5511911113008' });
  fu.colocarNoFollowup(a);
  fu.colocarNoFollowup(b);
  relogio += 25 * H;
  // Janela de um só dia da semana que não é hoje
  const { momentoNoFuso } = await import('../src/modules/ia/horario.js');
  const hoje = momentoNoFuso(new Date(relogio), 'America/Sao_Paulo').dia;
  fu.salvarConfigFollowup({ dias: [(hoje + 3) % 7] });
  vencer(a);
  assert.equal((await fu.processarFollowup(linha(a).id)).feito, 'trava');
  assert.ok(Date.parse(linha(a).proximo_em) > relogio + 24 * H);
  // Volta a janela, intervalo de 2 a 3 min entre follow-ups
  fu.salvarConfigFollowup({ dias: TODOS_DIAS, intervalo_min_seg: 120, intervalo_max_seg: 180 });
  vencer(a); vencer(b);
  assert.equal((await fu.processarFollowup(linha(a).id)).feito, 'enviado');
  const rb = await fu.processarFollowup(linha(b).id);
  assert.equal(rb.feito, 'trava');
  assert.match(rb.motivo, /Intervalo/);
  // Limite de 1 por dia
  fu.salvarConfigFollowup({ max_por_dia: 1, intervalo_min_seg: 0, intervalo_max_seg: 0 });
  fu.zerarRitmo();
  run('UPDATE ia_registro SET created_at = ?', [new Date(relogio).toISOString()]); // o relógio do teste andou 25 h
  vencer(b);
  const rb2 = await fu.processarFollowup(linha(b).id);
  assert.equal(rb2.feito, 'trava');
  assert.match(rb2.motivo, /Limite de 1/);
});

test('a equipe falou com o lead: o próximo toque espera; tirar do follow-up encerra', async () => {
  await preparar({ espera_apos_equipe_horas: 24 });
  const leadId = await criarLeadDireto({ nome: 'Helô', telefone: '5511911113009' });
  fu.colocarNoFollowup(leadId);
  relogio += 23 * H;
  run(`INSERT INTO wa_messages (instance_id, lead_id, chat_jid, wa_id, from_me, type, body, timestamp) VALUES (1, ?, 'h@s.whatsapp.net', 'H1', 1, 'texto', 'Fala, Helô!', ?)`, [leadId, new Date(relogio).toISOString()]);
  fu.aoMensagemHumana({ leadId });
  assert.ok(Date.parse(linha(leadId).proximo_em) >= relogio + 24 * H - 1000);
  fu.tirarDoFollowup(leadId);
  assert.equal(linha(leadId).status, 'removido');
});

test('11º toque enviado: o follow-up termina como "concluído"', async () => {
  await preparar();
  const leadId = await criarLeadDireto({ nome: 'Iris', telefone: '5511911113010' });
  fu.colocarNoFollowup(leadId);
  run('UPDATE ia_followups SET etapa = 10 WHERE lead_id = ?', [leadId]);
  relogio += 91 * 24 * H;
  vencer(leadId);
  const r = await fu.processarFollowup(linha(leadId).id);
  assert.equal(r.toque, 11);
  assert.equal(linha(leadId).status, 'concluido');
});

// ------------------------------------------------------------------ lembretes

function reuniao({ leadId, emHoras, agendouHaHoras = 100, link = 'https://meet.google.com/abc-defg-hij', uri = `u${Math.random()}` }) {
  run(`INSERT INTO calendly_events (uri, lead_id, event_name, start_time, status, join_url, booked_at, created_at) VALUES (?, ?, 'Reunião de Pré Contratação', ?, 'active', ?, ?, ?)`, [
    uri, leadId, new Date(relogio + emHoras * H).toISOString(), link, new Date(relogio - agendouHaHoras * H).toISOString(), new Date(relogio - agendouHaHoras * H).toISOString(),
  ]);
  return uri;
}

test('lembretes: sai o de 24 h na hora certa, uma vez só, mesmo depois de a equipe ter assumido a conversa', async () => {
  await preparar();
  lb.salvarConfigLembretes({ ativo: true });
  const leadId = await criarLeadDireto({ nome: 'Bruno Estefanoi', telefone: '5511911114001' });
  run("INSERT INTO ia_conversas (chave, lead_id, status) VALUES (?, ?, 'humano')", [`l:${leadId}`, leadId]);
  msgDoLead(leadId, 'Combinado', relogio - 2 * H);
  reuniao({ leadId, emHoras: 23.9 });
  const vencidos = lb.lembretesVencidos();
  assert.equal(vencidos.length, 1);
  assert.equal(vencidos[0].marco.id, '24h');
  const r = await lb.enviarLembrete(vencidos[0]);
  assert.equal(r.feito, 'enviado');
  assert.equal(enviadas[0].origem, 'lembrete');
  assert.match(enviadas[0].texto, /Bruno/);
  assert.equal(lb.lembretesVencidos().length, 0);
  // O de 3 dias (que passou junto) não sai depois
  assert.equal(get("SELECT status FROM ia_lembretes WHERE marco = '3d'")?.status, 'pulado');
});

const msgDaEquipe = (leadId, quando = relogio, tipo = 'texto') => run(
  `INSERT INTO wa_messages (instance_id, lead_id, chat_jid, wa_id, from_me, type, body, timestamp) VALUES (1, ?, ?, ?, 1, ?, 'oi', ?)`,
  [leadId, `${leadId}@s.whatsapp.net`, `E${Math.random()}`, tipo, new Date(quando).toISOString()]
);
const MIN = 60000;

test('lembretes: no meio da conversa não sai; sai com 10 min de silêncio, de qualquer lado', async () => {
  await preparar();
  lb.salvarConfigLembretes({ ativo: true });
  const leadId = await criarLeadDireto({ nome: 'Ivo', telefone: '5511911114020' });
  reuniao({ leadId, emHoras: 2.95 }); // o de 3 h venceu há 3 min
  const tentar = async () => (await lb.enviarLembrete(lb.lembretesVencidos()[0])).feito;
  msgDoLead(leadId, 'Oi', relogio - 9 * MIN);
  assert.equal(await tentar(), 'conversa_em_andamento', 'mensagem do lead há 9 min segura');
  msgDaEquipe(leadId, relogio - 1 * MIN);
  relogio += 8 * MIN; // 9 min depois da mensagem da equipe
  assert.equal(await tentar(), 'conversa_em_andamento', 'cada mensagem nova recomeça a contagem');
  msgDaEquipe(leadId, relogio, 'chamada'); // ligação não conta
  relogio += 1 * MIN;
  assert.equal(enviadas.length, 0);
  assert.equal(await tentar(), 'enviado', '10 min de silêncio');
  assert.equal(all("SELECT * FROM ia_lembretes WHERE marco = '3h'").length, 1);
});

test('lembretes: o tempo de silêncio é configurável (1 a 60 min)', async () => {
  await preparar();
  lb.salvarConfigLembretes({ ativo: true, silencio_min: 30 });
  assert.equal(lb.lerConfigLembretes().silencio_min, 30);
  for (const errado of [0, 61, 'x']) assert.throws(() => lb.salvarConfigLembretes({ silencio_min: errado }), /silêncio/);
  const leadId = await criarLeadDireto({ nome: 'Jana', telefone: '5511911114021' });
  reuniao({ leadId, emHoras: 2.95 });
  msgDoLead(leadId, 'Oi', relogio - 20 * MIN);
  assert.equal((await lb.enviarLembrete(lb.lembretesVencidos()[0])).feito, 'conversa_em_andamento');
  lb.salvarConfigLembretes({ silencio_min: 10 });
});

test('lembretes: mensagem que chega enquanto o lembrete é digitado cancela o envio, e ele sai depois', async () => {
  await preparar();
  lb.salvarConfigLembretes({ ativo: true });
  const leadId = await criarLeadDireto({ nome: 'Kau', telefone: '5511911114022' });
  reuniao({ leadId, emHoras: 2.95 });
  let passos = 0;
  lb.definirDependencias({ esperar: async () => { passos++; if (passos === 2) msgDoLead(leadId, 'Tenho uma dúvida'); } });
  try {
    assert.equal((await lb.enviarLembrete(lb.lembretesVencidos()[0])).feito, 'conversa_em_andamento');
  } finally {
    lb.definirDependencias(comuns);
  }
  assert.equal(enviadas.length, 0);
  assert.equal(get("SELECT count(*) AS n FROM ia_lembretes WHERE marco = '3h'").n, 0, 'solta a reserva');
  relogio += 11 * MIN;
  assert.equal((await lb.enviarLembrete(lb.lembretesVencidos()[0])).feito, 'enviado');
});

test('lembretes: conversa que não para até o prazo acabar — não sai, fica o motivo certo e a ficha avisa', async () => {
  await preparar();
  lb.salvarConfigLembretes({ ativo: true });
  const leadId = await criarLeadDireto({ nome: 'Lia', telefone: '5511911114023' });
  const uri = reuniao({ leadId, emHoras: 0.49 });
  const inicio = get('SELECT start_time FROM calendly_events WHERE uri = ?', [uri]).start_time;
  for (let i = 0; i < 5; i++) { // uma mensagem a cada 5 min
    msgDaEquipe(leadId);
    assert.equal((await lb.enviarLembrete(lb.lembretesVencidos()[0])).feito, 'conversa_em_andamento');
    if (i === 0) assert.equal(lb.painelLembretes().proximas[0].marcos.find((m) => m.id === '30m').status, 'esperando');
    relogio += 5 * MIN;
  }
  assert.equal(lb.lembretesVencidos().length, 0);
  assert.equal(enviadas.length, 0);
  assert.deepEqual({ ...get("SELECT status, detalhe FROM ia_lembretes WHERE marco = '30m'") }, { status: 'pulado', detalhe: lb.CONVERSA });
  assert.equal(lb.lembreteSeguradoPelaConversa(uri, inicio), '30m');
  // Servidor fora do ar (sem conversa no prazo) continua com o motivo de antes
  const outro = await criarLeadDireto({ nome: 'Mel', telefone: '5511911114024' });
  const uri2 = reuniao({ leadId: outro, emHoras: 0.07 });
  lb.lembretesVencidos();
  assert.match(get("SELECT detalhe FROM ia_lembretes WHERE marco = '30m' AND evento_uri = ?", [uri2]).detalhe, /servidor fora do ar/);
});

test('lembretes: o de 30 min atrasado não diz "falta meia hora"', async () => {
  await preparar();
  lb.salvarConfigLembretes({ ativo: true });
  const naHora = await criarLeadDireto({ nome: 'Nina', telefone: '5511911114025' });
  reuniao({ leadId: naHora, emHoras: 0.49 });
  lb.definirDependencias({ aleatorio: () => 0 }); // 1ª versão do texto: "falta meia hora…"
  try {
    await lb.enviarLembrete(lb.lembretesVencidos()[0]);
    assert.match(enviadas[0].texto, /meia hora/);
    const atrasado = await criarLeadDireto({ nome: 'Otto', telefone: '5511911114026' });
    reuniao({ leadId: atrasado, emHoras: 0.2 }); // faltam 12 min
    await lb.enviarLembrete(lb.lembretesVencidos()[0]);
    assert.doesNotMatch(enviadas[1].texto, /meia hora/);
    assert.match(enviadas[1].texto, /\d\d:\d\d.*meet\.google\.com/s);
  } finally {
    lb.definirDependencias(comuns);
  }
});

test('lembretes: quem agendou em cima da hora só recebe os que vêm depois do agendamento', async () => {
  await preparar();
  lb.salvarConfigLembretes({ ativo: true });
  const leadId = await criarLeadDireto({ nome: 'Caio', telefone: '5511911114002' });
  reuniao({ leadId, emHoras: 2, agendouHaHoras: 0.1 });
  assert.equal(lb.lembretesVencidos().length, 0);
  relogio += 1.5 * H + 60000; // faltam ~29 min
  const v = lb.lembretesVencidos();
  assert.deepEqual(v.map((x) => x.marco.id), ['30m']);
});

test('lembretes: o link do Meet do lembrete não prova reunião feita; sem link, a frase do link sai', async () => {
  await preparar();
  lb.salvarConfigLembretes({ ativo: true });
  const leadId = await criarLeadDireto({ nome: 'Duda', telefone: '5511911114003' });
  reuniao({ leadId, emHoras: 0.45 });
  await lb.enviarLembrete(lb.lembretesVencidos()[0]);
  assert.match(enviadas[0].texto, /meet\.google\.com/);
  assert.equal(provaDeReuniao(leadId), null);

  const sem = lb.montarTexto('{nome}, falta meia hora para a nossa reunião ({hora}) 🙂 Link: {link}', {
    evento: { start_time: new Date(relogio + 0.5 * H).toISOString(), join_url: null }, lead: { name: 'Duda' }, ia: { fuso: 'America/Sao_Paulo', nome_atendente: 'Alice', empresa: 'Impera' },
  });
  assert.doesNotMatch(sem, /link/i);
  assert.match(sem, /^Duda, falta meia hora para a nossa reunião \(\d\d:\d\d\) 🙂$/);
});

test('lembretes: reunião cancelada ou no-show não recebe', async () => {
  await preparar();
  lb.salvarConfigLembretes({ ativo: true });
  const leadId = await criarLeadDireto({ nome: 'Elis', telefone: '5511911114004' });
  const uri = reuniao({ leadId, emHoras: 2.9 });
  run("UPDATE calendly_events SET status = 'canceled' WHERE uri = ?", [uri]);
  assert.equal(lb.lembretesVencidos().length, 0);
  run("UPDATE calendly_events SET status = 'active', no_show = 1 WHERE uri = ?", [uri]);
  assert.equal(lb.lembretesVencidos().length, 0);
  assert.equal(all('SELECT * FROM ia_lembretes').length, 0);
});

// ------------------------------------------------------------------ lembretes só no horário comercial

const COMERCIAL = { 1: { inicio: '07:00', fim: '18:00' }, 2: { inicio: '07:00', fim: '18:00' }, 3: { inicio: '07:00', fim: '18:00' }, 4: { inicio: '07:00', fim: '18:00' }, 5: { inicio: '07:00', fim: '18:00' }, 6: { inicio: '07:00', fim: '16:00' }, 0: null };
const hora = (ms) => new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date(ms));

test('lembretes: plano nunca cai de madrugada nem à noite (12 h antes de reunião às 15h = 3h da manhã)', () => {
  const plano = lb.planoDaReuniao({
    inicioMs: Date.parse('2026-12-02T15:00:00-03:00'), agendouMs: Date.parse('2026-11-20T10:00:00-03:00'),
    ativos: lb.MARCOS, faixas: COMERCIAL, fuso: 'America/Sao_Paulo',
  });
  assert.equal(hora(plano['12h'].em), 'qua., 07:00'); // atrasou da 3h para a abertura do horário
  assert.equal(plano['12h'].motivo, 'ajustado');
  assert.equal(hora(plano['3h'].em), 'qua., 12:00');
  assert.equal(hora(plano['24h'].em), 'ter., 15:00');
  // Reunião às 11h: "12 h antes" seria 23h — vai para o fim do expediente da véspera (não encosta no de 3 h, às 8h)
  const p2 = lb.planoDaReuniao({
    inicioMs: Date.parse('2026-12-02T11:00:00-03:00'), agendouMs: Date.parse('2026-11-20T10:00:00-03:00'),
    ativos: lb.MARCOS, faixas: COMERCIAL, fuso: 'America/Sao_Paulo',
  });
  assert.equal(hora(p2['12h'].em), 'ter., 17:55');
  assert.equal(hora(p2['3h'].em), 'qua., 08:00');
  // Reunião segunda às 8h: o de 24 h cairia no domingo (sem expediente) e é pulado; o de 30 min (7h30) sai
  const p3 = lb.planoDaReuniao({
    inicioMs: Date.parse('2026-12-07T08:00:00-03:00'), agendouMs: Date.parse('2026-11-20T10:00:00-03:00'),
    ativos: lb.MARCOS, faixas: COMERCIAL, fuso: 'America/Sao_Paulo',
  });
  assert.equal(p3['24h'].em, null);
  assert.equal(p3['24h'].motivo, 'fora_horario');
  assert.equal(hora(p3['30m'].em), 'seg., 07:30');
  for (const p of [plano, p2, p3]) {
    for (const m of Object.values(p)) {
      if (m.em === null) continue;
      const [, h] = hora(m.em).split(', ');
      assert.ok(h >= '07:00' && h < '18:00', `lembrete fora do horário: ${hora(m.em)}`);
    }
  }
});

test('lembretes: às 3h da manhã nada sai; sai na abertura do horário comercial', async () => {
  await preparar();
  salvarConfig({ horario: COMERCIAL });
  lb.salvarConfigLembretes({ ativo: true });
  const leadId = await criarLeadDireto({ nome: 'Gabi', telefone: '5511911114010' });
  relogio = Date.parse('2026-12-02T03:01:00-03:00');
  reuniao({ leadId, emHoras: 12 - 1 / 60 }); // quarta 15h
  assert.equal(lb.lembretesVencidos().length, 0);
  assert.equal(all("SELECT * FROM ia_lembretes WHERE status = 'enviado'").length, 0);
  relogio = Date.parse('2026-12-02T07:01:00-03:00');
  const v = lb.lembretesVencidos();
  assert.deepEqual(v.map((x) => x.marco.id), ['12h']);
  // Mesmo chamado direto fora do horário, o envio não sai
  relogio = Date.parse('2026-12-02T22:00:00-03:00');
  assert.equal((await lb.enviarLembrete(v[0])).feito, 'fora_horario');
  relogio = Date.parse('2026-12-02T07:02:00-03:00');
  assert.equal((await lb.enviarLembrete(v[0])).feito, 'enviado');
});

test('lembretes: horário personalizado e número na lista de bloqueio', async () => {
  await preparar();
  salvarConfig({ horario: SEMPRE });
  lb.salvarConfigLembretes({ ativo: true, horario: 'personalizado', janela_inicio: '09:00', janela_fim: '18:00', dias: [1, 2, 3, 4, 5] });
  assert.throws(() => lb.salvarConfigLembretes({ horario: 'personalizado', janela_inicio: '18:00', janela_fim: '09:00' }), /inválido/);
  const leadId = await criarLeadDireto({ nome: 'Hugo', telefone: '5511911114011' });
  relogio = Date.parse('2026-12-02T08:30:00-03:00');
  reuniao({ leadId, emHoras: 2.5 }); // 11h: "3 h antes" = 8h, fora da janela (abre às 9h) → atrasa para as 9h
  assert.equal(lb.lembretesVencidos().length, 0);
  relogio = Date.parse('2026-12-02T09:00:30-03:00');
  assert.deepEqual(lb.lembretesVencidos().map((x) => x.marco.id), ['3h']);
  relogio = Date.parse('2026-12-02T10:31:00-03:00');
  run('INSERT INTO disparo_bloqueio (phone) VALUES (?)', ['5511911114011']);
  assert.equal(lb.lembretesVencidos().length, 0);
  assert.equal(get("SELECT detalhe FROM ia_lembretes WHERE marco = '30m'")?.detalhe, 'Número na lista de bloqueio');
});

test('lembretes: telefone sem WhatsApp não é tentado de novo e não pausa a IA dos outros leads', async () => {
  await preparar();
  lb.salvarConfigLembretes({ ativo: true, horario: 'comercial' });
  const leadId = await criarLeadDireto({ nome: 'TESTE Rifas', telefone: '5511911114021' });
  reuniao({ leadId, emHoras: 23.9 });
  let tentativas = 0;
  lb.definirDependencias({ ...comuns, enviar: async () => { tentativas++; throw new Error('Este telefone não tem WhatsApp'); } });
  try {
    // A cada 20 s o relógio dos lembretes confere tudo de novo: antes, 3 voltas dessas pausavam a IA por 30 min
    for (let i = 0; i < 5; i++) { for (const v of lb.lembretesVencidos()) await lb.enviarLembrete(v); relogio += 20000; }
    assert.equal(tentativas, 1);
    const l = get("SELECT status, detalhe FROM ia_lembretes WHERE marco = '24h'");
    assert.equal(l.status, 'erro');
    assert.match(l.detalhe, /não tem WhatsApp/);
    assert.equal(lb.painelLembretes().enviados[0].detalhe, 'Este telefone não tem WhatsApp'); // a equipe vê o motivo
    assert.equal(protecao.statusProtecao(lerConfig(), relogio).pausa_falhas_ate, null);
  } finally { lb.definirDependencias(comuns); }
});

test('follow-up: telefone sem WhatsApp encerra na hora, sem insistir nem pausar a IA', async () => {
  await preparar();
  const leadId = await criarLeadDireto({ nome: 'Ivo', telefone: '5511911114022' });
  fu.colocarNoFollowup(leadId);
  vencer(leadId);
  relogio += 25 * H;
  fu.definirDependencias({ ...comuns, enviar: async () => { throw new Error('Este telefone não tem WhatsApp'); } });
  try {
    vencer(leadId);
    await fu.processarFollowup(linha(leadId).id);
    assert.equal(linha(leadId).status, 'erro');
    assert.match(linha(leadId).motivo, /não tem WhatsApp/);
    assert.equal(protecao.statusProtecao(lerConfig(), relogio).pausa_falhas_ate, null);
  } finally { fu.definirDependencias(comuns); }
});
