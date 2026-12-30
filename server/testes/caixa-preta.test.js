// Caixa-preta das quedas: o CRM lê o que o vigia anotou no crm.log e põe a causa no registro da queda.
import { prepararBanco, PASTA } from './ajuda.js';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import assert from 'node:assert/strict';

await prepararBanco();
const { run, get, exec } = await import('../src/db.js');
const logs = await import('../src/logs.js');
const { trechoDaQueda, causaProvavel, vigilancia } = await import('../src/caixaPreta.js');
const { classificar } = await import('../src/catalogoErros.js');
logs.ativarLogs();

const pasta = path.join(PASTA, 'logs');
fs.mkdirSync(pasta, { recursive: true });
const gravar = (texto, nome = 'crm.log') => fs.writeFileSync(path.join(pasta, nome), texto);
const p2 = (n) => String(n).padStart(2, '0');
const hora = (ms) => { const d = new Date(ms); return `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())} ${p2(d.getHours())}:${p2(d.getMinutes())}:${p2(d.getSeconds())}`; };
const T = Date.parse('2026-12-30T15:34:54.226Z'); // a queda de 30/12: último sinal de vida
const MIN = 60000;

function registrarQuedaDeTeste({ de = T, maquina = T + 63 * MIN, voltou = T + 64 * MIN, codigo = 'VPS_REINICIOU' } = {}) {
  exec('DELETE FROM logs_sistema');
  run("INSERT INTO logs_sistema (criado_em, ultimo_em, nivel, origem, codigo, mensagem, contexto) VALUES (?, ?, 'queda', 'servidor', ?, 'x', ?)", [
    new Date(voltou).toISOString(), new Date(voltou).toISOString(), codigo,
    JSON.stringify({ ultimo_sinal: new Date(de).toISOString(), maquina_ligou_em: new Date(maquina).toISOString() }),
  ]);
}
const queda = () => { const l = get("SELECT * FROM logs_sistema WHERE nivel = 'queda'"); return { ...l, ctx: JSON.parse(l.contexto) }; };

test('queda antiga, registrada só como "VPS reiniciada", ganha o nome certo, a causa e o trecho do log', () => {
  gravar([
    `----- ${hora(T - 33 * 60 * MIN)} iniciando versão 0.51.0 -----`,
    '[ia] última coisa que o CRM escreveu token=segredo123',
    `[vigia] ${hora(T + 20000)} o CRM parou (código 137, ficou ligado 118800 s). Religando em 3 s`,
    `----- ${hora(T + 23000)} iniciando versão 0.51.0 -----`,
    '[crm] falha ao iniciar: disk I/O error',
    `[vigia] ${hora(T + 25000)} o CRM parou (código 1, ficou ligado 1 s). Religando em 6 s`,
    `[vigia] ${hora(T + 63.5 * MIN)} ligado`,
    `----- ${hora(T + 63.5 * MIN)} iniciando versão 0.51.0 -----`,
    '',
  ].join('\n'));
  registrarQuedaDeTeste();
  logs.completarQuedas();
  const q = queda();
  assert.equal(q.codigo, 'CRM_JA_ESTAVA_FORA');
  assert.equal(q.ctx.causa, 'O CRM tentava ligar e não conseguia: disk I/O error');
  assert.match(q.detalhe, /última coisa que o CRM escreveu/);
  assert.match(q.detalhe, /código 137/);
  assert.doesNotMatch(q.detalhe, /segredo123/);
});

test('nem o vigia anotou nada: diz isso, em vez de inventar uma causa', () => {
  gravar(`----- ${hora(T - 60 * MIN)} iniciando versão 0.51.0 -----\nfim\n[vigia] ${hora(T + 63.5 * MIN)} ligado\n----- ${hora(T + 63.5 * MIN)} iniciando versão 0.51.0 -----\n`);
  registrarQuedaDeTeste();
  logs.completarQuedas();
  assert.match(queda().ctx.causa, /^Nem o vigia anotou nada/);
  assert.match(queda().detalhe, /fim/);
});

