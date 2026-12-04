// Caminho em que o CRM está aberto (vazio na raiz, "/interno" num subcaminho).
// O servidor informa isso numa <meta name="base-path"> ao entregar a página.
export const BASE = (document.querySelector('meta[name="base-path"]')?.content || '').replace(/\/+$/, '');

// Ambiente aberto nesta aba (cada aba guarda o seu: dá para ter o seu ambiente numa aba e o do Rodrigo em outra).
// Vem de ?amb= no endereço (link) ou do que a aba já usava; vai em todo pedido para o servidor (?amb=), inclusive
// imagens, áudios e o tempo real, que não mandam cabeçalho.
const CHAVE_AMBIENTE = 'crm.ambiente';
let ambiente = (() => {
  try {
    const doLink = Number(new URLSearchParams(window.location.search).get('amb'));
    if (doLink > 0) { sessionStorage.setItem(CHAVE_AMBIENTE, String(doLink)); return doLink; }
    return Number(sessionStorage.getItem(CHAVE_AMBIENTE)) || null;
  } catch { return null; }
})();

export const ambienteDaAba = () => ambiente;
export function definirAmbienteDaAba(id) {
  ambiente = Number(id) || null;
  try {
    if (ambiente) sessionStorage.setItem(CHAVE_AMBIENTE, String(ambiente));
    else sessionStorage.removeItem(CHAVE_AMBIENTE);
  } catch { /* sem armazenamento */ }
}

// Troca de ambiente: guarda a escolha, tira o ?amb= do endereço e recarrega tudo (telas, tempo real, contadores)
export function trocarAmbiente(id) {
  definirAmbienteDaAba(id);
  const url = new URL(window.location.href);
  url.searchParams.delete('amb');
  window.history.replaceState(null, '', url.toString());
  window.location.reload();
}

// Monta o endereço de algo do servidor: rota('/api/leads') → '/interno/api/leads?amb=3'
export const rota = (caminho) => {
  const url = `${BASE}${caminho}`;
  if (!ambiente || !caminho.startsWith('/api/')) return url;
  return `${url}${caminho.includes('?') ? '&' : '?'}amb=${ambiente}`;
};
