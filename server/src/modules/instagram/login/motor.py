# Motor do Direct: conversa com o Instagram usando a sessão do perfil (não oficial).
#
# Fala com o Instagram como o NAVEGADOR (instagram.com), com os cookies de uma sessão já aberta no Chrome:
# abre /direct/inbox/, lê os códigos da página e usa as mesmas consultas (GraphQL) que o site usa.
# A biblioteca curl_cffi faz a conexão ter a cara de um Chrome de verdade.
# Os nomes, números (DOCS) e campos das consultas vêm do projeto aberto mautrix/meta (pacote instameow, AGPL-3.0):
#   https://github.com/mautrix/meta — se o Instagram mudar o site, os números novos aparecem em pkg/messagix/graphql/docs.go
#
# Processo separado, ligado pelo CRM (index.js). Conversa por linhas JSON:
#   entrada (stdin):  {"id": 1, "cmd": "inbox", "sessionid": "...", ...}
#   saída  (stdout):  {"id": 1, "ok": true, ...}  ou  {"id": 1, "erro": "texto", "tipo": "login|desafio|limite|..."}
# Um pedido por vez, na ordem em que chegam (assim um envio nunca se cruza com uma busca do mesmo perfil).
import json
import mimetypes
import os
import random
import re
import string
import sys
import time
import traceback
import uuid
from pathlib import Path
from urllib.parse import parse_qs, quote, unquote, urlencode, urljoin, urlparse

try:
    from curl_cffi import requests as http
    from curl_cffi.requests.exceptions import RequestException
except Exception as erro:  # biblioteca não instalada ou quebrada
    sys.stdout.write(json.dumps({"evento": "falha", "erro": f"curl_cffi não carregou: {erro}"}) + "\n")
    sys.stdout.flush()
    sys.exit(3)

SITE = os.environ.get("IG_WEB_SITE", "https://www.instagram.com").rstrip("/")  # os testes apontam para um site falso
RUPLOAD = os.environ.get("IG_WEB_RUPLOAD", "https://rupload.instagram.com").rstrip("/")
PASTA_SESSOES = Path(os.environ.get("IG_SESSOES", "."))
APP_ID = "936619743392459"  # o próprio site do Instagram
VALIDADE_PAGINA_S = 6 * 3600  # depois disso abre a página de novo para renovar os códigos
MIN_RECARGA_S = 10 * 60  # nunca recarrega a página mais que isso por erro

DOCS = {
    "PolarisDirectInboxQuery": "27262915580045003",
    "IGDThreadListOffMsysPaginationQuery": "27712934271665380",
    "IGDThreadDetailQuery": "37117700834487428",
    "IGDMessageListOffMsysQuery": "27502152406082940",
    "IGDirectTextSendMutation": "26911679871773184",
    "IGDirectMediaSendMutation": "25766288509716264",
    "useIGDirectAcceptMessageRequestMutation": "36571001125823973",
}

SEM_SESSAO = ("login", "desafio", "suspensa")
FATAIS = (*SEM_SESSAO, "limite", "bloqueio")  # não adianta (nem convém) tentar outro caminho

clientes = {}  # número da conta (pk) -> Cliente


def responder(dados):
    sys.stdout.write(json.dumps(dados, ensure_ascii=False, default=str) + "\n")
    sys.stdout.flush()


class ErroIG(Exception):
    """tipo: login | desafio | suspensa | bloqueio | limite | rede | formato | recusada | dados | nao_existe | outro"""

    def __init__(self, mensagem, tipo="outro"):
        super().__init__(mensagem)
        self.tipo = tipo


# ------------------------------------------------------------------ página do Direct → códigos da sessão

def configs_da_pagina(html):
    """Junta os blocos ["Nome", [...], {dados}, número] que o site põe nos <script> da página"""
    achados = {}

    def olhar(v):
        if isinstance(v, list):
            if len(v) == 4 and isinstance(v[0], str) and isinstance(v[1], list) and isinstance(v[2], dict) and isinstance(v[3], int):
                if v[2]:
                    achados.setdefault(v[0], v[2])
                return
            for x in v:
                olhar(x)
        elif isinstance(v, dict):
            for x in v.values():
                olhar(x)

    for m in re.finditer(r"<script\b([^>]*)>(.*?)</script>", html, re.S):
        atributos, conteudo = m.group(1), m.group(2).strip()
        if not conteudo.startswith(("{", "[")):
            continue
        try:
            dados = json.loads(conteudo)
        except Exception:
            continue
        if '"__eqmc"' in atributos and isinstance(dados, dict):
            achados["__eqmc"] = dados
        else:
            olhar(dados)
    return achados


def tipo_do_caminho(url):
    """Para onde o Instagram mandou a gente: login, verificação, conta suspensa..."""
    caminho = "/" + urlparse(url).path.strip("/") + "/"
    if "/challenge/" in caminho or "/auth_platform/" in caminho or "/checkpoint/" in caminho or caminho in (
            "/accounts/scraping_warning/", "/accounts/update_risky_contactpoint/"):
        return "desafio"
    if caminho.startswith("/accounts/suspended/"):
        return "suspensa"
    if caminho.startswith("/accounts/login/") or caminho == "/login.php/":
        return "login"
    if "/consent/" in caminho:
        return "desafio"
    return None


def numero_unico():
    return str((int(time.time() * 1000) << 22) | random.getrandbits(22))


