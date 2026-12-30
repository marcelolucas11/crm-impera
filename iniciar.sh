#!/usr/bin/env bash
# Liga o CRM em segundo plano. Pode fechar o Terminal depois.
# Liga junto o vigia, que religa o CRM sozinho se ele cair ou travar.
#   ./iniciar.sh --automatico   (usado pelo cron da VPS) só religa se o CRM não foi desligado de propósito
set -euo pipefail
. "$(dirname "$0")/scripts/_comum.sh"

AUTOMATICO=0
[ "${1:-}" = "--automatico" ] && AUTOMATICO=1

if [ $AUTOMATICO -eq 1 ]; then
  touch "$CHECAGEM_FILE" 2>/dev/null || true
  # Desligado com ./parar.sh ou no meio de uma atualização: não mexe. Se a atualização morreu no meio, religa.
  if [ -f "$PARADO_FILE" ]; then
    parada_abandonada || exit 0
    MOTIVO="a atualização parou no meio e deixou o CRM desligado: religando"
  fi
  # Instalação incompleta: não mexe
  [ -f "$APP_DIR/.env" ] && [ -x "$NODE_DIR/bin/node" ] && [ -f "$APP_DIR/server/public/index.html" ] || exit 0
  if vigia_rodando; then exit 0; fi
  travar_ligar || exit 0
  # CRM no ar sem o vigia: se travasse ou caísse, ninguém religava. Reinicia os dois juntos (poucos segundos).
  if crm_rodando; then MOTIVO="o vigia sumiu e o CRM ficou sem proteção: reiniciando os dois"; fi
  anotar "${MOTIVO:-CRM estava desligado sem ninguém pedir: religando}"
else
  # Outro ./iniciar.sh (ou a checagem por minuto) está ligando agora: espera ele terminar
  for _ in $(seq 1 60); do travar_ligar && break; sleep 1; done
fi
trap destravar_ligar EXIT

checar_env
usar_node
criar_pastas
rm -f "$PARADO_FILE"

PORTA=$(env_get APP_PORT 3000)

if vigia_rodando; then
  if aguardar_app; then ok "O CRM já está ligado: http://localhost:${PORTA}"; exit 0; fi
  falha "O vigia está ligado, mas o CRM não consegue ficar no ar. O que está no log ($LOG_FILE):"
  grep -aE '^\[vigia\]|falha ao iniciar|erro grave' "$LOG_FILE" | tail -n 8 >&2
  exit 1
fi
if crm_rodando; then
  # Ligado por uma versão antiga (sem vigia): desliga e liga de novo com o vigia
  "$APP_DIR/parar.sh" >/dev/null
  rm -f "$PARADO_FILE"
fi

if [ ! -f "$APP_DIR/server/public/index.html" ] || servidor_precisa_instalar; then
  aviso "Instalação incompleta — rodando ./atualizar.sh"
  destravar_ligar
  exec "$APP_DIR/atualizar.sh"
fi

rm -f "$PID_FILE"
nohup bash "$APP_DIR/scripts/vigia.sh" >/dev/null 2>&1 &
# Espera o vigia ligar o servidor
for _ in 1 2 3 4 5 6 7 8 9 10; do
  [ -f "$PID_FILE" ] && break
  sleep 0.5
done
instalar_checagem_automatica || true

if aguardar_app; then
  ok "CRM ligado (versão $(versao_crm)): http://localhost:${PORTA}"
else
  falha "O CRM não respondeu ainda. O vigia continua tentando religar. Últimas linhas do log ($LOG_FILE):"
  tail -n 20 "$LOG_FILE" >&2
  exit 1
fi
