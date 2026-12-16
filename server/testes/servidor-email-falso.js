// Servidor de e-mail falso para os testes: aceita a mensagem por STARTTLS (como a porta 587 de verdade) e guarda o texto.
// Nada sai para a internet. O certificado é feito na hora (openssl) e vale só para o processo que receber NODE_EXTRA_CA_CERTS.
import net from 'node:net';
import tls from 'node:tls';
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

export async function ligarEmailFalso(pasta, { comTls = true } = {}) {
  const chave = path.join(pasta, 'email.key');
  const certificado = path.join(pasta, 'email.crt');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-keyout', chave, '-out', certificado, '-days', '2',
    '-subj', '/CN=localhost', '-addext', 'subjectAltName=DNS:localhost'], { stdio: 'ignore' });
  const contexto = tls.createSecureContext({ key: fs.readFileSync(chave), cert: fs.readFileSync(certificado) });
  const recebidos = [];
  const semCifra = []; // o que chegou antes da criptografia (tem que ser só EHLO e STARTTLS)

  const conversar = (s, cifrado) => {
    let dados = null;
    let resto = '';
    const dizer = (t) => s.write(`${t}\r\n`);
    const aoReceber = (b) => {
      resto += b.toString('utf8');
      for (let i = resto.indexOf('\r\n'); i >= 0; i = resto.indexOf('\r\n')) {
        const linha = resto.slice(0, i);
        resto = resto.slice(i + 2);
        if (!cifrado) semCifra.push(linha);
        if (dados !== null) {
          if (linha === '.') { recebidos.push(decodificar(dados)); dados = null; dizer('250 ok'); } else dados += `${linha}\n`;
        } else if (/^EHLO/i.test(linha)) {
          dizer('250-localhost');
          if (!cifrado && comTls) dizer('250-STARTTLS');
          dizer('250 AUTH PLAIN');
        } else if (/^STARTTLS/i.test(linha)) {
          s.off('data', aoReceber);
          dizer('220 pode');
          conversar(new tls.TLSSocket(s, { isServer: true, secureContext: contexto }), true);
          return;
        } else if (/^AUTH/i.test(linha)) dizer('235 ok');
        else if (/^DATA/i.test(linha)) { dados = ''; dizer('354 manda'); } else if (/^QUIT/i.test(linha)) { dizer('221 tchau'); s.end(); } else dizer('250 ok');
      }
    };
    s.on('data', aoReceber);
    s.on('error', () => {});
  };
  const servidor = net.createServer((s) => { conversar(s, false); s.write('220 localhost\r\n'); });
  await new Promise((r) => servidor.listen(0, '127.0.0.1', r));
  return {
    porta: servidor.address().port, certificado, recebidos, semCifra,
    fechar: () => servidor.close(),
    /** Espera o próximo e-mail para o endereço (a partir do índice dado) que passe no filtro */
    async esperar(para, aPartirDe = 0, filtro = () => true, ms = 4000) {
      const fim = Date.now() + ms;
      while (Date.now() < fim) {
        const m = recebidos.slice(aPartirDe).find((x) => x.para === para && filtro(x));
        if (m) return m;
        await new Promise((r) => setTimeout(r, 25));
      }
      return null;
    },
  };
}

function decodificar(bruto) {
  const [cabecalho] = bruto.split('\n\n');
  const junto = cabecalho.replace(/\n[ \t]+/g, ' ');
  const campo = (n) => new RegExp(`^${n}: (.*)$`, 'mi').exec(junto)?.[1] || '';
  const assunto = campo('Subject').replace(/=\?UTF-8\?([QB])\?(.*?)\?=\s*/gi, (_, t, v) => (t.toUpperCase() === 'B'
    ? Buffer.from(v, 'base64').toString('utf8')
    : Buffer.from(v.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/g, (__, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8')));
  const corpo = Buffer.from(bruto.replace(/=\n/g, '').replace(/=([0-9A-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16))), 'latin1').toString('utf8');
  return { para: campo('To').replace(/[<>]/g, '').trim(), assunto, corpo, codigo: /\n(\d{6})\n/.exec(corpo)?.[1] || null };
}