def pk_da_sessao(sessionid):
    """O cookie sessionid começa com o número da conta: 123%3Aabc…"""
    return unquote(sessionid).split(":")[0]


class Cliente:
    def __init__(self, sessionid, cookies=None, ua=None):
        self.sessionid = sessionid
        self.pk = pk_da_sessao(sessionid)
        self.cookies = {k: v for k, v in (cookies or {}).items() if v}
        self.cookies.update({"sessionid": sessionid, "ds_user_id": self.pk})
        self.claim = "0"
        self.ua = {}
        versao = re.search(r"Chrome/(\d+)", ua or "")
        if versao:  # sessão aberta pela aba Conectar: mesmo navegador nas buscas
            v = versao.group(1)
            self.ua = {"user-agent": ua, "sec-ch-ua": f'"Chromium";v="{v}", "Not-A.Brand";v="99"', "sec-ch-ua-mobile": "?0",
                       "sec-ch-ua-platform": '"macOS"' if "Mac OS" in ua else '"Linux"'}
        self.cfg = {}
        self.pagina_em = 0
        self.meu_fbid = None
        self.username = None
        self.pedidos = 0
        self.http = http.Session(impersonate="chrome", timeout=60, allow_redirects=False)
        self.carregar()

    # ---- cookies guardados (o Instagram renova alguns a cada resposta)
    @property
    def arquivo(self):
        return PASTA_SESSOES / f"{self.pk}.json"

    def carregar(self):
        try:
            d = json.loads(self.arquivo.read_text())
            if d.get("sessionid") == self.sessionid:
                self.cookies = {**self.cookies, **d.get("cookies", {}), "sessionid": self.sessionid, "ds_user_id": self.pk}
                self.claim = d.get("claim") or "0"
        except Exception:
            pass

    def salvar(self):
        try:
            PASTA_SESSOES.mkdir(parents=True, exist_ok=True)
            fd = os.open(self.arquivo, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600)
            with os.fdopen(fd, "w") as f:
                json.dump({"sessionid": self.sessionid, "cookies": self.cookies, "claim": self.claim}, f)
        except Exception:
            pass

    # ---- pedido cru
    def _http(self, metodo, url, headers, dados=None, prazo=60):
        h = {"accept-language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7",
             "cookie": "; ".join(f"{k}={v}" for k, v in self.cookies.items()), **self.ua, **headers}
        try:
            r = self.http.request(metodo, url, headers=h, data=dados, timeout=prazo)
        except RequestException as e:
            raise ErroIG(str(e), "rede")
        apagou_sessao = False
        for c in r.cookies.jar:
            if c.name == "sessionid" and (not c.value or c.value == '""'):
                apagou_sessao = True
            elif c.name not in ("sessionid", "ds_user_id") and c.value:
                self.cookies[c.name] = c.value
        for linha in r.headers.get_list("set-cookie"):
            if re.match(r'sessionid=(""|;|$)', linha.strip()):
                apagou_sessao = True
        self.http.cookies.clear()
        self.claim = r.headers.get("x-ig-set-www-claim") or self.claim
        if apagou_sessao:
            raise ErroIG("O Instagram apagou o cookie da sessão", "login")
        if r.status_code == 429:
            raise ErroIG("O Instagram respondeu 429 (pedidos demais)", "limite")
        return r

    def _conferir_json(self, d, status):
        """Avisos de conta que vêm no corpo da resposta"""
        if not isinstance(d, dict):
            return
        msg = str(d.get("message") or "")
        if msg == "login_required" or d.get("require_login"):
            raise ErroIG("login_required", "login")
        if msg in ("challenge_required", "checkpoint_required"):
            raise ErroIG(msg, "desafio")
        if msg == "feedback_required":
            raise ErroIG(str(d.get("feedback_message") or msg), "bloqueio")
        if d.get("redirectTo"):
            t = tipo_do_caminho(str(d["redirectTo"]))
            if t:
                raise ErroIG(f"O Instagram mandou para {urlparse(str(d['redirectTo'])).path}", t)

    # ---- abre a página do Direct
    def abrir(self):
        url = f"{SITE}/direct/inbox/"
        for _ in range(5):
            r = self._http("GET", url, {"sec-fetch-dest": "document", "sec-fetch-mode": "navigate", "sec-fetch-site": "none",
                                         "sec-fetch-user": "?1", "upgrade-insecure-requests": "1"})
            if r.status_code not in (301, 302, 303, 307, 308):
                break
            url = urljoin(url, r.headers.get("location") or "")
            t = tipo_do_caminho(url)
            if t:
                raise ErroIG(f"O Instagram mandou para {urlparse(url).path}", t)
            if urlparse(url).hostname != urlparse(SITE).hostname:
                raise ErroIG(f"O Instagram mandou para outro site ({urlparse(url).hostname})", "outro")
        else:
            raise ErroIG("O Instagram ficou redirecionando a página do Direct", "login")
        if r.status_code >= 400:
            raise ErroIG(f"A página do Direct respondeu {r.status_code}", "rede" if r.status_code >= 500 else "outro")
        cfg = configs_da_pagina(r.text)
        visitante = cfg.get("PolarisViewer") or {}
        if not visitante.get("id"):
            if not (cfg.get("CurrentUserInitialData") or cfg.get("LSD")):
                raise ErroIG("Não reconheci a página do Direct (o Instagram mudou o site ou mostrou outra página)", "formato")
            raise ErroIG("A página abriu sem a conta logada", "login")
        self.cfg = cfg
        self.username = (visitante.get("data") or {}).get("username")
        self.meu_fbid = str((cfg.get("CurrentUserInitialData") or {}).get("IG_USER_EIMU") or "") or None
        csrf = (cfg.get("InstagramSecurityConfig") or {}).get("csrf_token")
        if csrf and not self.cookies.get("csrftoken"):
            self.cookies["csrftoken"] = csrf
        self.pagina_em = time.time()
        self.salvar()

    def preparar(self):
        if not self.cfg or time.time() - self.pagina_em > VALIDADE_PAGINA_S:
            self.abrir()

    # ---- consultas do site
    def _formulario(self):
        self.pedidos += 1
        site = self.cfg.get("SiteData") or {}
        dtsg = (self.cfg.get("DTSGInitData") or {}).get("token") or (self.cfg.get("DTSGInitialData") or {}).get("token") or ""
        n, req = self.pedidos, ""
        while n:
            n, resto = divmod(n, 36)
            req = (string.digits + string.ascii_lowercase)[resto] + req
        f = {
            "__d": "www", "__user": (self.cfg.get("CurrentUserInitialData") or {}).get("USER_ID") or "0", "__a": "1", "__req": req,
            "__hs": site.get("haste_session"), "dpr": "1",
            "__ccg": (self.cfg.get("WebConnectionClassServerGuess") or {}).get("connectionClass"),
            "__rev": site.get("__spin_r"), "__hsi": site.get("hsi"),
            "fb_dtsg": dtsg, "jazoest": "2" + str(sum(ord(c) for c in dtsg)) if dtsg else None,
            "lsd": (self.cfg.get("LSD") or {}).get("token"),
            "__spin_r": site.get("__spin_r"), "__spin_b": site.get("__spin_b"), "__spin_t": site.get("__spin_t"),
        }
        eqmc = re.search(r"__comet_req=(\d+)", str((self.cfg.get("__eqmc") or {}).get("u") or ""))
        if eqmc:
            f["__comet_req"] = eqmc.group(1)
        return {k: str(v) for k, v in f.items() if v not in (None, "")}

    def _headers_xhr(self, **extra):
        h = {"accept": "*/*", "origin": SITE, "referer": f"{SITE}/direct/inbox/", "sec-fetch-dest": "empty", "sec-fetch-mode": "cors",
             "sec-fetch-site": "same-origin", "sec-fetch-user": None, "upgrade-insecure-requests": None, "priority": "u=1, i",
             "x-ig-app-id": str((self.cfg.get("CurrentUserInitialData") or {}).get("APP_ID") or APP_ID), "x-asbd-id": "359341",
             "x-ig-www-claim": self.claim, "x-csrftoken": self.cookies.get("csrftoken") or "",
             "x-fb-lsd": (self.cfg.get("LSD") or {}).get("token") or ""}
        h.update(extra)
        return h

    def _json(self, r):
        t = tipo_do_caminho(r.headers.get("location") or "") if 300 <= r.status_code < 400 else None
        if t:
            raise ErroIG(f"O Instagram mandou para {urlparse(r.headers.get('location')).path}", t)
        texto = r.text
        if texto.startswith("for (;;);"):
            texto = texto[9:]
        try:
            d = json.loads(texto)
        except Exception:
            raise ErroIG(f"Resposta inesperada do Instagram (HTTP {r.status_code})", "rede" if r.status_code >= 500 else "formato")
        self._conferir_json(d, r.status_code)
        return d

    def graphql(self, nome, variaveis, repetir=True):
        self.preparar()
        corpo = {**self._formulario(), "fb_api_caller_class": "RelayModern", "fb_api_req_friendly_name": nome,
                 "server_timestamps": "true", "variables": json.dumps(variaveis, ensure_ascii=False, separators=(",", ":")), "doc_id": DOCS[nome]}
        r = self._http("POST", f"{SITE}/api/graphql", self._headers_xhr(**{
            "content-type": "application/x-www-form-urlencoded", "x-fb-friendly-name": nome}), urlencode(corpo))
        d = self._json(r)
        codigos = {d.get("error")} | {e.get("code") for e in d.get("errors") or [] if isinstance(e, dict)}
        detalhe = str(d.get("errorSummary") or d.get("errorDescription") or next(
            (e.get("summary") or e.get("message") for e in d.get("errors") or [] if isinstance(e, dict)), "") or "")[:200]
        if 1675004 in codigos:
            raise ErroIG(detalhe or "Pedidos demais", "limite")
        if 1357001 in codigos:
            raise ErroIG(detalhe or "O Instagram pediu para entrar de novo", "login")
        if 1357004 in codigos and repetir and time.time() - self.pagina_em > MIN_RECARGA_S:
            self.abrir()  # "recarregue a página": os códigos venceram
            return self.graphql(nome, variaveis, repetir=False)
        dados = d.get("data")
        if not dados or not any(v is not None for v in dados.values()):
            raise ErroIG(f"{nome}: {detalhe or 'o Instagram não devolveu dados'} ({', '.join(str(c) for c in codigos if c) or r.status_code})", "recusada")
        return dados

    def api_v1(self, caminho, params):
        """Endereço antigo do site (só reserva)"""
        self.preparar()
        r = self._http("GET", f"{SITE}/api/v1/{caminho}?{urlencode(params)}", self._headers_xhr(**{"x-requested-with": "XMLHttpRequest"}))
        d = self._json(r)
        if r.status_code >= 400:
            raise ErroIG(f"{caminho}: HTTP {r.status_code}", "recusada")
        return d


