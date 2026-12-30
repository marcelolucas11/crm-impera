#!/usr/bin/env bash
# Desliga o CRM com segurança. Rode antes de ejetar o SSD.
# Desliga também o vigia (para ele não religar) e marca que foi de propósito.
#   ./parar.sh --temporario <pid>   (usado pela atualização) o script <pid> liga de novo em seguida; se ele morrer antes,
#                                   a checagem por minuto religa o CRM
set -euo pipefail
. "$(dirname "$0")/scripts/_comum.sh"

mkdir -p "$LOG_DIR"
if [ -n "${SERVICE_RESULT:-}" ] && [ "$SERVICE_RESULT" != "success" ]; then
  # Chamado pelo systemd porque o serviço FALHOU (ex.: oom-kill = a máquina ficou sem memória e o sistema matou o CRM).
  # Ninguém pediu para desligar: sem a marca, a checagem por minuto religa o CRM.
  anotar "o sistema derrubou o serviço do CRM: $SERVICE_RESULT. A checagem por minuto vai religar"
elif [ "${1:-}" = "--temporario" ]; then
  echo "temporario ${2:-}" > "$PARADO_FILE"
else
  : > "$PARADO_FILE"
fi

if vigia_rodando; then
  kill -TERM "$(cat "$VIGIA_PID_FILE")" 2>/dev/null || true
  for _ in $(seq 1 15); do
    vigia_rodando || break
    sleep 1
  done
  vigia_rodando && kill -KILL "$(cat "$VIGIA_PID_FILE")" 2>/dev/null || true
fi
rm -f "$VIGIA_PID_FILE"

if ! crm_rodando; then
  rm -f "$PID_FILE"
  ok "CRM desligado."
  exit 0
fi

PID=$(cat "$PID_FILE")
kill -TERM "$PID" 2>/dev/null || true
for _ in 1 2 3 4 5 6 7 8 9 10; do
  crm_rodando || break
  sleep 1
done
if crm_rodando; then
  aviso "Forçando o desligamento"
  kill -KILL "$PID" 2>/dev/null || true
  sleep 1
fi
rm -f "$PID_FILE"
ok "CRM desligado."
