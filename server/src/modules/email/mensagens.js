// Textos dos e-mails do CRM. Regra: o código nunca vai no assunto (o assunto aparece na tela bloqueada do celular) e nenhum
// e-mail tem link ou botão — assim ninguém se acostuma a clicar, e um e-mail falso com link chama a atenção.
const escapar = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const primeiroNome = (nome) => String(nome || '').trim().split(/\s+/)[0] || 'Olá';

function pagina(paragrafos, codigo = null) {
  const p = (t) => `<p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#2b2b33">${t}</p>`;
  const [inicio, ...resto] = paragrafos;
  return `<!doctype html><html lang="pt-BR"><body style="margin:0;background:#f3f1ec;padding:28px 12px;font-family:Arial,Helvetica,sans-serif">
<table role="presentation" width="100%" style="max-width:480px;margin:0 auto;background:#fff;border-radius:14px;border-collapse:separate"><tr><td style="padding:30px 30px 18px">
<div style="font-size:15px;font-weight:bold;letter-spacing:3px;color:#8f6d1f;margin:0 0 20px">IMPERA CRM</div>
${p(inicio)}${codigo ? `<div style="margin:6px 0 20px;padding:16px;text-align:center;background:#faf6ea;border-radius:10px;font-family:Consolas,Menlo,monospace;font-size:34px;font-weight:bold;letter-spacing:9px;color:#1c1c22">${codigo}</div>` : ''}${resto.map(p).join('')}
</td></tr></table></body></html>`;
}

const montar = (assunto, paragrafos, codigo = null) => ({
  assunto,
  textoPuro: [paragrafos[0], ...(codigo ? [codigo] : []), ...paragrafos.slice(1)].join('\n\n'),
  html: pagina(paragrafos.map(escapar), codigo),
});

export const emailCodigo = (nome, codigo, minutos) => montar('Código para trocar sua senha do CRM', [
  `${primeiroNome(nome)}, este é o código para criar uma senha nova no CRM da Impera:`,
  `Ele vale por ${minutos} minutos e só funciona na tela em que o pedido foi feito.`,
  'Não passe este código para ninguém. A equipe da Impera nunca pede esse número.',
  'Se não foi você que pediu, pode ignorar: sem o código, sua senha continua a mesma.',
], codigo);

export const emailTeste = (nome) => montar('Teste do e-mail do CRM', [
  `${primeiroNome(nome)}, se você está lendo isto, o e-mail do CRM da Impera está funcionando.`,
  'A partir de agora, quem esquecer a senha recebe o código por este endereço.',
]);

const NAO_FOI = 'Se não foi você, fale agora com um administrador do CRM.';
const AVISOS = {
  senha_trocada: ['A senha do seu CRM foi trocada', 'a senha da sua conta no CRM da Impera acabou de ser trocada. Os outros aparelhos que estavam conectados saíram da conta.', NAO_FOI],
  email_trocado: ['O e-mail do seu CRM foi trocado', 'o e-mail da sua conta no CRM da Impera foi trocado. Os códigos para criar senha nova não chegam mais neste endereço.', NAO_FOI],
  '2fa_ligado': ['Dois fatores ligados no seu CRM', 'a entrada em dois fatores foi ligada na sua conta do CRM da Impera. A partir de agora, o login pede também o código do aplicativo.', NAO_FOI],
  '2fa_desligado': ['Dois fatores desligados no seu CRM', 'a entrada em dois fatores foi desligada na sua conta do CRM da Impera. O login voltou a pedir só a senha.', NAO_FOI],
  '2fa_bloqueado': ['Tentativa de entrada no seu CRM', 'alguém acertou a senha da sua conta no CRM da Impera, mas errou o código de dois fatores várias vezes. A entrada foi bloqueada por um tempo.', 'Se não foi você, troque sua senha agora: quem tentou já sabe a atual.'],
  reserva_usada: ['Código reserva usado no seu CRM', 'um dos seus códigos reserva foi usado para entrar no CRM da Impera. Ele não vale mais.', NAO_FOI],
};
export const emailAviso = (nome, tipo) => {
  const [assunto, primeiro, ...resto] = AVISOS[tipo];
  return montar(assunto, [`${primeiroNome(nome)}, ${primeiro}`, ...resto]);
};
