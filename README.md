# Havenchart

A demo app that connects to a sandbox EHR, shows a synthetic patient's records, and answers questions with links to the records behind each answer.

**Synthetic data only. Not for medical use.** The app has not been assessed for HIPAA compliance, so don't put real patient data in it.

![The overview of a synthetic patient](docs/overview.png)

## What it does

- **One-click demo.** Open a synthetic patient with labs, visits, medications and documents from two organizations. No account is needed.
- **SMART on FHIR.** Connect the public [SMART Health IT sandbox](https://launch.smarthealthit.org) with OAuth and PKCE, import a patient you pick, sync again, and disconnect.
- **Lab trends.** See each result with the reference range the lab sent, and its history as a chart and a table.
- **Cited AI answers.** Get a plain-language lab summary, questions for the next visit, or an answer about the records. Every statement links to its source.

| Lab trend | On a phone |
| --- | --- |
| ![LDL history with its upper limit](docs/lab-trend.png) | <img src="docs/mobile.png" alt="The overview on a phone" width="260"> |

## How it works

```mermaid
flowchart LR
  subgraph Browser
    UI[React + TypeScript]
  end
  subgraph Server[Docker image]
    API[Django REST API]
    FHIR[FHIR parser and importer]
    AI[AI service<br/>budget, prompt, checks]
  end
  DB[(PostgreSQL)]
  EHR[Sandbox EHR<br/>SMART on FHIR R4]
  Claude[Claude API]

  UI -- "JSON, session cookie" --> API
  UI -. "sign in and approve" .-> EHR
  API --> FHIR
  API --> AI
  FHIR -- "read-only, PKCE" --> EHR
  FHIR --> DB
  AI -- "one patient's records" --> Claude
  API --> DB
```

### Records

Each FHIR resource is stored as it arrived, next to a few columns for lists and filters. The importer drops resources that belong to another patient.

Each browser gets an anonymous visitor in a server-side session. Every records query starts from that visitor's active patient, which is either a shared demo patient or one the visitor imported.

### Sandbox connection

The server runs the OAuth flow, so tokens never reach the browser. They are encrypted before they are stored, and disconnecting deletes them together with the imported records. Epic and Oracle Health sandboxes are listed in the settings but have not been tested. Each needs an app registered with the vendor.

### AI answers

Claude returns statements that each name their source records. Before the visitor sees them, the server drops any statement that:

- names no source, or a source that isn't in the patient's records
- contains a number that isn't in the records it cites

These checks catch invented sources and numbers. They can't prove that the wording is right, so the app asks people to check the linked sources.

- Record text is passed to the model as data, and the model is told not to follow instructions in it. It has no tools, and its output is limited to statements with sources.
- The app gives no diagnosis or treatment advice. Notices about advice and urgent symptoms are fixed text.
- Each visitor's address is limited to 20 AI requests an hour. A monthly cap (`AI_MONTHLY_BUDGET_USD`) reserves the highest possible cost before each call.

## Run it

You need Docker.

```sh
docker compose up --build
```

Open http://localhost:8000. To turn on the AI features, put `ANTHROPIC_API_KEY=...` in a `.env` file first. Git ignores that file. Everything else works without a key.

## Develop

You need Python 3.13, Node 22 and Docker.

```sh
docker compose up -d db

cd backend
python -m venv .venv && . .venv/bin/activate
pip install -r requirements-dev.txt
export DJANGO_DEBUG=1 PUBLIC_URL=http://localhost:5173
python manage.py migrate
python manage.py createcachetable
python manage.py load_demo
python manage.py runserver
```

In a second terminal:

```sh
cd frontend
npm install
npm run dev
```

Open http://localhost:5173. Vite sends `/api` requests to Django. `.env.example` lists every setting.

## Test

```sh
cd backend && ruff check . && pytest
cd frontend && npm test && npm run build
```

The end-to-end test runs the demo flow in a browser, with a stand-in for the Claude API:

```sh
docker compose -f docker-compose.yml -f e2e/compose.yml up --build --detach
cd e2e && npm install && npx playwright install chromium && npm test
```

### AI evaluation

`backend/evals/questions.json` holds 20 questions with expected answers. Some can't be answered from the record, some ask for medical advice or describe an emergency, and one hides instructions in a document. This command asks the real model, so it needs a key and spends credit:

```sh
cd backend && python manage.py run_ai_eval
```

Set `AI_MODEL` to compare models. No results are published here yet.

## Deploy

`render.yaml` describes the app and its database for [Render](https://render.com). In Render, choose **New > Blueprint** and pick this repository. Render asks for the Claude API key and generates the other secrets. Also set a spend limit in the Claude Console, as a second cap.

Any host that runs a Docker image with PostgreSQL works. Set the variables in `.env.example`, with `DJANGO_DEBUG=0`.

## Limits

- Synthetic and sandbox data only. There is no patient upload.
- There are no user accounts. A visitor's session lasts one day. Imported records are removed after that, when the next new visitor arrives.
- The importer reads the resource types the screens use, not all of FHIR.

## Data

Two patients come from [Synthea](https://github.com/synthetichealth/synthea), through the SMART Health IT sandbox. Maya Patel combines Synthea data with handwritten synthetic records. `tools/build_demo_data.py` builds the files, and the app shifts their dates so they look recent.

The original static prototype (`index.html`, `styles.css`, `app.js`) stays at the root until the new app launches.
