// instagram.com falso para os testes do login com @ e senha: página de login, código de duas etapas e caixa do Direct vazia.
import http from 'node:http';

export const PK = '5550001';
export async function siteFalso({ senhaCerta = 'senha-certa', comCodigo = '654321' } = {}) {
  const visto = { logins: 0, uas: new Set() };
  const cookie = `sessionid=${PK}%3AAbCdEfGhIjKlMn%3A12%3AAYxyz; Path=/; HttpOnly`;
  const html = (corpo) => `<!DOCTYPE html><meta charset="utf-8"><title>Instagram</title><body style="font-family:sans-serif;padding:24px">${corpo}</body>`;
  const formLogin = (aviso = '') => html(`<h2>Instagram (falso)</h2><p>${aviso}</p><form method="post" action="/entrar"><input name="username" style="display:block;margin:8px 0;padding:10px"><input name="password" type="password" style="display:block;margin:8px 0;padding:10px"><button>Entrar</button></form>`);
  const formCodigo = html('<h2>Digite o código</h2><form method="post" action="/codigo"><input name="codigo" autofocus style="display:block;margin:8px 0;padding:10px;width:260px;height:40px"><button>Confirmar</button></form><a href="https://exemplo.invalid/">fora</a>');
  const site = http.createServer((req, res) => {
    const partes = [];
    req.on('data', (d) => partes.push(d));
    req.on('end', () => {
      const f = new URLSearchParams(Buffer.concat(partes).toString());
      const url = new URL(req.url, 'http://x');
      const ir = (para, h = {}) => { res.writeHead(302, { location: para, ...h }); res.end(); };
      const pagina = (h, extra = {}) => { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', ...extra }); res.end(h); };
      visto.uas.add(req.headers['user-agent']);
      if (url.pathname === '/accounts/login/') return pagina(formLogin(url.searchParams.get('erro') ? 'Senha incorreta' : ''));
      if (url.pathname === '/entrar') {
        visto.logins++;
        visto.usuario = f.get('username');
        if (f.get('password') !== senhaCerta) return ir('/accounts/login/?erro=1');
        return ir(comCodigo ? '/auth_platform/codeentry/' : '/', comCodigo ? {} : { 'set-cookie': cookie });
      }
      if (url.pathname === '/auth_platform/codeentry/') return pagina(formCodigo);
      if (url.pathname === '/codigo') return f.get('codigo') === comCodigo ? ir('/', { 'set-cookie': [cookie, 'csrftoken=CSRF; Path=/', 'mid=MID; Path=/'] }) : ir('/auth_platform/codeentry/');
      if (url.pathname === '/direct/inbox/') {
        visto.cookieDoMotor = req.headers.cookie;
        visto.uaDoMotor = req.headers['user-agent'];
        return pagina(`<script type="application/json">${JSON.stringify([['LSD', [], { token: 'L' }, 1], ['CurrentUserInitialData', [], { IG_USER_EIMU: '999' }, 2], ['PolarisViewer', [], { id: PK, data: { username: 'impera' } }, 3]])}</script>`);
      }
      if (url.pathname === '/api/graphql') {
        res.writeHead(200, { 'content-type': 'application/json' });
        const vazia = { threads_by_folder: { edges: [], page_info: {} } };
        return res.end(JSON.stringify({ data: { get_slide_mailbox_for_iris_subscription: vazia, fetch__SlideMailbox: vazia } }));
      }
      return pagina(html('Início'));
    });
  });
  await new Promise((r) => { site.listen(0, '127.0.0.1', r); });
  return { url: `http://127.0.0.1:${site.address().port}`, visto, fechar: () => { site.closeAllConnections?.(); site.close(); } };
}
