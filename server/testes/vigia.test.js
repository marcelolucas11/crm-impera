// Scripts que mantêm o CRM no ar (iniciar.sh, parar.sh, vigia.sh), numa instalação de mentira: servidor mínimo, porta livre e
// "crontab" falso (nunca mexe no da máquina). Cada caso derruba o CRM de um jeito e confere se ele volta — ou fica como está.
import fs from 'node:fs';
import os from 'node:os';
import net from 'node:net';
import path from 'node:path';
import crypto from 'node:crypto';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const RAIZ = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const tem = (c) => spawnSync('bash', ['-c', `command -v ${c}`]).status === 0;
const pular = process.platform === 'win32' || !['bash', 'curl', 'ps'].every(tem) ? 'faltam bash, curl ou ps' : false;

const BASE = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-vigia-'));
const APP = path.join(BASE, 'app');
const LOGS = path.join(BASE, 'logs');
const porta = await new Promise((r) => { const s = net.createServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => r(p)); }); });
for (const d of ['app/scripts', 'app/server/src', 'app/server/public', 'app/server/node_modules', 'node/bin', 'logs']) fs.mkdirSync(path.join(BASE, d), { recursive: true });
for (const f of ['iniciar.sh', 'parar.sh', 'scripts/_comum.sh', 'scripts/vigia.sh']) fs.cpSync(path.join(RAIZ, f), path.join(APP, f));
fs.symlinkSync(process.execPath, path.join(BASE, 'node/bin/node'));
fs.writeFileSync(path.join(BASE, 'node/bin/crontab'), '#!/bin/sh\n[ "$1" = "-l" ] && exit 1\ncat >/dev/null\n', { mode: 0o755 });
fs.writeFileSync(path.join(APP, '.env'), `APP_PORT=${porta}\n`);
fs.writeFileSync(path.join(APP, 'VERSAO'), '9.9.9\n');
fs.writeFileSync(path.join(APP, 'server/public/index.html'), 'x');
fs.writeFileSync(path.join(APP, 'server/package.json'), '{"type":"module"}');
fs.writeFileSync(path.join(APP, 'server/package-lock.json'), '{}');
fs.writeFileSync(path.join(APP, 'server/node_modules/.hash-instalado'), `${crypto.createHash('sha256').update('{}').digest('hex')}\n`);
fs.writeFileSync(path.join(APP, 'server/src/index.js'), `import http from 'node:http'; import fs from 'node:fs';
if (fs.existsSync('${BASE}/quebrado')) { console.error('[crm] falha ao iniciar: disk I/O error'); process.exit(1); }
http.createServer((q, r) => r.end('{"ok":true}')).listen(${porta}, '127.0.0.1');
process.on('SIGTERM', () => process.exit(0));`);

