# Havenchart

A demo app that brings a patient's health records together in one place. It uses synthetic data only and is not for medical use.

The app is being built in small steps. The original static prototype (`index.html`, `styles.css` and `app.js`) stays at the root of this repository until the new app launches.

## Stack

- `frontend/`: React and TypeScript, built with Vite
- `backend/`: Django REST Framework and PostgreSQL
- Docker for local runs, GitHub Actions for tests

## Run it with Docker

```sh
docker compose up --build
```

Then open http://localhost:8000.

## Develop

You need Python 3.13, Node 22 and Docker.

```sh
docker compose up -d db

cd backend
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
export DJANGO_DEBUG=1
python manage.py migrate
python manage.py runserver
```

In a second terminal:

```sh
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. Vite sends `/api` requests to Django.

`.env.example` lists the settings the backend reads from environment variables.

## Test

```sh
cd backend && ruff check . && pytest
cd frontend && npm test && npm run build
```