def cliente(p):
    pk = pk_da_sessao(p["sessionid"])
    cl = clientes.get(pk)
    if not cl or cl.sessionid != p["sessionid"]:
        cl = clientes[pk] = Cliente(p["sessionid"], p.get("cookies"), p.get("ua"))
    return cl


# ------------------------------------------------------------------ mensagens do site → formato do CRM

def url_do_anexo(a):
    return a.get("attachment_cdn_url") or a.get("preview_cdn_url") or None


def pasta_da_conversa(info):
    """Pasta que o próprio Instagram escreveu na conversa (None = não disse). O nome do campo muda conforme a consulta;
    no endereço antigo a pasta é um número: 0 = principal, 1 = geral."""
    rotulos = " ".join(str(info.get(k) or "") for k in ("system_folder", "ig_inbox_folder", "folder", "messaging_folder_tag")).upper()
    if info.get("spam") or "SPAM" in rotulos:
        return "ocultas"
    if info.get("pending") or "PENDING" in rotulos:
        return "solicitacoes"
    if "GENERAL" in rotulos or str(info.get("folder")) == "1":
        return "geral"
    return "principal" if str(info.get("folder")) == "0" else None


def link_de_verdade(url):
    """https://l.instagram.com/?u=<link> → o link"""
    p = urlparse(url or "")
    if p.hostname in ("l.instagram.com", "l.facebook.com"):
        return (parse_qs(p.query).get("u") or [url])[0]
    return url


