#!/usr/bin/env bash
#
# StockKeeper: состояние пула прокси proxy-gateway (сколько живых, лучшие,
# метрики запросов, последний цикл пробы). Порт гейтвея наружу не публикуется,
# поэтому запрос идёт изнутри контейнера.
#
#   cd /opt/stockkeeper && bash deploy/proxy-status.sh          # сводка
#   cd /opt/stockkeeper && bash deploy/proxy-status.sh --json   # сырой JSON
#   cd /opt/stockkeeper && bash deploy/proxy-status.sh --watch  # каждые 10 с
#   cd /opt/stockkeeper && bash deploy/proxy-status.sh --watch 30
#
# Правила пула (см. AGENTS.md / lib/proxy-gateway): live < 3 — узкий пул,
# запросы к krepika будут часто давать 502; «Источник недоступен» за <1 с
# в UI — это как раз 502 от гейтвея при пустом пуле.
#
set -euo pipefail

REPO_ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
COMPOSE_FILE="$REPO_ROOT/deploy/docker/compose.yaml"
ENV_FILE="/etc/stockkeeper/stockkeeper.env"

[ -f "$COMPOSE_FILE" ] || { echo "[ERROR] Нет $COMPOSE_FILE" >&2; exit 1; }
command -v docker >/dev/null 2>&1 || { echo "[ERROR] docker не найден" >&2; exit 1; }
[ -f "$ENV_FILE" ] || echo "[WARN] Нет $ENV_FILE — используем переменные окружения" >&2

COMPOSE_ARGS=(docker compose)
[ -f "$ENV_FILE" ] && COMPOSE_ARGS+=(--env-file "$ENV_FILE")
COMPOSE_ARGS+=(-f "$COMPOSE_FILE")

RAW=0
WATCH=0
WATCH_INTERVAL=10
for arg in "$@"; do
  case "$arg" in
    --json) RAW=1 ;;
    --watch) WATCH=1 ;;
    [0-9]*) [ "$WATCH" = 1 ] && WATCH_INTERVAL="$arg" ;;
    -h|--help) sed -n '2,12p' "${BASH_SOURCE[0]}"; exit 0 ;;
    *) echo "[ERROR] Неизвестный аргумент: $arg (см. --help)" >&2; exit 1 ;;
  esac
done

JS='
const show = (j) => {
  if (process.env.GW_RAW === "1") return console.log(JSON.stringify(j, null, 2));
  const p = j.pool || {};
  const line = [];
  line.push("Живых прокси: " + (p.live ?? "?") + "  (в пуле записей: " + (p.entries ?? "?") + ")");
  for (const b of p.best || [])
    line.push("  " + b.addr.padEnd(24) + " score=" + b.score + "  lat=" + b.latencyMs + "ms  ok=" + b.ok);
  line.push("Запросы: через пул ok=" + j.poolOk + " fail=" + j.poolFail +
    ", напрямую=" + j.directTotal + ", отклонено=" + j.rejected + ", CONNECT всего=" + j.connectTotal);
  if (j.probedTotal != null) {
    const c = j.lastCycle;
    line.push("Пробировано всего: " + j.probedTotal +
      (c ? " | последний цикл: " + c.ts + " проба=" + c.probed + " живо=" + c.ok : " | цикл проб ещё не завершался"));
  }
  if ((p.live ?? 0) === 0) line.push("[!] Пул пуст: запросы к krepika будут получать 502 мгновенно.");
  else if ((p.live ?? 0) < 3) line.push("[!] Живых меньше 3: узкий пул — часть запросов упадёт (нестабильность бесплатных прокси).");
  console.log(line.join("\n"));
};
fetch("http://127.0.0.1:8080/status")
  .then((r) => r.json())
  .then((j) => show(j))
  .catch((e) => { console.error("proxy-gateway не отвечает: " + e.message); process.exit(1); });
'

status_once() {
  local out
  if out=$("${COMPOSE_ARGS[@]}" exec -T proxy-gateway env GW_RAW=$RAW node -e "$JS" 2>&1); then
    printf '%s\n' "$out"
  else
    printf '%s\n' "$out" >&2
    return 1
  fi
}

if [ "$WATCH" = 1 ]; then
  while :; do
    printf '\n=== %s\n' "$(date '+%F %T')"
    status_once || true
    sleep "$WATCH_INTERVAL"
  done
else
  status_once
fi
