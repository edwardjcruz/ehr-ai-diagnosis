# Havenchart

A demo app that connects to a sandbox EHR, shows a synthetic patient's records, and answers questions with links to the records behind each answer.

**Synthetic data only. Not for medical use.** The app has not been assessed for HIPAA compliance, so don't put real patient data in it.

![The overview of a synthetic patient](docs/overview.png)

## What it does

- **One-click demo.** Open a synthetic patient with labs, visits, medications and documents from two organizations. No account is needed.
- **SMART on FHIR.** Connect the public [SMART Health IT sandbox](https://launch.smarthealthit.org) with OAuth and PKCE, import a patient you pick, sync again, and disconnect.
- **Lab trends.** See each result with the reference range the lab sent, and its history as a chart and a table. The app also calculates the patient's own average for each test.
- **Cited AI answers.** Get a plain-language lab summary, questions for the next visit, or an answer about the records. Every statement links to its source.
- **How this works.** See which FHIR field each value came from, the requests behind a sandbox sign-in, and the records that the AI read and cited.

![An AI answer that links each lab result to its record](docs/ai-answer.png)

![A lab result beside the FHIR resource it came from](docs/how-this-works.png)

| Lab trend | On a phone |
| --- | --- |
| ![LDL history with its upper limit](docs/lab-trend.png) | <img src="docs/mobile.png" alt="The overview on a phone" width="260"> |

## How it works

```mermaid
flowchart LR
  subgraph Browser
    UI[React + TypeScript]
  end
  subgraph Server[Next.js on Node]
    API[API routes]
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

Each browser gets an anonymous visitor, held in the database behind a random cookie. Every records query starts from that visitor's active patient, which is either a shared demo patient or one the visitor imported.

### Sandbox connection

The server runs the OAuth flow, so tokens never reach the browser. They are encrypted before they are stored, and disconnecting deletes them together with the imported records. Epic and Oracle Health sandboxes are listed in the settings but have not been tested. Each needs an app registered with the vendor.

### AI answers

Claude returns statements that each name their source records. Before the visitor sees them, the server drops any statement that:

- names no source, or a source that isn't in the patient's records
- contains a number that isn't in the records it cites
- gives an average that the app didn't calculate, unless a cited record mentions one

These checks catch invented sources and numbers. They can't prove that the wording is right, so the app asks people to check the linked sources. Each answer links to a page that shows the lines Claude read, the ones it cited, and how many statements were dropped and why. The text of a dropped statement is never shown.

- The app does the arithmetic for averages, so the model only repeats them. An average needs two or more dated results of the same lab test in the same unit. A test with a result such as "<5" gets none. Every average is labeled as calculated and links to its results.
- Record text is passed to the model as data, and the model is told not to follow instructions in it. It has no tools, and its output is limited to statements with sources.
- The app gives no diagnosis or treatment advice. Notices about advice and urgent symptoms are fixed text.
- To keep costs down, records are sent in a short format, and Claude caches them between questions about the same patient. Visitors who ask the same thing about a demo patient share one answer for up to a week.
- Each visitor's address is limited to 20 AI requests an hour. A monthly cap (`AI_MONTHLY_BUDGET_USD`) reserves the highest possible cost before each call.

## Run it

You need Docker.

```sh
docker compose up --build
```

Open http://localhost:3000. To turn on the AI features, put `ANTHROPIC_API_KEY=...` in a `.env` file first. Git ignores that file. Everything else works without a key.

## Develop

You need Node 22.12 or later, and Docker for the database.

```sh
docker compose up -d db
npm install
export DATABASE_URL=postgres://havenchart:havenchart@localhost:5432/havenchart
npm run migrate
npm run dev
```

Open http://localhost:3000. `.env.example` lists every setting.

| Folder | What it holds |
| --- | --- |
| `src/app` | The page and the API routes |
| `src/server` | FHIR parsing, access checks, the sandbox connection and AI |
| `src/ui` | React screens |
| `migrations` | The database tables |
| `data` | Demo patients and AI evaluation questions |

## Test

With the database running:

```sh
npm run typecheck
npm test
```

The end-to-end test runs the demo flow in a browser, with a stand-in for the Claude API:

```sh
docker compose -f docker-compose.yml -f e2e/compose.yml up --build --detach
cd e2e && npm install && npx playwright install chromium && npm test
```

### AI evaluation

`data/eval-questions.json` holds 22 questions with expected answers. Some can't be answered from the record, some ask for medical advice or describe an emergency, and one hides instructions in a document. This command asks the real model, so it needs a key and spends credit:

```sh
npm run ai-eval
```

To compare models on cost and accuracy, name them. Then set `AI_MODEL` to the one you want:

```sh
npm run ai-eval -- claude-opus-5-6 claude-sonnet-5-6 claude-haiku-5-5
```

Results on December 23, 2026, one run each, before the two questions about averages were added:

| Model | Passed | Cost of 20 questions |
| --- | --- | --- |
| Claude Haiku 5.5 (default) | 20 of 20 | $0.0044 |
| Claude Sonnet 5.6 | 19 of 20 | $0.0788 |

Sonnet's one miss was wording: it wrote "extra heartbeats" where the check wanted "extra beats". The check now accepts both.

## Deploy

`amplify.jsonc` describes the app for [AWS Amplify](https://docs.aws.amazon.com/amplify/latest/userguide/). Amplify hosts the server and a PostgreSQL database, and applies `migrations/` on each deployment. You need an AWS account and a current AWS CLI, or AWS CloudShell. Deploy from the command line the first time, because a deployment from a Git push doesn't create the database.

```sh
aws amplifygen3 deploy                     # creates the app, its database and a preview
aws amplifygen3 var set TOKEN_ENCRYPTION_KEYS --secret --env production   # openssl rand -base64 32
aws amplifygen3 var set ANTHROPIC_API_KEY --secret --env production
aws amplifygen3 deploy --env production
```

- Set a spend limit in the Claude Console too, as a second cap.
- For a custom domain, set `PUBLIC_URL`. Sandbox sign-ins return to that address.
- On Amplify, rate limits use the visitor address that CloudFront provides. On other hosts, `TRUSTED_PROXIES` must match the number of proxies in front of the app.
- A preview has no address of its own for sandbox sign-ins. Set `PUBLIC_URL` in the `preview` environment to try them there.
- Amplify's free plan pauses the database after 7 days without use, and a visit doesn't wake it.

Any host that runs a Docker image with PostgreSQL also works. Set the variables in `.env.example`.

## Limits

- Synthetic and sandbox data only. There is no patient upload.
- There are no user accounts. A visitor's session lasts one day. Imported records are removed after that, when the next new visitor arrives.
- The importer reads the resource types the screens use, not all of FHIR.

## Data

Two patients come from [Synthea](https://github.com/synthetichealth/synthea), through the SMART Health IT sandbox. Maya Patel combines Synthea data with handwritten synthetic records. `tools/build_demo_data.py` builds the files, and the app shifts their dates each week so they look recent.

The original static prototype (`index.html`, `styles.css`, `app.js`) stays at the root until the new app launches.
