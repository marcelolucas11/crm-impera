#!/usr/bin/env bash
# Remove os dois fatores de um usuário (perdeu o celular e os códigos reserva). Uso: ./scripts/remover-2fa.sh email@exemplo.com
set -euo pipefail
. "$(dirname "$0")/_comum.sh"
checar_env
usar_node
node_crm server/src/cli.js remover-2fa "$@"