test('reinício rápido da máquina continua "VPS reiniciada"; log que não alcança o dia não muda nada', () => {
  registrarQuedaDeTeste({ maquina: T + MIN, voltou: T + 2 * MIN });
  gravar(`----- ${hora(T + 60 * 60 * MIN)} iniciando versão 0.52.0 -----\n`);
  logs.completarQuedas();
  assert.equal(queda().codigo, 'VPS_REINICIOU');
  assert.equal(queda().detalhe, null);
  // O log girou: a parte da queda está no arquivo anterior
  gravar(`----- ${hora(T - 60 * MIN)} iniciando versão 0.51.0 -----\n[vigia] ${hora(T + 5000)} desligado\n`, 'crm.log.1');
  logs.completarQuedas();
  assert.match(queda().ctx.causa, /ordem de desligar/);
  fs.rmSync(path.join(pasta, 'crm.log.1'));
});

test('causas que o vigia novo sabe dizer', () => {
  const causa = (l, texto = l) => causaProvavel({ texto, anotacoes: [l] });
  assert.match(causa('[vigia] 2026-12-30 16:35:14 o CRM parou (código 137: encerrado à força, ficou ligado 9 s; memória livre: 90 MB; disco livre: 60000 MB; programas encerrados por falta de memória: 2). Religando em 3 s'), /sem memória/);
  assert.match(causa('[vigia] 2026-12-30 16:35:14 o CRM parou (código 137: encerrado à força, ficou ligado 9 s; memória livre: 9000 MB; disco livre: 60000 MB; programas encerrados por falta de memória: 0). Religando em 3 s'), /encerrado à força/);
  assert.match(causa('[vigia] 2026-12-30 16:35:14 o sistema derrubou o serviço do CRM: oom-kill. A checagem por minuto vai religar'), /sem memória/);
  assert.match(causa('[vigia] 2026-12-30 16:35:14 o CRM não responde há ~120 s: forçando o reinício'), /travou/);
  assert.match(causa('[vigia] 2026-12-30 16:35:14 CRM estava desligado sem ninguém pedir: religando'), /vigia parou junto/);
  assert.match(causa('x', '[crm] falha ao iniciar: a porta 3100 já está em uso por outro programa'), /porta 3100/);
  assert.equal(classificar({ mensagem: '[crm] falha ao iniciar: a porta 3100 já está em uso por outro programa' }).codigo, 'PORTA_OCUPADA');
  assert.equal(classificar({ mensagem: 'Resposta 522 sem explicação do CRM', status: 522, origem: 'navegador' }).codigo, 'VPS_NAO_RESPONDEU');
  assert.equal(classificar({ mensagem: '[lembretes] lead #728 (3h): Este telefone não tem WhatsApp' }).codigo, 'WA_SEM_WHATSAPP');
  assert.equal(trechoDaQueda({ de: 0, ate: 1, pasta: '/nao/existe' }), null);
});

test('vigilância: vigia vivo, morto e checagem por minuto parada', () => {
  assert.deepEqual(vigilancia({ pasta, plataforma: 'linux' }).vigia, process.ppid === 1 ? false : null);
  gravar(String(process.pid), 'vigia.pid');
  gravar('', 'checagem.sinal');
  assert.deepEqual(vigilancia({ pasta, plataforma: 'linux' }), { vigia: true, checagem: true });
  assert.deepEqual(vigilancia({ pasta, plataforma: 'linux', agoraMs: Date.now() + 10 * MIN }), { vigia: true, checagem: false });
  assert.deepEqual(vigilancia({ pasta, plataforma: 'darwin' }), { vigia: true, checagem: null });
  gravar('99999999', 'vigia.pid');
  assert.equal(vigilancia({ pasta, plataforma: 'linux' }).vigia, false);
});
