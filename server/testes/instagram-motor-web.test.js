// Motor de verdade (motor.py + curl_cffi) contra um instagram.com falso, na própria máquina: abre a página, lê os códigos,
// busca as pastas (consulta do site e endereço antigo) e as mensagens antigas, responde, manda foto e reconhece sessão vencida, verificação e limite.
// Precisa de um Python com curl_cffi: IG_TESTE_VENV=/caminho/da/venv npm test. Sem isso, os testes são pulados.
import { prepararBanco } from './ajuda.js';
import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const VENV = process.env.IG_TESTE_VENV;
const pular = VENV ? false : 'defina IG_TESTE_VENV (Python com curl_cffi)';
const pasta = fs.mkdtempSync(path.join(os.tmpdir(), 'ig-web-'));
process.env.IG_LOGIN_DIR = pasta;

const MEU_PK = '5550001';
const COOKIE = `${MEU_PK}%3AAbCdEfGhIjKlMn%3A12%3AAYxyz`;
let modo = 'normal';
let pendentesOk = 'lista';
const vistos = [];
const agoraMs = (min = 0) => String(Date.now() - min * 60000);
const conversa = (id, pk, username, msgs, resto = {}) => ({ node: { as_ig_direct_thread: {
  id, thread_fbid: id, thread_id: `340282${id}`, is_group: false, last_activity_timestamp_ms: msgs[0].timestamp_ms, system_folder: 'INBOX',
  viewer: { interop_messaging_user_fbid: '999' }, users: [{ id: pk, pk, username, full_name: 'Fulano', profile_pic_url: null, is_verified: false }],
  slide_messages: { edges: msgs.map((node) => ({ node })), page_info: { has_next_page: false } }, ...resto } } });
const msg = (id, pk, fbid, content, min = 1) => ({ id, message_id: id, sender_fbid: fbid, sender: { igid: pk }, timestamp_ms: agoraMs(min), text_body: content.text_body || null, content });
const texto = (t) => ({ __typename: 'SlideMessageText', text_body: t });
let caixa = [];
let pendentes = [];
let geral = [];
let antigas = {}; // conversa → { cursor: { mensagens, proximo } }

const pagina = (logado) => `<!DOCTYPE html><html><script type="application/json" id="__eqmc">{"u":"/ajax/?__a=1&__comet_req=7","f":"x"}</script>
<script>var x = 1;</script><script type="application/json" data-sjs>${JSON.stringify({ require: [['ScheduledServerJS', 'handle', null, [{ __bbox: { define: [
  ['LSD', [], { token: 'LSDTOKEN' }, 323], ['DTSGInitData', [], { token: 'DTSG', async_get_token: 'z' }, 3515],
  ['SiteData', [], { haste_session: 'h', hsi: '1', __spin_r: 10, __spin_b: 'trunk', __spin_t: 5 }, 317],
  ['CurrentUserInitialData', [], { APP_ID: '936619743392459', USER_ID: '0', IG_USER_EIMU: logado ? '999' : '' }, 270],
  ['PolarisViewer', [], logado ? { id: MEU_PK, data: { id: MEU_PK, username: 'impera' } } : {}, 9000],
  ['IGDMqttWebDeviceID', [], { clientId: 'aparelho' }, 9001]] } }]]] })}</script></html>`;