def tipo_do_story(alvo, meu_username, de_mim):
    """Quem escreveu é o dono do story: foi menção. Senão, resposta ao story do outro."""
    dono = urlparse(alvo).path.strip("/").split("/")[1:2]
    return "mencao" if meu_username and dono and (dono[0].lower() == meu_username.lower()) == de_mim else "resposta"


def converter_mensagem(m, meu_pk, meu_fbid, meu_username=None):
    """Mensagem do site (Slide...) → formato do CRM. None = aviso do sistema.
    "incompleta": a lista de conversas traz foto, áudio e post só como aviso ("Fulano enviou um anexo."); o conteúdo vem em cmd_mensagens."""
    remetente = m.get("sender") or {}
    pk = str(remetente.get("igid") or (remetente.get("user_dict") or {}).get("pk") or "")
    fbid = str(m.get("sender_fbid") or "")
    d = {
        "mid": str(m.get("id") or m.get("message_id")),
        "de_mim": bool((pk and pk == str(meu_pk)) or (meu_fbid and fbid == str(meu_fbid))),
        "timestamp_us": int(m.get("timestamp_ms") or 0) * 1000,
        "texto": m.get("text_body") or None, "anexos": [], "story": None, "nao_suportada": False, "reacoes": [],
        "resposta_mid": str(m.get("replied_to_message_id") or "") or None,
    }
    for r in m.get("reactions") or []:
        d["reacoes"].append({"de": str(meu_pk) if meu_fbid and str(r.get("sender_fbid")) == str(meu_fbid) else str(r.get("sender_fbid")),
                             "emoji": r.get("reaction")})
    c = m.get("content") or {}
    tipo = str(c.get("__typename") or "")
    if tipo == "SlideMessageAdminText":
        return None
    if tipo == "SlideMessageText":
        d["texto"] = c.get("text_body") or d["texto"]
    elif tipo in ("SlideMessageImageContent", "SlideMessageVideosContent", "SlideMessageMultiMediaContent"):
        for a in c.get("attachments") or c.get("videos") or c.get("ordered_photo_video_attachments") or []:
            video = "Video" in str(a.get("__typename") or "") or "Videos" in tipo or bool(a.get("dash_manifest"))
            if url_do_anexo(a):
                d["anexos"].append({"tipo": "video" if video else "imagem", "url": url_do_anexo(a)})
    elif tipo == "SlideMessageAudiosContent":
        d["anexos"] = [{"tipo": "audio", "url": a["attachment_cdn_url"], "mime": "audio/mp4"} for a in c.get("audio_attachments") or [] if a.get("attachment_cdn_url")]
    elif tipo == "SlideMessageAnimatedMediaContent":
        for a in c.get("animated_media") or []:
            url = a.get("attachment_webp_url") or a.get("preview_cdn_url")
            if url:
                d["anexos"].append({"tipo": "imagem", "url": url})
    elif "Sticker" in tipo and c.get("preview_url"):
        d["anexos"].append({"tipo": "imagem", "url": c["preview_url"]})
    elif tipo in ("SlideMessageRavenImageContent", "SlideMessageRavenVideoContent"):
        d["nao_suportada"] = True
        d["texto"] = "Foto ou vídeo temporário (só abre no app)"
    elif tipo == "SlideMessageXMAContent":
        x = c.get("xma") or {}
        alvo = link_de_verdade(x.get("target_url")) or ""
        previa = (x.get("preview_image") or x.get("xmaPreviewImage") or {}).get("url")
        titulo = x.get("title_text") or x.get("xmaTitle") or x.get("header_title_text") or x.get("caption_body_text")
        d["texto"] = c.get("xma_text_body") or d["texto"]
        if "/stories/" in alvo:
            d["story"] = {"tipo": tipo_do_story(alvo, meu_username, d["de_mim"]), "url": previa}
        elif alvo:
            d["anexos"].append({"tipo": "reel" if "/reel/" in alvo else "post" if "/p/" in alvo else "compartilhamento", "url": alvo,
                                "previa": previa, "nome": str(titulo)[:120] if titulo else None})
        elif previa:
            d["anexos"].append({"tipo": "imagem", "url": previa})
    d["incompleta"] = not d["anexos"] and not d["story"] and not d["nao_suportada"] and tipo != "SlideMessageText"
    if not d["texto"] and not d["anexos"] and not d["story"]:
        d["nao_suportada"] = True
        d["texto"] = m.get("igd_snippet") or None
    return d


