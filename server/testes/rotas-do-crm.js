// Lista TODAS as rotas /api do CRM lendo os módulos de verdade (não uma lista escrita à mão): rota nova entra sozinha na
// varredura de segurança. Precisa ser importado depois de ajuda.js (banco temporário).
import { prepararBanco } from './ajuda.js';

const METODOS = ['get', 'post', 'put', 'patch', 'delete'];

export async function listarRotas() {
  await prepararBanco();
  const { modulos } = await import('../src/modules/index.js');
  const rotas = [];
  const doRoteador = (prefixo, roteador) => {
    for (const camada of roteador.stack || []) {
      if (camada.route) for (const m of Object.keys(camada.route.methods)) rotas.push({ metodo: m.toUpperCase(), caminho: prefixo + camada.route.path });
      else if (camada.handle?.stack) throw new Error(`Roteador dentro de roteador em ${prefixo}: ensine listarRotas() a ler`);
    }
  };
  const app = { use: (prefixo, ...resto) => { for (const r of resto) if (r?.stack) doRoteador(prefixo, r); } };
  for (const m of METODOS) app[m] = (caminho) => rotas.push({ metodo: m.toUpperCase(), caminho });
  for (const modulo of modulos) modulo.register(app);
  return rotas.filter((r) => r.caminho.startsWith('/api/')).map((r) => ({ ...r, caminho: r.caminho.replace(/\/$/, '') }));
}
