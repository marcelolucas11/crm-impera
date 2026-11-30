// Lembretes de reunião para a equipe (notificação antes da reunião): configuração, janelas, plano e envio.
import { prepararBanco, limparBanco } from './ajuda.js';
import test from 'node:test';
import assert from 'node:assert/strict';

await prepararBanco();
const { run, get, all, exec } = await import('../src/db.js');
const envio = await import('../src/modules/notificacoes/envio.js');
const L = await import('../src/modules/notificacoes/lembretes.js');

const MIN = 60000;
const FUSO = 'America/Sao_Paulo';
// Horários em Brasília (UTC-3)
const brt = (txt) => Date.parse(`${txt}:00-03:00`);
const etapa = () => get('SELECT id FROM stages ORDER BY position LIMIT 1').id;
let n = 0;
let agoraMs = Date.now();
L._definirDependencias({ agora: () => agoraMs });

let enviados = [];
envio._definirEnvioFalso(async (insc, corpo) => { enviados.push({ insc, aviso: JSON.parse(corpo) }); return { statusCode: 201 }; });

function lead(nome) {
  return Number(run('INSERT INTO leads (name, phone, stage_id, extra) VALUES (?, ?, ?, ?)', [nome, '5511999990000', etapa(), '{}']).lastInsertRowid);
}
function reuniao(leadId, inicioMs, { agendadaMs = inicioMs - 10 * 1440 * MIN, status = 'active', link = 'https://meet.google.com/abc-defg-hij' } = {}) {
  n++;
  const uri = `https://api.calendly.com/scheduled_events/L${n}`;
  run(`INSERT INTO calendly_events (uri, lead_id, event_name, start_time, end_time, status, booked_at, join_url, notificado_em)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  [uri, leadId, 'Pré contratação', new Date(inicioMs).toISOString(), new Date(inicioMs + 30 * MIN).toISOString(), status,
    new Date(agendadaMs).toISOString(), link, new Date(agendadaMs).toISOString()]);
  return uri;
}
function aparelho() {
  const u = Number(run('INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?)', [`U${n}`, `u${n++}@t.com`, 'x', 'admin']).lastInsertRowid);
  run('INSERT INTO push_inscricoes (user_id, endpoint, p256dh, auth, aparelho) VALUES (?, ?, ?, ?, ?)',
    [u, `https://fcm.googleapis.com/fcm/send/${n}`, 'BPx'.padEnd(87, 'a'), 'abcdefghijklmnop', 'iPhone']);
}
async function preparar() {
  await limparBanco();
  exec('DELETE FROM calendly_events; DELETE FROM push_inscricoes; DELETE FROM users; DELETE FROM push_lembretes;');
  enviados = [];
}
const ativos = (cfg) => cfg.lembretes.filter((l) => l.ativo);

test('padrão: 8 lembretes prontos, 24 h / 3 h / 30 min ligados e janela do horário comercial', async () => {
  await preparar();
  const cfg = L.lerConfigLembretesEquipe();
  assert.equal(cfg.ativo, false);
  assert.deepEqual(cfg.lembretes.map((l) => l.minutos), [10080, 4320, 1440, 720, 360, 180, 60, 30]);
  assert.deepEqual(ativos(cfg).map((l) => l.minutos), [1440, 180, 30]);
  assert.equal(cfg.janelas[0].id, 'comercial');
  assert.deepEqual(cfg.janelas[0].dias[1], { inicio: '07:00', fim: '18:00' });
  assert.equal(cfg.janelas[0].dias[0], null);
  assert.equal(cfg.lembretes.find((l) => l.minutos === 30).janela, null);
  assert.equal(cfg.lembretes.find((l) => l.minutos === 720).janela, 'comercial');
  assert.equal(L.rotuloTempo(10080), '7 dias');
  assert.equal(L.rotuloTempo(1440), '24 h');
  assert.equal(L.rotuloTempo(90), '1 h 30 min');
  assert.equal(L.rotuloTempo(30), '30 min');
});

test('criar lembrete com outro tempo, janela nova e validações', async () => {
  await preparar();
  const atual = L.lerConfigLembretesEquipe();
  const cfg = L.salvarConfigLembretesEquipe({
    ativo: true,
    lembretes: [...atual.lembretes, { minutos: 90, ativo: true, janela: 'manha' }],
    janelas: [...atual.janelas, { nome: 'Manhã', dias: { 1: { inicio: '08:00', fim: '12:00' } } }],
  });
  assert.equal(cfg.ativo, true);
  assert.deepEqual(cfg.lembretes.find((l) => l.minutos === 90), { minutos: 90, ativo: true, janela: 'manha' });
  assert.throws(() => L.salvarConfigLembretesEquipe({ lembretes: [...cfg.lembretes, { minutos: 90, ativo: true }] }), /Já existe/);
  assert.throws(() => L.salvarConfigLembretesEquipe({ lembretes: [{ minutos: 2, ativo: true }] }), /5 minutos a 30 dias/);
  assert.throws(() => L.salvarConfigLembretesEquipe({ janelas: [{ nome: 'X', dias: { 1: { inicio: '18:00', fim: '08:00' } } }] }), /horário inválido/);
  assert.throws(() => L.salvarConfigLembretesEquipe({ janelas: [{ nome: 'Vazia', dias: {} }] }), /ao menos um dia/);
  // Apagar uma janela: o lembrete que usava ela passa para "qualquer horário"; os prontos nunca somem
  const sem = L.salvarConfigLembretesEquipe({ janelas: cfg.janelas.filter((j) => j.id !== 'manha') });
  assert.equal(sem.lembretes.find((l) => l.minutos === 90).janela, null);
  const removido = L.salvarConfigLembretesEquipe({ lembretes: sem.lembretes.filter((l) => l.minutos !== 90 && l.minutos !== 720) });
  assert.equal(removido.lembretes.some((l) => l.minutos === 90), false);
  assert.equal(removido.lembretes.find((l) => l.minutos === 720).ativo, false); // pronto volta desligado
});

test('plano: lembrete fora da janela é ajustado para dentro dela, ou pulado se a opção for "não enviar"', () => {
  const janelas = L.lerConfigLembretesEquipe().janelas;
  // Reunião terça 15:00. 12 h antes = 03:00 (madrugada) → vai para a abertura do expediente (07:00)
  const inicioMs = brt('2026-12-01T15:00');
  const lembretes = [{ minutos: 720, janela: 'comercial' }, { minutos: 30, janela: null }];
  const p = L.planoDaReuniao({ inicioMs, lembretes, janelas, fuso: FUSO });
  assert.equal(p[720].em, brt('2026-12-01T07:00'));
  assert.equal(p[720].motivo, 'ajustado');
  assert.equal(p[30].em, brt('2026-12-01T14:30'));
  const pulando = L.planoDaReuniao({ inicioMs, lembretes, janelas, foraJanela: 'pular', fuso: FUSO });
  assert.equal(pulando[720].em, null);
  assert.equal(pulando[720].motivo, 'fora_janela');
  // Reunião segunda 09:00. 24 h antes = domingo 09:00 (sem expediente) → sábado no fim do expediente (16h)
  const seg = L.planoDaReuniao({ inicioMs: brt('2026-12-07T09:00'), lembretes: [{ minutos: 1440, janela: 'comercial' }], janelas, fuso: FUSO });
  assert.equal(seg[1440].em, brt('2026-12-05T15:55'));
  // Sem janela ("qualquer horário"): sai na hora certa, mesmo de madrugada
  const livre = L.planoDaReuniao({ inicioMs, lembretes: [{ minutos: 720, janela: null }], janelas, fuso: FUSO });
  assert.equal(livre[720].em, brt('2026-12-01T03:00'));
});

test('plano: quem agendou depois do momento do lembrete não recebe aquele; ajustados não encostam no seguinte', () => {
  const janelas = L.lerConfigLembretesEquipe().janelas;
  const inicioMs = brt('2026-12-02T15:00');
  const p = L.planoDaReuniao({
    inicioMs, agendouMs: inicioMs - 2 * 60 * MIN, janelas, fuso: FUSO,
    lembretes: [{ minutos: 1440, janela: null }, { minutos: 180, janela: null }, { minutos: 30, janela: null }],
  });
  assert.equal(p[1440].motivo, 'agendou_depois');
  assert.equal(p[180].motivo, 'agendou_depois');
  assert.equal(p[30].em, inicioMs - 30 * MIN);
  // Reunião 08:00: 3 h antes (05:00) só caberia às 07:00, colado no de 1 h (07:00) → não sai em dobro
  const cedo = L.planoDaReuniao({
    inicioMs: brt('2026-12-02T08:00'), janelas, fuso: FUSO,
    lembretes: [{ minutos: 180, janela: 'comercial' }, { minutos: 60, janela: null }],
  });
  assert.equal(cedo[60].em, brt('2026-12-02T07:00'));
  assert.equal(cedo[180].em, null);
});

test('envio: sai na hora, uma vez só, com título de lembrete e link; atrasados não saem depois do mais perto', async () => {
  await preparar();
  aparelho();
  aparelho();
  const base = L.lerConfigLembretesEquipe();
  L.salvarConfigLembretesEquipe({ ativo: true, lembretes: base.lembretes.map((l) => ({ ...l, janela: null })) });
  const inicioMs = brt('2026-12-03T15:00');
  const uri = reuniao(lead('Karoline'), inicioMs);
  reuniao(lead('Cancelada'), inicioMs, { status: 'canceled' });

  agoraMs = inicioMs - 24 * 60 * MIN + 10000;
  await L.verificarLembretesEquipe();
  assert.equal(enviados.length, 2); // 2 aparelhos, 1 reunião (a cancelada não)
  assert.equal(enviados[0].aviso.titulo, 'Lembrete: reunião em 24 h');
  assert.equal(enviados[0].aviso.nome, 'Karoline');
  assert.equal(enviados[0].aviso.link, 'https://meet.google.com/abc-defg-hij');
  assert.match(enviados[0].aviso.tag, /^lembrete-/);
  await L.verificarLembretesEquipe();
  assert.equal(enviados.length, 2); // não repete

  // Servidor ficou fora do ar e voltou 25 min antes: o de 3 h perdeu a vez, só o de 30 min sai
  enviados = [];
  agoraMs = inicioMs - 29 * MIN;
  await L.verificarLembretesEquipe();
  assert.equal(enviados.length, 2);
  assert.equal(enviados[0].aviso.titulo, 'Lembrete: reunião em 29 min');
  const reg = Object.fromEntries(all('SELECT minutos, status FROM push_lembretes WHERE evento_uri = ?', [uri]).map((r) => [r.minutos, r.status]));
  assert.deepEqual(reg, { 1440: 'enviado', 180: 'pulado', 30: 'enviado' });
});

test('desligado não envia; sem aparelhos fica registrado; teste mostra o tipo do lembrete', async () => {
  await preparar();
  const inicioMs = brt('2026-12-04T10:00');
  const uri = reuniao(lead('Bruno'), inicioMs);
  L.salvarConfigLembretesEquipe({ ativo: false });
  agoraMs = inicioMs - 30 * MIN;
  await L.verificarLembretesEquipe();
  assert.equal(get('SELECT count(*) AS c FROM push_lembretes').c, 0);
  L.salvarConfigLembretesEquipe({ ativo: true });
  await L.verificarLembretesEquipe();
  assert.equal(get('SELECT status FROM push_lembretes WHERE evento_uri = ?', [uri]).status, 'sem_aparelhos');
  const aviso = L.montarAvisoLembrete({ uri, minutos: 360, teste: true });
  assert.equal(aviso.titulo, 'Teste · Lembrete: reunião em 6 h');
  assert.match(aviso.tag, /^teste-/);
});

test('próximos lembretes: mostra quando cada um sai e quais foram ajustados', async () => {
  await preparar();
  agoraMs = brt('2026-11-30T10:00');
  L.salvarConfigLembretesEquipe({ ativo: true, lembretes: [{ minutos: 720, ativo: true, janela: 'comercial' }, { minutos: 30, ativo: true, janela: null }] });
  reuniao(lead('Ana'), brt('2026-12-01T15:00'));
  const r = L.proximosLembretes();
  assert.equal(r.reunioes.length, 1);
  const doze = r.reunioes[0].lembretes.find((l) => l.minutos === 720);
  assert.equal(doze.status, 'agendado');
  assert.equal(doze.ajustado, true);
  assert.equal(Date.parse(doze.em), brt('2026-12-01T07:00'));
});
