// Caixa-preta das quedas: quando o CRM para de repente, ele mesmo não consegue registrar o motivo. Quem viu foi o vigia
// (scripts/vigia.sh) e a checagem por minuto, que escrevem no crm.log. Ao ligar, o CRM lê o que ficou lá em volta da queda,
// deduz a causa provável e põe tudo no registro da queda (Configurações → Logs), sem ninguém precisar entrar na VPS.
import fs from 'node:fs';
import path from 'node:path';
import { RAIZ_APP } from './config.js';

export const PASTA_LOGS = process.env.CRM_PASTA_LOGS || path.resolve(RAIZ_APP, '..', 'logs'); // a variável é só para os testes
const RE_HORA = /^(?:\[vigia\]|-----) (\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d)/;
const LINHAS_ANTES = 15;
const MAX_LINHAS = 40;

// O vigia escreve a hora da máquina, sem fuso; o Node lê no mesmo fuso
const horaDaLinha = (l) => { const m = RE_HORA.exec(l); return m ? Date.parse(`${m[1]}T${m[2]}`) : null; };
const ler = (arquivo) => { try { return fs.readFileSync(arquivo, 'utf8').split('\n'); } catch { return []; } };

/**
 * O que o crm.log diz sobre o intervalo de/ate (ms): as últimas linhas antes de parar e tudo o que o vigia anotou.
 * Devolve { texto, anotacoes } ou null se o log não alcança esse período. anotacoes = linhas com hora dentro do intervalo.
 */
export function trechoDaQueda({ de, ate, pasta = PASTA_LOGS }) {
  let linhas = ler(path.join(pasta, 'crm.log'));
  const comeca = (ls) => { for (const l of ls) { const h = horaDaLinha(l); if (h) return h; } return null; };
  let primeira = comeca(linhas);
  // O log girou depois da queda (crm.log.1 é o anterior)
  if (!primeira || primeira > de) { linhas = [...ler(path.join(pasta, 'crm.log.1')), ...linhas]; primeira = comeca(linhas); }
  if (!primeira || primeira > ate) return null;

  // As horas do log têm só segundos: folga de 1 s no começo
  let inicio = -1;
  let fim = -1;
  const anotacoes = [];
  linhas.forEach((l, i) => {
    const h = horaDaLinha(l);
    if (h === null || h < de - 1000 || h > ate + 1000) return;
    if (inicio < 0) inicio = i;
    fim = i;
    anotacoes.push(l);
  });
  if (inicio < 0) return { texto: '', anotacoes };
  let trecho = linhas.slice(Math.max(0, inicio - LINHAS_ANTES), fim + 1).map((l) => l.slice(0, 300));
  if (trecho.length > MAX_LINHAS) {
    const meio = trecho.length - MAX_LINHAS;
    trecho = [...trecho.slice(0, MAX_LINHAS / 2), `… (${meio} linhas) …`, ...trecho.slice(-MAX_LINHAS / 2)];
  }
  return { texto: trecho.join('\n').trim(), anotacoes };
}

/** Causa provável, pelo que o vigia anotou (texto para a tela) */
export function causaProvavel({ texto = '', anotacoes = [] } = {}) {
  const notas = anotacoes.join('\n');
  if (/derrubou o serviço do CRM: oom-kill|encerrados por falta de memória: [1-9]/.test(notas)) return 'A máquina ficou sem memória e o sistema encerrou o CRM';
  const falhou = [...texto.matchAll(/falha ao iniciar: (.+)/g)].pop();
  if (falhou) return `O CRM tentava ligar e não conseguia: ${falhou[1].slice(0, 160)}`;
  if (/derrubou o serviço do CRM/.test(notas)) return 'O sistema da máquina derrubou o serviço do CRM';
  if (/não responde há/.test(notas)) return 'O CRM travou e o vigia forçou o reinício';
  if (/código (?:134|139)\b/.test(notas)) return 'Falha interna do Node (o programa que roda o CRM)';
  if (/código 137\b/.test(notas)) return 'O CRM foi encerrado à força (pelo sistema ou por um comando kill -9)';
  if (/atualização parou no meio/.test(notas)) return 'Uma atualização parou no meio e deixou o CRM desligado';
  if (/\] [\d-]+ [\d:]+ desligado$/m.test(notas)) return 'O vigia recebeu ordem de desligar (./parar.sh, systemctl ou reinício da máquina)';
  if (/o CRM parou \(/.test(notas)) return 'O CRM parou sozinho (veja o detalhe técnico)';
  if (/desligado sem ninguém pedir/.test(notas)) return 'O vigia parou junto com o CRM; a checagem por minuto religou os dois';
  return 'Nem o vigia anotou nada: ele parou junto com o CRM ou a máquina estava desligada';
}

/**
 * As proteções que religam o CRM estão rodando? { vigia, checagem } com true/false, ou null quando não dá para saber
 * (CRM ligado sem o vigia, como no desenvolvimento, ou fora do Linux, onde não há checagem por minuto).
 */
export function vigilancia({ pasta = PASTA_LOGS, plataforma = process.platform, agoraMs = Date.now() } = {}) {
  const pid = (() => { try { return Number(fs.readFileSync(path.join(pasta, 'vigia.pid'), 'utf8')) || null; } catch { return null; } })();
  if (!pid && process.ppid !== 1) return { vigia: null, checagem: null };
  let vigia = false;
  if (pid) { try { process.kill(pid, 0); vigia = true; } catch (err) { vigia = err.code === 'EPERM'; } }
  if (plataforma !== 'linux') return { vigia, checagem: null };
  let checagem = false;
  try { checagem = agoraMs - fs.statSync(path.join(pasta, 'checagem.sinal')).mtimeMs < 3 * 60000; } catch { /* nunca rodou */ }
  return { vigia, checagem };
}
