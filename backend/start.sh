#!/bin/sh
set -e
python manage.py migrate --noinput
python manage.py createcachetable
python manage.py load_demo
# Threads let a worker keep serving other visitors during an AI call, which can take a minute.
exec gunicorn config.wsgi --bind "0.0.0.0:${PORT:-8000}" --workers "${WEB_CONCURRENCY:-2}" \
  --worker-class gthread --threads 8
