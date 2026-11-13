#!/usr/bin/env bash
# Launcher контейнера разработки (команда сервиса dev в compose.yaml).
set -euo pipefail

script_dir="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"

pids=()

# Полученные сигналы передаются всем подпроцессам: перезапуск контейнера
# завершает их вежливо.
forward() {
  local signal="$1"
  local pid
  for pid in "${pids[@]}"; do
    kill -s "$signal" "$pid" 2>/dev/null || true
  done
}

trap 'forward TERM' TERM
trap 'forward INT' INT
trap 'forward HUP' HUP
trap 'forward QUIT' QUIT

# 1. Подготовка: генерация настроек opencode из переменных среды.
node "${script_dir}/opencode-config.mjs"

# 2. Основной процесс подпроекта (dev-сервер, обработчик очереди).
npm run dev &
pids+=($!)

# 3. opencode web.
opencode serve --hostname 0.0.0.0 --port "${OPENCODE_WEB_PORT:-31201}" &
pids+=($!)

# Контейнер работает, пока работают процессы.
wait