const site = http.createServer((req, res) => {
  const partes = [];
  req.on('data', (d) => partes.push(d));
  req.on('end', () => {
    const corpo = Buffer.concat(partes);
    const json = (d, status = 200) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(d)); };
    const url = new URL(req.url, 'http://x');
    if (url.pathname === '/direct/inbox/') {
      vistos.push({ pagina: true, headers: req.headers });
      if (modo === 'login') { res.writeHead(302, { location: '/accounts/login/?next=/direct/inbox/' }); return res.end(); }
      if (modo === 'desafio') { res.writeHead(302, { location: '/challenge/?next=/direct/inbox/' }); return res.end(); }
      res.writeHead(200, { 'content-type': 'text/html', 'set-cookie': ['csrftoken=CSRFNOVO; Path=/', 'mid=MIDNOVO; Path=/'] });
      return res.end(pagina(modo !== 'deslogado'));
    }
    if (url.pathname === '/api/v1/direct_v2/inbox/') { vistos.push({ endereco: url.search }); return json({ status: 'ok', inbox: { threads: geral, has_older: false } }); }
    if (url.pathname === '/api/v1/direct_v2/spam_inbox/') return json({ status: 'ok', inbox: { threads: [] } });
    if (url.pathname === '/api/v1/direct_v2/pending_inbox/') {
      return pendentesOk === 'reserva' ? json({ status: 'ok', inbox: { threads: [{ thread_id: '1', thread_v2_id: '77', last_activity_at: Date.now() * 1000,
        users: [{ pk: 8081, username: 'pela.reserva', full_name: 'R' }], items: [{ item_id: '3', message_id: 'mid.r', user_id: 8081, item_type: 'text', text: 'Oi', timestamp: Date.now() * 1000 }] }] } })
        : json({ message: 'não existe', status: 'fail' }, 404);
    }
    if (url.pathname === '/api/v1/users/web_profile_info/') return json({ data: { user: url.searchParams.get('username') === 'comentou' ? { id: '7070', username: 'comentou', full_name: 'Comentou' } : null }, status: 'ok' });
    if (url.pathname.startsWith('/messenger_')) { vistos.push({ upload: url.pathname, headers: req.headers, tamanho: corpo.length }); return json({ media_id: 4242 }); }
    const f = new URLSearchParams(corpo.toString());
    const nome = f.get('fb_api_req_friendly_name');
    const v = JSON.parse(f.get('variables'));
    vistos.push({ nome, v, f, headers: req.headers });
    if (modo === 'limite') return json({ error: 1675004, errorSummary: 'Rate limit exceeded' });
    if (nome === 'PolarisDirectInboxQuery') return json({ data: { get_slide_mailbox_for_iris_subscription: { id: '999', threads_by_folder: { edges: caixa, page_info: {} }, pinned_threads_v2: [] } } });
    if (nome === 'IGDThreadListOffMsysPaginationQuery') return pendentesOk === 'lista' ? json({ data: { fetch__SlideMailbox: { threads_by_folder: { edges: v.folder === 'PENDING' ? pendentes : [] } } } }) : json({ data: null, errors: [{ message: 'field exception', code: 1 }] });
    if (nome === 'IGDThreadDetailQuery' || nome === 'IGDMessageListOffMsysQuery') {
      const p = antigas[v.thread_fbid || v.id]?.[v.after || 'inicio'];
      const t = { as_ig_direct_thread: { id: v.thread_fbid || v.id, slide_messages: { edges: (p?.mensagens || []).map((node) => ({ node })), page_info: { has_next_page: Boolean(p?.proximo), end_cursor: p?.proximo || null } } } };
      return json({ data: p ? { [nome === 'IGDThreadDetailQuery' ? 'get_slide_thread_nullable' : 'fetch__SlideThread']: t } : { x: 1 } });
    }
    if (nome === 'useIGDirectAcceptMessageRequestMutation') return json({ data: { ig_direct_accept_message_request: { id: v.thread_fbid } } });
    if (nome === 'IGDirectTextSendMutation') return json({ data: { xig_direct_text_send_with_slide_messaging_response: { id: `mid.env${vistos.length}`, message_id: 'x' } } });
    if (nome === 'IGDirectMediaSendMutation') return json({ data: { xig_direct_media_send_with_slide_messaging_response: { id: 'mid.foto' } } });
    return json({ data: null }, 200);
  });
});
await new Promise((r) => site.listen(0, '127.0.0.1', r));
process.env.IG_WEB_SITE = `http://127.0.0.1:${site.address().port}`;
process.env.IG_WEB_RUPLOAD = process.env.IG_WEB_SITE;

await prepararBanco();
const { get, all } = await import('../src/db.js');
const { salvarEstado } = await import('../src/estado.js');
const direct = await import('../src/modules/instagram/direct.js');
const login = await import('../src/modules/instagram/login/index.js');
if (VENV) {
  fs.symlinkSync(VENV, path.join(pasta, 'venv'));
  fs.writeFileSync(path.join(pasta, 'instalado.json'), JSON.stringify({ biblioteca: 'curl_cffi', versao: login.VERSAO_BIBLIOTECA }));
}
after(() => { login.pararMotor(); site.close(); site.closeAllConnections?.(); fs.rmSync(pasta, { recursive: true, force: true }); });