def converter_lista(lista, meu_pk, meu_fbid, meu_username=None):
    """slide_messages → (mensagens, cursor das mais antigas ou None)"""
    itens = []
    for e in (lista or {}).get("edges") or []:
        m = (e or {}).get("node") or {}
        try:
            d = converter_mensagem(m, meu_pk, meu_fbid, meu_username)
        except Exception as err:
            d = {"mid": str(m.get("id")), "de_mim": bool(meu_fbid) and str(m.get("sender_fbid")) == str(meu_fbid), "timestamp_us": int(m.get("timestamp_ms") or 0) * 1000,
                 "texto": m.get("text_body"), "anexos": [], "story": None, "nao_suportada": True, "reacoes": [], "resposta_mid": None, "erro": str(err)[:120]}
        if d:
            itens.append(d)
    pagina = (lista or {}).get("page_info") or {}
    return itens, (pagina.get("end_cursor") or None) if pagina.get("has_next_page") else None


def converter_conversa(info, meu_pk, meu_fbid, meu_username=None):
    meu_fbid = meu_fbid or str((info.get("viewer") or {}).get("interop_messaging_user_fbid") or "") or None
    users = []
    for u in info.get("users") or []:
        pk = str((u or {}).get("pk") or (u or {}).get("id") or "")
        if pk and pk != str(meu_pk):
            users.append({"pk": pk, "username": u.get("username"), "nome": u.get("full_name"), "foto": u.get("profile_pic_url"),
                          "verificado": bool(u.get("is_verified"))})
    itens, cursor = converter_lista(info.get("slide_messages"), meu_pk, meu_fbid, meu_username)
    return {
        "thread_id": str(info.get("id") or info.get("thread_fbid")),
        "grupo": bool(info.get("is_group")) or len(users) > 1,
        "pasta": pasta_da_conversa(info),
        "ultima_us": int(info.get("last_activity_timestamp_ms") or 0) * 1000,
        "usuarios": users, "itens": itens, "cursor": cursor,
    }


# Formato antigo do site (direct_v2): pasta Geral e caminho reserva das solicitações e das ocultas
def primeira_url(lista):
    for c in lista or []:
        if isinstance(c, dict) and c.get("url"):
            return c["url"]
    return None


def url_da_midia(m):
    """Foto ou vídeo de um item de mídia cru → (tipo, url)"""
    if not isinstance(m, dict):
        return None, None
    if m.get("video_versions"):
        return "video", primeira_url(m.get("video_versions"))
    cands = (m.get("image_versions2") or {}).get("candidates")
    if cands:
        return "imagem", primeira_url(cands)
    if m.get("carousel_media"):
        return url_da_midia(m["carousel_media"][0])
    return None, None


def link_do_post(m):
    if not isinstance(m, dict):
        return None
    code = m.get("code")
    if code:
        tipo = "reel" if m.get("product_type") == "clips" else "p"
        return f"https://www.instagram.com/{tipo}/{code}/"
    return None


