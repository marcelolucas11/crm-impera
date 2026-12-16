// Sobe o CRM de verdade (processo à parte, banco temporário) e fala com ele por HTTP, como um navegador ou um invasor fariam.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const SERVIDOR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SENHA = 'senha-forte-123';

// Porta livre dada pelo sistema (um número sorteado às vezes já está em uso, com vários testes rodando juntos)
const portaLivre = () => new Promise((resolve, reject) => {
  const s = net.createServer().once('error', reject).listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => resolve(port)); });
});

export async function subirCrm({ pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-http-')), extra = {} } = {}) {
  const porta = await portaLivre();
  const base = `http://127.0.0.1:${porta}`;
  const env = {
    ...process.env, DB_FILE: path.join(pasta, 'crm.db'), FILES_DIR: path.join(pasta, 'arquivos'), WHATSAPP_SESSOES: path.join(pasta, 'sessoes'),
    SESSION_SECRET: 'segredo-de-teste-com-mais-de-16', APP_PORT: String(porta), HOST: '127.0.0.1', WHATSAPP_ATIVO: '0', PUBLIC_URL: '', BASE_PATH: '', ...extra,
  };
  const cli = (...args) => execFileSync(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/cli.js', ...args], { cwd: SERVIDOR, env, stdio: 'pipe' }).toString();
  cli('criar-usuario', '--admin', '--nome', 'Admin', '--email', 'admin@teste.com', '--senha', SENHA);
  const saida = [];
  const processo = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', 'src/index.js'], { cwd: SERVIDOR, env, stdio: 'pipe' });
  for (const s of [processo.stdout, processo.stderr]) s.on('data', (b) => saida.push(b.toString()));
  for (let i = 0; ; i++) {
    try { if ((await fetch(`${base}/api/health`)).ok) break; } catch { /* subindo */ }
    if (i > 150) throw new Error(`o CRM de teste não subiu:\n${saida.join('')}`);
    await new Promise((r) => setTimeout(r, 100));
  }
  const comBanco = (fn) => { const db = new DatabaseSync(env.DB_FILE); db.exec('PRAGMA busy_timeout = 5000'); /* o CRM pode estar gravando */ try { return fn(db); } finally { db.close(); } };
  return {
    base, pasta, cli, comBanco, log: () => saida.join(''),
    desligar() { processo.kill('SIGKILL'); fs.rmSync(pasta, { recursive: true, force: true }); },
    /** Um navegador: guarda o cookie entre os pedidos. Cada um tem o seu IP (o limite por endereço não mistura os testes). */
    navegador() {
      let cookie = '';
      const ip = `10.${[1, 2, 3].map(() => Math.floor(Math.random() * 250)).join('.')}`;
      const pedir = async (metodo, caminho, corpo, cabecalhos = {}) => {
        const ac = new AbortController();
        const r = await fetch(`${base}/api${caminho}`, {
          method: metodo, signal: ac.signal,
          headers: { 'sec-fetch-site': 'same-origin', 'content-type': 'application/json', 'x-forwarded-for': ip, ...(cookie ? { cookie } : {}), ...cabecalhos },
          body: corpo === undefined || metodo === 'GET' ? undefined : JSON.stringify(corpo),
        });
        const novo = r.headers.get('set-cookie');
        if (novo) cookie = novo.split(';')[0];
        // Tempo real: a resposta não termina; basta saber que abriu
        if (/event-stream/.test(r.headers.get('content-type') || '')) { ac.abort(); return { status: r.status, d: null, texto: '', cookieBruto: novo }; }
        const texto = await r.text();
        let d = null;
        try { d = JSON.parse(texto); } catch { /* sem corpo */ }
        return { status: r.status, d, texto, cookieBruto: novo, cabecalhos: r.headers };
      };
      return {
        pedir,
        get: (c) => pedir('GET', c),
        post: (c, corpo = {}) => pedir('POST', c, corpo),
        entrar: (email, senha = SENHA) => pedir('POST', '/auth/login', { email, senha }),
        cookie: () => cookie,
        usarCookie: (c) => { cookie = c; },
      };
    },
  };
}
