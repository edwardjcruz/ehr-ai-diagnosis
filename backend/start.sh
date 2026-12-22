#!/bin/sh
set -e
python manage.py migrate --noinput
python manage.py createcachetable
python manage.py load_demo
exec gunicorn config.wsgi --bind "0.0.0.0:${PORT:-8000}" --workers "${WEB_CONCURRENCY:-2}"