def converter_item(item, meu_pk):
    tipo_ig = item.get("item_type") or ""
    d = {
        "mid": str(item.get("message_id") or item.get("item_id")),
        "de_mim": str(item.get("user_id")) == str(meu_pk),
        "timestamp_us": int(item.get("timestamp") or 0),
        "texto": None,
        "anexos": [],
        "story": None,
        "nao_suportada": False,
        "reacoes": [],
        "resposta_mid": None,
    }
    for r in ((item.get("reactions") or {}).get("emojis") or []):
        d["reacoes"].append({"de": str(r.get("sender_id")), "emoji": r.get("emoji")})
    if item.get("replied_to_message"):
        d["resposta_mid"] = str((item["replied_to_message"] or {}).get("item_id") or "") or None

    if tipo_ig == "text":
        d["texto"] = item.get("text")
    elif tipo_ig == "link":
        lk = item.get("link") or {}
        d["texto"] = lk.get("text")
    elif tipo_ig == "like":
        d["texto"] = item.get("like") or "❤️"
    elif tipo_ig == "media":
        t, url = url_da_midia(item.get("media"))
        if url:
            d["anexos"].append({"tipo": t, "url": url})
        else:
            d["nao_suportada"] = True
    elif tipo_ig == "voice_media":
        audio = ((item.get("voice_media") or {}).get("media") or {}).get("audio") or {}
        url = audio.get("audio_src")
        if url:
            d["anexos"].append({"tipo": "audio", "url": url, "mime": "audio/mp4"})
        else:
            d["nao_suportada"] = True
    elif tipo_ig == "animated_media":
        img = ((item.get("animated_media") or {}).get("images") or {}).get("fixed_height") or {}
        if img.get("url"):
            d["anexos"].append({"tipo": "imagem", "url": img["url"], "mime": "image/gif"})
    elif tipo_ig in ("media_share", "clip", "felix_share"):
        m = item.get("media_share") or (item.get("clip") or {}).get("clip") or item.get("clip") or (item.get("felix_share") or {}).get("video")
        d["anexos"].append({"tipo": "reel" if tipo_ig != "media_share" else "post", "url": link_do_post(m),
                            "previa": primeira_url(((m or {}).get("image_versions2") or {}).get("candidates")), "nome": ((m or {}).get("caption") or {}).get("text", "")[:120] if isinstance((m or {}).get("caption"), dict) else None})
        d["texto"] = item.get("text")
    elif tipo_ig == "story_share":
        ss = item.get("story_share") or {}
        _, url = url_da_midia(ss.get("media"))
        d["story"] = {"tipo": "compartilhado", "url": url}
        d["texto"] = ss.get("message") or ss.get("title")
    elif tipo_ig == "reel_share":
        rs = item.get("reel_share") or {}
        _, url = url_da_midia(rs.get("media"))
        tipo_rs = rs.get("type")
        if tipo_rs == "mention":
            d["story"] = {"tipo": "mencao", "url": url}
        else:
            d["story"] = {"tipo": "resposta", "url": url}
        d["texto"] = rs.get("text")
    elif tipo_ig.startswith("xma"):
        lista = item.get(tipo_ig) or []
        x = lista[0] if isinstance(lista, list) and lista else (lista if isinstance(lista, dict) else {})
        alvo = x.get("target_url") or x.get("preview_url")
        if tipo_ig in ("xma_story_share", "xma_reel_share", "xma_reel_mention"):
            d["story"] = {"tipo": "mencao" if "mention" in tipo_ig else "resposta", "url": x.get("preview_url")}
            d["texto"] = item.get("text") or x.get("title_text")
        else:
            d["anexos"].append({"tipo": "reel" if "clip" in tipo_ig or "reel" in tipo_ig else "compartilhamento", "url": alvo, "previa": x.get("preview_url"), "nome": x.get("title_text")})
            d["texto"] = item.get("text")
    elif tipo_ig in ("action_log", "video_call_event", "placeholder_message"):
        return None  # avisos do sistema ("fulano curtiu", chamadas): não são mensagens
    elif tipo_ig in ("raven_media", "visual_media"):
        d["nao_suportada"] = True
        d["texto"] = "Foto ou vídeo temporário (só abre no app)"
    else:
        d["nao_suportada"] = True
        d["texto"] = item.get("text")
    return d


def converter_thread(t, meu_pk):
    users = []
    for u in t.get("users") or []:
        users.append({
            "pk": str(u.get("pk") or u.get("pk_id") or u.get("id")),
            "username": u.get("username"),
            "nome": u.get("full_name"),
            "foto": u.get("profile_pic_url"),
            "verificado": bool(u.get("is_verified")),
        })
    itens = []
    for it in t.get("items") or []:
        try:
            c = converter_item(it, meu_pk)
            if c:
                itens.append(c)
        except Exception as e:
            itens.append({"mid": str(it.get("item_id")), "de_mim": str(it.get("user_id")) == str(meu_pk),
                          "timestamp_us": int(it.get("timestamp") or 0), "texto": None, "anexos": [], "story": None,
                          "nao_suportada": True, "reacoes": [], "resposta_mid": None, "erro": str(e)[:120]})
    return {
        "thread_id": str(t.get("thread_v2_id") or t.get("thread_id")),
        "grupo": bool(t.get("is_group")) or len(users) > 1,
        "pasta": pasta_da_conversa(t),
        "ultima_us": int(t.get("last_activity_at") or 0),
        "usuarios": users,
        "itens": itens,
        "cursor": None,  # as mensagens antigas são buscadas pela consulta do site, com outro cursor
    }


# ------------------------------------------------------------------ comandos

RELAY_CAIXA = {
    "__relay_internal__pv__IGDPinnedThreadsRenderEnabledGKrelayprovider": True,
    "__relay_internal__pv__IGDMaxUnreadMessagesCountrelayprovider": 5,
    "__relay_internal__pv__PolarisAIGMAccountLabelEnabledrelayprovider": False,
    "__relay_internal__pv__IGDThreadListActionsEnabledGKrelayprovider": True,
}


def cmd_entrar(p):
    clientes.pop(pk_da_sessao(p["sessionid"]), None)
    cl = cliente(p)
    cl.abrir()
    dados = (cl.cfg["PolarisViewer"].get("data") or {})
    if not cl.username:
        raise ErroIG("A página do Instagram não disse qual é o @ da conta", "formato")
    return {"pk": cl.pk, "username": cl.username, "nome": dados.get("full_name"), "foto": dados.get("profile_pic_url_hd") or dados.get("profile_pic_url")}


def cmd_sair(p):
    pk = pk_da_sessao(p["sessionid"])
    clientes.pop(pk, None)
    (PASTA_SESSOES / f"{pk}.json").unlink(missing_ok=True)
    return {}


def cmd_pessoa(p):
    """Quem é o @ (para começar uma conversa com quem ainda não escreveu)"""
    d = cliente(p).api_v1("users/web_profile_info/", {"username": str(p["username"]).lstrip("@")})
    u = (d.get("data") or {}).get("user") or {}
    if not u.get("id"):
        raise ErroIG("Perfil não encontrado no Instagram", "nao_existe")
    return {"pk": str(u["id"]), "username": u.get("username"), "nome": u.get("full_name"), "foto": u.get("profile_pic_url"), "verificado": bool(u.get("is_verified"))}


