#!/bin/sh
set -eu
umask 077
{
 printf 'global:\n  scrape_interval: 30s\nscrape_configs:\n  - job_name: projectflow\n    metrics_path: /metrics\n    authorization:\n      type: Bearer\n      credentials: "%s"\n    static_configs:\n      - targets: ["app:3000"]\n' "$METRICS_TOKEN"
} > /tmp/prometheus.yml
exec /bin/prometheus --config.file=/tmp/prometheus.yml --storage.tsdb.path=/prometheus
