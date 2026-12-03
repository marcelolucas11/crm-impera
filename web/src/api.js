// Cliente da API. Lança erro com a mensagem do servidor; 401 avisa o app para mostrar o login.
// Sem explicação do servidor (sem internet, 502 do proxy) o erro sai com nome em português e vai para os logs.
import { rota } from './base.js';
import { coletarSensiveis } from './modoLive.js';
import { erroDaResposta, erroDeRede, avisarRespostaOk } from './erros.js';
let aoDeslogar = () => {};
export const definirAoDeslogar = (fn) => { aoDeslogar = fn; };

export async function api(caminho, { method = 'GET', body } = {}) {
  let resp;
  try {
    resp = await fetch(rota(`/api${caminho}`), {
      method,
      credentials: 'same-origin',
      headers: body ? { 'Content-Type': 'application/json' } : undefined,
      body: body ? JSON.stringify(body) : undefined,
    });
  } catch (err) {
    throw erroDeRede(err, { rota: `/api${caminho}`, metodo: method });
  }
  let dados = null;
  try { dados = await resp.json(); } catch { /* sem corpo */ }
  if (resp.status === 401 && !caminho.startsWith('/auth/login')) aoDeslogar();
  if (!resp.ok) throw erroDaResposta(resp.status, dados, { rota: `/api${caminho}`, metodo: method });
  avisarRespostaOk();
  coletarSensiveis(dados); // Modo Live: aprende os nomes/telefones dos leads para cobrir na tela
  return dados;
}