def conversas_da_lista(cl, caixa, fixadas=False):
    """Caixa do site → (conversas, cursor da próxima página ou None)"""
    lista = (caixa or {}).get("threads_by_folder") or {}
    infos = [((e or {}).get("node") or {}).get("as_ig_direct_thread") for e in lista.get("edges") or []]
    if fixadas:
        infos += [(t or {}).get("as_ig_direct_thread") for t in caixa.get("pinned_threads_v2") or []]
    if not cl.meu_fbid:
        cl.meu_fbid = next((str(v) for i in infos if i for v in [(i.get("viewer") or {}).get("interop_messaging_user_fbid")] if v), None)
    pagina = lista.get("page_info") or {}
    return [converter_conversa(i, cl.pk, cl.meu_fbid, cl.username) for i in infos if i], (pagina.get("end_cursor") or None) if pagina.get("has_next_page") else None


def caixa_do_site(cl, consulta, cursor):
    """Pasta pela consulta do site (INBOX, PENDING ou SPAM)"""
    cl.preparar()
    if consulta == "INBOX" and not cursor:
        aparelho = (cl.cfg.get("IGDMqttWebDeviceID") or {}).get("clientId") or str(uuid.uuid4())
        d = cl.graphql("PolarisDirectInboxQuery", {
            "device_id_for_iris_subscription": aparelho, "__relay_internal__pv__IGDIsProfessionalAccountGKrelayprovider": False, **RELAY_CAIXA})
        caixa = d.get("get_slide_mailbox_for_iris_subscription")
        if not isinstance(caixa, dict):
            raise ErroIG("A caixa do Direct veio vazia", "formato")
        return conversas_da_lista(cl, caixa, fixadas=True)
    d = cl.graphql("IGDThreadListOffMsysPaginationQuery", {
        "count": 20, "cursor": cursor, "folder": consulta, "newer_than_timestamp_ms": None, "id": cl.meu_fbid, **RELAY_CAIXA})
    return conversas_da_lista(cl, d.get("fetch__SlideMailbox"))


def caixa_antiga(cl, endereco, extras, cursor):
    """Pasta pelo endereço antigo do site"""
    params = {"persistentBadging": "true", "limit": "20", "thread_message_limit": "10", **extras}
    if cursor:
        params.update({"cursor": cursor, "direction": "older"})
    caixa = cl.api_v1(endereco, params).get("inbox")
    if not isinstance(caixa, dict):
        raise ErroIG("sem a lista de conversas", "formato")
    return [converter_thread(t, cl.pk) for t in caixa.get("threads") or []], (caixa.get("oldest_cursor") or None) if caixa.get("has_older") else None


# Pasta do CRM → (nome na consulta do site, endereço antigo, parâmetros dele). A Geral só existe em contas profissionais e a
# consulta do site não a separa; nas solicitações e nas ocultas o endereço antigo é a reserva.
PASTAS = {
    "principal": ("INBOX", None, None),
    "geral": (None, "direct_v2/inbox/", {"folder": "1"}),
    "solicitacoes": ("PENDING", "direct_v2/pending_inbox/", {}),
    "ocultas": ("SPAM", "direct_v2/spam_inbox/", {}),
}


def cmd_inbox(p):
    """Uma página de uma pasta. O cursor devolvido serve só para pedir a página seguinte da mesma pasta."""
    cl = cliente(p)
    consulta, endereco, extras = PASTAS[p.get("pasta") or "principal"]
    caminho, _, cursor = str(p.get("cursor") or "").partition(":")
    caminhos = []
    if consulta:
        caminhos.append(("site", lambda: caixa_do_site(cl, consulta, cursor or None)))
    if endereco:
        caminhos.append(("antigo", lambda: caixa_antiga(cl, endereco, extras, cursor or None)))
    falhas = []
    for nome, buscar in caminhos:
        if caminho and nome != caminho:
            continue
        try:
            threads, proximo = buscar()
        except ErroIG as e:
            if e.tipo in FATAIS or len(caminhos) == 1:
                raise
            falhas.append(f"{nome}: {e}")
            continue
        cl.salvar()
        unicas = {t["thread_id"]: t for t in reversed(threads)}
        return {"threads": list(reversed(unicas.values())), "meu_pk": cl.pk, "cursor": f"{nome}:{proximo}" if proximo else None}
    raise ErroIG(" | ".join(falhas)[:380], "recusada")


def cmd_mensagens(p):
    """Mensagens de uma conversa, com fotos, áudios e posts: as 20 mais recentes ou, com cursor, as 20 anteriores"""
    cl = cliente(p)
    if p.get("cursor"):
        d = cl.graphql("IGDMessageListOffMsysQuery", {
            "after": str(p["cursor"]), "before": None, "first": 20, "last": None, "newer_than_message_id": None, "older_than_message_id": None,
            "id": str(p["thread_id"]), "__relay_internal__pv__IGDInitialMessagePageCountrelayprovider": 20})
        info = (d.get("fetch__SlideThread") or {}).get("as_ig_direct_thread")
    else:
        d = cl.graphql("IGDThreadDetailQuery", {
            "min_uq_seq_id": None, "thread_fbid": str(p["thread_id"]), "__relay_internal__pv__IGDEnableOffMsysChatThemesQErelayprovider": False,
            "__relay_internal__pv__IGDInitialMessagePageCountrelayprovider": 20, "__relay_internal__pv__PolarisAIGMAccountLabelEnabledrelayprovider": False})
        info = (d.get("get_slide_thread_nullable") or {}).get("as_ig_direct_thread")
    if not info:
        raise ErroIG("Conversa não encontrada", "nao_existe")
    meu_fbid = cl.meu_fbid or str((info.get("viewer") or {}).get("interop_messaging_user_fbid") or "") or None
    itens, cursor = converter_lista(info.get("slide_messages"), cl.pk, meu_fbid, cl.username)
    cl.salvar()
    return {"itens": itens, "cursor": cursor, "meu_pk": cl.pk}