const env = { ...process.env, VIGIA_INTERVALO: '1', VIGIA_CARENCIA: '0', VIGIA_FALHAS: '3' };
delete env.SERVICE_RESULT;
const rodar = (script, args = [], extra = {}) => spawnSync('bash', [path.join(APP, script), ...args], { env: { ...env, ...extra }, encoding: 'utf8', timeout: 90000 });
const checagem = () => rodar('iniciar.sh', ['--automatico']);
const pid = (nome) => { try { return Number(fs.readFileSync(path.join(LOGS, `${nome}.pid`), 'utf8')) || null; } catch { return null; } };
// Processo já encerrado que ninguém recolheu ("zumbi", comum em contêiner) não conta como vivo
const vivo = (p) => { const r = spawnSync('ps', ['-p', String(p), '-o', 'stat='], { encoding: 'utf8' }).stdout.trim(); return Boolean(r) && !r.startsWith('Z'); };
const noAr = async () => { try { return (await fetch(`http://127.0.0.1:${porta}/api/health`, { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; } };
const esperar = async (fn, s = 20) => { for (let i = 0; i < s * 5; i++) { if (await fn()) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };
const log = () => fs.readFileSync(path.join(LOGS, 'crm.log'), 'utf8');
const matar = (...ps) => ps.forEach((p) => { try { process.kill(p, 'SIGKILL'); } catch { /* já saiu */ } });

after(() => { if (!pular) { rodar('parar.sh'); matar(pid('vigia'), pid('crm')); } fs.rmSync(BASE, { recursive: true, force: true }); });

test('liga; se só o CRM morre, o vigia religa e anota o motivo', { skip: pular }, async () => {
  const r = rodar('iniciar.sh');
  assert.equal(r.status, 0, r.stderr);
  const antigo = pid('crm');
  matar(antigo);
  assert.ok(await esperar(async () => pid('crm') !== antigo && await noAr()));
  assert.match(log(), /o CRM parou \(código 137: encerrado à força, ficou ligado \d+ s; memória livre: \d* MB; disco livre: \d+ MB/);
  assert.match(rodar('iniciar.sh').stdout, /já está ligado/);
});

test('CRM e vigia mortos juntos (queda de 30/12): a checagem por minuto religa', { skip: pular }, async () => {
  matar(pid('vigia'), pid('crm'));
  assert.ok(await esperar(async () => !(await noAr())));
  assert.equal(checagem().status, 0);
  assert.ok(await noAr());
  assert.ok(fs.existsSync(path.join(LOGS, 'checagem.sinal')));
});

test('só o vigia morto: a checagem reinicia os dois, sem deixar dois CRMs', { skip: pular }, async () => {
  const orfao = pid('crm');
  matar(pid('vigia'));
  checagem();
  assert.ok(await noAr());
  assert.ok(!vivo(orfao));
  assert.ok(vivo(pid('vigia')));
  assert.match(log(), /o vigia sumiu/);
});

test('o sistema derrubou o serviço por falta de memória: não conta como "de propósito" e religa', { skip: pular }, async () => {
  rodar('parar.sh', [], { SERVICE_RESULT: 'oom-kill' });
  assert.ok(!(await noAr()));
  checagem();
  assert.ok(await noAr());
  assert.match(log(), /derrubou o serviço do CRM: oom-kill/);
});

test('desligado de propósito continua desligado (inclusive por systemctl stop)', { skip: pular }, async () => {
  for (const extra of [{}, { SERVICE_RESULT: 'success' }]) {
    rodar('parar.sh', [], extra);
    checagem();
    assert.ok(!(await noAr()));
    rodar('iniciar.sh');
    assert.ok(await noAr());
  }
});

test('atualização em andamento não é atropelada; se ela morre no meio, o CRM volta', { skip: pular }, async () => {
  fs.writeFileSync(path.join(APP, 'atualizar.sh'), 'sleep 60; true\n');
  const atualizacao = spawn('bash', [path.join(APP, 'atualizar.sh')], { stdio: 'ignore' });
  rodar('parar.sh', ['--temporario', String(atualizacao.pid)]);
  checagem();
  assert.ok(!(await noAr()), 'atualização viva: a checagem espera');
  const saiu = new Promise((r) => { atualizacao.once('exit', r); });
  atualizacao.kill('SIGKILL');
  await saiu;
  checagem();
  assert.ok(await noAr());
  assert.match(log(), /a atualização parou no meio/);
});

test('duas checagens ao mesmo tempo ligam um CRM só', { skip: pular }, async () => {
  matar(pid('vigia'), pid('crm'));
  await esperar(async () => !(await noAr()));
  const antes = (log().match(/\[vigia\] [\d-]+ [\d:]+ ligado$/gm) || []).length;
  await Promise.all([1, 2, 3].map(() => new Promise((r) => { spawn('bash', [path.join(APP, 'iniciar.sh'), '--automatico'], { env, stdio: 'ignore' }).once('exit', r); })));
  assert.ok(await noAr());
  assert.equal((log().match(/\[vigia\] [\d-]+ [\d:]+ ligado$/gm) || []).length, antes + 1);
});

test('CRM que não consegue ligar: o ./iniciar.sh diz a verdade em vez de "já está ligado"', { skip: pular, timeout: 120000 }, async () => {
  fs.writeFileSync(path.join(BASE, 'quebrado'), '');
  matar(pid('crm'));
  await esperar(async () => /falha ao iniciar/.test(log()));
  const r = rodar('iniciar.sh');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /não consegue ficar no ar/);
  assert.match(r.stderr, /disk I\/O error/);
  fs.rmSync(path.join(BASE, 'quebrado'));
  assert.ok(await esperar(noAr, 70), 'volta sozinho quando o problema passa');
});