test('conecta com a linha de cookies, importa e grava texto, foto, áudio, story e a nossa resposta', { skip: pular }, async () => {
  caixa = [conversa('11', '9001', 'lead.um', [
    msg('mid.4', '9001', '1', texto('Quanto custa?')),
    msg('mid.3', MEU_PK, '999', texto('Oi! Tudo bem?'), 2),
    msg('mid.2', '9001', '1', { __typename: 'SlideMessageImageContent', attachments: [{ __typename: 'SlideMessagingImage', attachment_cdn_url: 'https://cdn.invalid/f.jpg' }] }, 3),
    msg('mid.1', '9001', '1', { __typename: 'SlideMessageAudiosContent', audio_attachments: [{ attachment_cdn_url: 'https://cdn.invalid/a.mp4' }] }, 4),
    msg('mid.0', '9001', '1', { __typename: 'SlideMessageXMAContent', xma: { target_url: 'https://www.instagram.com/stories/impera/1/' }, xma_text_body: 'Top!' }, 5),
    msg('mid.s', '9001', '1', { __typename: 'SlideMessageAdminText' }, 6),
  ])];
  assert.equal(await login.conectar({ cookies: `mid=MEUMID; csrftoken=MEUCSRF; sessionid=${COOKIE}; ds_user_id=${MEU_PK}` }), 1);
  assert.equal(get('SELECT username FROM ig_perfis').username, 'impera');
  assert.doesNotMatch(JSON.stringify(login.situacao(1)), /AbCdEf|MEUCSRF/);
  const p = vistos.find((x) => x.pagina);
  assert.match(p.headers.cookie, /mid=MEUMID/);
  assert.match(p.headers['user-agent'], /Chrome\//);
  for (let i = 0; i < 100 && !login.situacao(1).historico_em; i++) await new Promise((r) => setTimeout(r, 50));
  const ms = all('SELECT mid, tipo, texto, de_mim FROM ig_mensagens ORDER BY timestamp').map((m) => ({ ...m }));
  assert.deepEqual(ms.map((m) => [m.mid, m.tipo, m.de_mim]), [['mid.0', 'story_resposta', 0], ['mid.1', 'audio', 0], ['mid.2', 'imagem', 0], ['mid.3', 'texto', 1], ['mid.4', 'texto', 0]]);
  const g = vistos.find((x) => x.nome === 'PolarisDirectInboxQuery');
  assert.equal(g.f.get('fb_dtsg'), 'DTSG');
  assert.equal(g.f.get('lsd'), 'LSDTOKEN');
  assert.equal(g.f.get('__comet_req'), '7');
  assert.equal(g.headers['x-csrftoken'], 'CSRFNOVO');
  assert.equal(g.headers['upgrade-insecure-requests'], undefined);
});

test('responde texto e foto; a busca seguinte não duplica', { skip: pular }, async () => {
  const c = get('SELECT * FROM ig_conversas');
  const [enviada] = await direct.enviar(c.id, { texto: 'Olá 👋 "tudo" certo?' }, { origem: 'ia' });
  const e = vistos.filter((x) => x.nome === 'IGDirectTextSendMutation').at(-1);
  assert.equal(e.v.ig_thread_igid, '11');
  assert.equal(e.v.text.sensitive_string_value, 'Olá 👋 "tudo" certo?');
  caixa[0].node.as_ig_direct_thread.slide_messages.edges.unshift({ node: msg(enviada.mid, MEU_PK, '999', texto('Olá 👋 "tudo" certo?'), 0) });
  caixa[0].node.as_ig_direct_thread.last_activity_timestamp_ms = agoraMs(0);
  const antes = get('SELECT count(*) AS n FROM ig_mensagens').n;
  await login.sincronizar(1);
  assert.equal(get('SELECT count(*) AS n FROM ig_mensagens').n, antes);
  const foto = path.join(pasta, 'foto teste.png');
  fs.writeFileSync(foto, Buffer.alloc(1234, 1));
  await direct.enviar(c.id, { arquivo: { caminho: foto, mime: 'image/png', nome: 'foto.png' } });
  const u = vistos.find((x) => x.upload);
  assert.match(u.upload, /^\/messenger_image\//);
  assert.equal(u.tamanho, 1234);
  assert.equal(u.headers['x-csrftoken'], undefined);
  assert.equal(vistos.find((x) => x.nome === 'IGDirectMediaSendMutation').v.attachment_fbid, '4242');
});

test('solicitações: entram marcadas e responder aceita antes; se falharem, a caixa principal continua', { skip: pular }, async () => {
  pendentes = [conversa('55', '8080', 'desconhecido', [msg('mid.p', '8080', '2', texto('Vi seu anúncio'))])];
  const olharDeNovo = () => salvarEstado('instagram_login_1', { solicitacoes_em: null });
  olharDeNovo();
  await login.sincronizar(1);
  const c = get("SELECT * FROM ig_conversas WHERE thread_id = '55'");
  assert.equal(c.pasta, 'solicitacoes');
  await direct.enviar(c.id, { texto: 'Oi!' });
  const nomes = vistos.map((x) => x.nome).filter(Boolean);
  assert.deepEqual(nomes.slice(-2), ['useIGDirectAcceptMessageRequestMutation', 'IGDirectTextSendMutation']);

  pendentesOk = 'reserva';
  olharDeNovo();
  await login.sincronizar(1);
  assert.equal(get("SELECT pasta FROM ig_conversas WHERE thread_id = '77'").pasta, 'solicitacoes');

  pendentesOk = 'nenhum';
  olharDeNovo();
  const r = await login.sincronizar(1);
  assert.equal(r.erro, undefined);
  const e = login.situacao(1);
  assert.deepEqual(e.pastas_falhando, ['solicitacoes']);
  assert.equal(e.parado, false);
  pendentesOk = 'lista';
});

test('Geral pelo endereço antigo; foto e áudio que a caixa traz como aviso vêm da conversa; mensagens antigas pelo cursor', { skip: pular }, async () => {
  const semConteudo = (id, tipo, aviso, min) => ({ ...msg(id, '9900', '5', { __typename: tipo }, min), igd_snippet: aviso });
  const naCaixa = conversa('99', '9900', 'na.geral', [semConteudo('mid.g3', 'SlideMessageAudiosContent', 'Fulano enviou uma mensagem de voz.', 1), semConteudo('mid.g2', 'SlideMessageXMAContent', 'Fulano enviou um anexo.', 2)]);
  caixa = [naCaixa, ...caixa];
  geral = [{ thread_id: '1', thread_v2_id: '99', folder: 1, last_activity_at: Number(naCaixa.node.as_ig_direct_thread.last_activity_timestamp_ms) * 1000, users: [{ pk: 9900, username: 'na.geral' }], items: [] },
    { thread_id: '2', thread_v2_id: '11', folder: 0, last_activity_at: 1000, users: [{ pk: 9001, username: 'lead.um' }], items: [] }];
  antigas['99'] = {
    inicio: { proximo: 'CURSOR1', mensagens: [
      msg('mid.g3', '9900', '5', { __typename: 'SlideMessageAudiosContent', audio_attachments: [{ attachment_cdn_url: 'https://cdn.invalid/voz.mp4' }] }, 1),
      msg('mid.g2', '9900', '5', { __typename: 'SlideMessageXMAContent', xma: { target_url: 'https://l.instagram.com/?u=https%3A%2F%2Fwww.instagram.com%2Freel%2FXYZ%2F&e=1', title_text: 'Meu reel', preview_image: { url: 'https://cdn.invalid/capa.jpg' } } }, 2)] },
    CURSOR1: { proximo: null, mensagens: [
      msg('mid.g1', '9900', '5', { __typename: 'SlideMessageXMAContent', xma: { target_url: 'https://www.instagram.com/stories/na.geral/123/' } }, 60 * 24 * 3),
      msg('mid.g0', '9900', '5', { __typename: 'SlideMessageXMAContent', xma: { target_url: 'https://www.instagram.com/stories/impera/9/' }, xma_text_body: 'Top' }, 60 * 24 * 4)] },
  };
  salvarEstado('instagram_login_1', { geral_em: null });
  await login.sincronizar(1);
  assert.match(vistos.find((x) => x.endereco).endereco, /folder=1/);
  const c = get("SELECT * FROM ig_conversas WHERE thread_id = '99'");
  assert.equal(c.pasta, 'geral');
  assert.equal(get("SELECT pasta FROM ig_conversas WHERE thread_id = '11'").pasta, 'principal', 'a lista diz que esta é da principal');
  assert.equal(c.historico_em, null, 'ainda tem mensagem mais antiga');
  while ((await login.buscarMaisAntigas(c.id)).tem_mais);
  const ms = all('SELECT mid, tipo, texto, anexos FROM ig_mensagens WHERE conversa_id = ? ORDER BY timestamp', [c.id]);
  assert.deepEqual(ms.map((m) => [m.mid, m.tipo, m.texto]), [['mid.g0', 'story_resposta', 'Top'], ['mid.g1', 'story_mencao', null], ['mid.g2', 'compartilhamento', null], ['mid.g3', 'audio', null]]);
  assert.equal(JSON.parse(ms[2].anexos)[0].url, 'https://www.instagram.com/reel/XYZ/');
  assert.equal(vistos.filter((x) => x.nome === 'IGDMessageListOffMsysQuery').at(-1).v.after, 'CURSOR1');
});

test('primeira mensagem para quem nunca escreveu (comentário → Direct)', { skip: pular }, async () => {
  await assert.rejects(login.conversaCom(1, 'nao.existe'), /Não encontrado/);
  const id = await login.conversaCom(1, 'comentou');
  await direct.enviar(id, { texto: 'Oi! Vi seu comentário' });
  const e = vistos.filter((x) => x.nome === 'IGDirectTextSendMutation').at(-1);
  assert.equal(e.v.ig_thread_igid, null);
  assert.deepEqual(e.v.recipient_igids, ['7070']);
});

test('limite pausa; sessão vencida e verificação param com a explicação certa', { skip: pular }, async () => {
  modo = 'limite';
  assert.equal((await login.sincronizar(1)).erro, 'limite');
  assert.ok(login.situacao(1).pausado_ate);
  for (const [m, tipo] of [['login', 'login'], ['deslogado', 'login'], ['desafio', 'desafio']]) {
    modo = m;
    login.pararMotor();
    assert.equal((await login.sincronizar(1)).erro, tipo, m);
    assert.equal(login.situacao(1).parado, true);
  }
});