def aceitar(cl, p):
    """Conversa em solicitações: o site só deixa responder depois de aceitar"""
    if p.get("pendente") and p.get("thread_id"):
        cl.graphql("useIGDirectAcceptMessageRequestMutation", {
            "thread_fbid": str(p["thread_id"]), "ig_inbox_folder": None, "offline_threading_id": numero_unico()})


def enviada(d, campo):
    m = d.get(campo) or {}
    if not (m.get("id") or m.get("message_id")):
        raise ErroIG("O Instagram não confirmou o envio", "recusada")
    return str(m.get("id") or m.get("message_id"))


def cmd_enviar_texto(p):
    cl = cliente(p)
    aceitar(cl, p)
    d = cl.graphql("IGDirectTextSendMutation", {
        "ig_thread_igid": str(p["thread_id"]) if p.get("thread_id") else None, "offline_threading_id": numero_unico(),
        "recipient_igids": None if p.get("thread_id") else [str(p["user_pk"])], "replied_to_client_context": None, "replied_to_item_id": None,
        "reply_to_message_id": None, "sampled": None, "text": {"sensitive_string_value": str(p["texto"])}, "mentions": None,
        "mentioned_user_ids": None, "commands": None, "forwarded_from_thread_id": None, "is_forwarded_from_own_message": None,
        "send_attribution": "igd_web_chat_tab:in_thread"})
    cl.salvar()
    return {"mid": enviada(d, "xig_direct_text_send_with_slide_messaging_response"), "thread_id": str(p["thread_id"]) if p.get("thread_id") else None}


def cmd_enviar_arquivo(p):
    cl = cliente(p)
    cl.preparar()
    aceitar(cl, p)
    caminho = Path(p["caminho"])
    tipo = p.get("tipo")
    if tipo not in ("imagem", "video", "audio"):
        raise ErroIG("O Instagram só aceita foto, vídeo ou áudio no Direct", "dados")
    dados = caminho.read_bytes()
    mime = {"video": "video/mp4", "audio": "audio/mp4"}.get(tipo) or mimetypes.guess_type(caminho.name)[0] or "image/jpeg"
    pasta, cabecalho = {"imagem": ("messenger_image", {"image_type": "FILE_ATTACHMENT"}), "video": ("messenger_video", {"video_type": "FILE_ATTACHMENT"}),
                        "audio": ("messenger_audio", {"audio_type": "fb_voice_message"})}[tipo]
    h = cl._headers_xhr(**{"referer": f"{SITE}/", "sec-fetch-site": "same-site", "x-ig-d": "www", "ig-u-ds-user-id": cl.pk, "offset": "0",
                           "x-entity-length": str(len(dados)), "x-entity-name": quote(caminho.name), "x-entity-type": mime,
                           "content-type": "application/octet-stream", **cabecalho})
    for k in ("x-csrftoken", "x-ig-www-claim", "x-ig-app-id", "x-fb-lsd", "x-asbd-id"):
        h[k] = None
    r = cl._http("POST", f"{RUPLOAD}/{pasta}/{uuid.uuid4()}?{urlencode(cl._formulario())}", h, dados, prazo=240)
    d = cl._json(r)
    if not d.get("media_id"):
        raise ErroIG(f"O Instagram recusou o arquivo: {str((d.get('debug_info') or {}).get('message') or r.status_code)[:200]}", "recusada")
    d = cl.graphql("IGDirectMediaSendMutation", {
        "attachment_fbid": str(d["media_id"]), "thread_id": str(p["thread_id"]), "offline_threading_id": numero_unico(),
        "reply_to_message_id": None, "forwarded_from_thread_id": None, "is_forwarded_from_own_message": None})
    cl.salvar()
    return {"mid": enviada(d, "xig_direct_media_send_with_slide_messaging_response"), "thread_id": str(p["thread_id"])}


COMANDOS = {
    "entrar": cmd_entrar, "sair": cmd_sair, "pessoa": cmd_pessoa, "inbox": cmd_inbox, "mensagens": cmd_mensagens,
    "enviar_texto": cmd_enviar_texto, "enviar_arquivo": cmd_enviar_arquivo,
}


def main():
    responder({"evento": "pronto"})
    for linha in sys.stdin:
        linha = linha.strip()
        if not linha:
            continue
        try:
            p = json.loads(linha)
        except Exception:
            continue
        pid = p.get("id")
        try:
            r = COMANDOS[p["cmd"]](p)
            r.update({"id": pid, "ok": True})
            responder(r)
        except Exception as e:
            tipo = e.tipo if isinstance(e, ErroIG) else "outro"
            if tipo in SEM_SESSAO:
                clientes.pop(pk_da_sessao(p.get("sessionid") or ""), None)
            responder({"id": pid, "erro": (str(e) or type(e).__name__)[:400], "tipo": tipo,
                       "detalhe": traceback.format_exc(limit=3)[-600:] if tipo == "outro" else None})


if __name__ == "__main__":
    main()
