# Agentic Memory Demo

Follow a customer conversation across three interchangeable chat agents. A fourth agent periodically reviews confirmed purchases for recurring preferences. Save a delivery preference with one agent, cancel an order with another, then start a new session and ask for the same item at your usual time. The interface shows **which agent handled each turn, what it read, and what it changed**.

This demo makes **real, billable OpenAI API calls**. Customers, orders and fulfillment are fictional. Use sample data only. No purchase, payment or notification leaves the demo.

[Setup and run](#setup-and-run) · [Architecture](#architecture) · [Demo walkthrough](#demo-walkthrough) · [Automatic learning](#automatic-learning) · [Tests](#tests) · [Troubleshooting](#troubleshooting)

## Setup and run

You need Git, an OpenAI API key with model access, and either Docker with Compose v2 or an Apple Silicon Mac with the native prerequisites below. Choose one way to run the stack. Both use port 8787.

### 1. Clone and configure

Run these commands in a terminal. On Windows, use WSL with Docker integration.

```sh
git clone https://github.com/ankurgautam87/agentmemorydemos.git
cd agentmemorydemos
(umask 077 && cp -n .env.example .env.local)
chmod 600 .env.local
```

Open `.env.local` in a local text editor. Set `OPENAI_API_KEY` to your [OpenAI Platform key](https://platform.openai.com/api-keys). Leave `OPENAI_MODEL=gpt-6-luna` to use the demo default, or choose a model available to your project that supports the Responses API and function tools.

Keep the key server-side. Git and the Docker build context exclude `.env.local`. The worker processes read it at runtime. Messages, relevant memory and tool results can go to OpenAI. Each chat turn can make multiple model calls. The learning agent can also make billable calls for new qualifying patterns, even with the browser closed. Set `LEARNING_INTERVAL_SECONDS=0` before starting to disable it.

### 2A. Docker Compose

Start Docker, then run the following from the repository root.

```sh
docker compose up --build
```

Compose builds the React interface and starts NGINX, three FastAPI workers, a learning agent, Redis and PostgreSQL. All seven services run locally. Only NGINX publishes a host port, bound to loopback. Use `docker compose ps` in another terminal to check readiness.

Stop with Ctrl+C, then run `docker compose down` to remove the containers. The named PostgreSQL volume retains the demo data.

### 2B. Native Apple Silicon Mac

Install Xcode Command Line Tools (`xcode-select --install` if needed), Python 3.12 or newer and Node.js with npm. Use a short checkout path such as `~/agentmemorydemos` so the Unix socket paths fit.

```sh
./setup-mac.sh
./start.command
```

Setup creates a Python virtual environment, installs the locked npm packages including PostgreSQL, builds the UI and compiles checksum-verified Redis and NGINX sources. The first build can take a few minutes. Keep the terminal open. On later runs, use `./start.command`. Stop with Ctrl+C or `./stop.command` in a second terminal.

The native stack uses project-local binaries and stores data and logs in `.data/`. Docker and native mode have separate databases.

### 3. Open the demo

Go to **[http://127.0.0.1:8787/](http://127.0.0.1:8787/)**. A quick readiness check is available from another terminal.

```sh
curl -fsS http://127.0.0.1:8787/health
```

Look for `"ready":true`. This checks the local worker and databases. Send “What is my membership tier?” to verify a live OpenAI call. With Maya selected, expect **Gold** and a **Customer Service** read for **C001**.

## Architecture

```mermaid
flowchart LR
    UI["React chat and inspector"] -->|Chat| LB["NGINX round robin"]
    subgraph pool["Three FastAPI workers"]
        A1["Agent 1"]
        A2["Agent 2"]
        A3["Agent 3"]
    end
    LB --> A1
    LB --> A2
    LB --> A3
    A1 --> T["Per-turn agent logic"]
    A2 --> T
    A3 --> T
    T <--> AI["OpenAI Responses API"]
    subgraph memory["Memory stores"]
        S[("Session · Redis")]
        E[("Episodic · PostgreSQL")]
        P[("Semantic · PostgreSQL")]
        K["Skills · Markdown"]
    end
    subgraph business["Business services"]
        C["Customer Service · customers"]
        O["Order Service · orders"]
    end
    T <--> S
    T <--> E
    T <--> P
    K --> T
    C --> T
    T <--> O
    E -->|Confirmed order actions| L["Scheduled learning agent"]
    L <-->|Evaluate candidates| AI
    L -->|Inferred pairings and evidence| P
```

Each worker runs the **same instructions and tools**. The per-turn logic and both business services execute inside the selected worker. The diagram shows logical responsibilities. All PostgreSQL tables share one database. Redis and the Markdown skill library are shared across workers. The separate [learning agent](learner.py) runs on a timer outside the chat rotation.

| Component | What it owns | Example |
| --- | --- | --- |
| Session memory | Redis state per browser, customer and session, with a 30-minute idle expiry | Last three exchanges, active order, choices and pending confirmation |
| Episodic memory | PostgreSQL `episodes` with completed turns, actions, traces and session checkpoints | Which item did I cancel last time? |
| Semantic memory | PostgreSQL `profile` with explicit preferences, inferred pairings and their evidence | Maya prefers evening deliveries |
| Skill store | Shared read-only procedures in [skills/](skills/) | Check a delay, save a preference, cancel, order or recall a past action |
| Customer Service | Registered records in PostgreSQL `customers` | Maya Rao, C001, Gold, home and work addresses |
| Order Service | Current fulfillment state in PostgreSQL `orders` | Order #501 is preparing and 30 minutes late |

### How a turn works

1. NGINX sends each `POST /api/chat` to the next worker. Page loads, record browsing, history and health checks leave the rotation unchanged. Concurrent chats share the rotation.
2. The worker acquires a customer-scoped lock and checks the request ID. It reads Redis, verifies the latest checkpoint and retrieves saved preferences. A recent checkpoint can restore an unexpired session after a restart.
3. The OpenAI Agents SDK runs the selected worker's agent. Tools load relevant skills, retrieve past actions and query business services as needed. A customer lookup is scoped to the selected account and reused within that turn.
4. A purchase or cancellation starts as a draft. Only an explicit confirmation on the next turn can apply it. The server rechecks eligibility and records the outcome. New orders use the registered home address by default or the work address on request.
5. The worker commits the episode and any business or preference changes to PostgreSQL, then updates Redis. The UI receives the worker ID, operations and result as newline-delimited JSON through NGINX. A retry with the same request ID can replay a committed result.

See [nginx.conf.in](nginx.conf.in) for routing, [api.py](api.py) for the request lifecycle, [assistant.py](assistant.py) for agent tools, [store.py](store.py) and [customer_service.py](customer_service.py) for data access, [schema.sql](schema.sql) for tables and [frontend/](frontend/) for the animation and inspector.

## Demo walkthrough

Start with **Maya** in a fresh browser profile. Each customer begins with coffee beans (#501, preparing) and green tea (#502, shipped).

| Action | What to watch |
| --- | --- |
| Ask “Where is my coffee beans order?” and choose **#501**. | A different worker can pick up the selection from Session memory. |
| Send “I prefer evening deliveries. Is it delayed?” | The agent saves a Semantic preference, reads the delay skill and checks Order Service. |
| Send “Cancel it.” and then **Confirm**. | A pending draft becomes an Order Service write. **No** discards the draft. |
| Choose **New session**, then ask “Reorder the last item I cancelled for my usual delivery time to my work address.” | Episodic memory supplies the item, Semantic memory supplies the time, and Customer Service supplies the work address. Verify the draft before confirming. |
| Confirm and ask “What is its current status?” | Order Service returns the new order's current state. |
| Switch to **Arjun** and ask “What is my membership tier?” | The account changes to C002, Silver. Maya's preferences stay with Maya. |

**Read the animation.** The upper branch contains four memory stores. The lower branch contains two business services. Blue shows reads, green shows writes, and the R/W badges summarize the selected turn. The animation spaces out recorded operations for readability. Pause, step, or replay any turn without another API call.

**Show tools and technology.** Switch on **Show tech** in Request flow to see the selected worker's tool calls in order and the technologies behind the diagram. Expand **All agent tools** to compare the six available functions with the calls that ran. The OpenAI Agents SDK reports tool names as it invokes them. The demo saves names with the episode for replay. Older turns without that information are labeled. Confirmations run on the server and can change an order without a model tool call. **Hide tech** returns to the read/write inspector.

**Inspect the data.** Expand a row in **Turn activity** for the values used on that turn. Click any store or service for a current, read-only view. **Customer Service** opens both fictional accounts, with search, a customer filter, membership, account status, contact details and addresses. **Skills** opens every procedure. The current chat restores its latest 50 turns on reload. Episodic memory shows the full saved history.

**Privacy and persistence.** A random HTTP-only cookie separates browser profiles. Use the same browser and hostname to continue. New sessions keep past episodes, learned preferences and business records. The inspector can browse both fictional customers within that browser. An agent can access only the selected customer's records. This local demo uses sample database credentials and has no production authentication. Keep it on loopback and use fictional data.

## Automatic learning

Try this with a fresh demo customer. Leave the application running throughout.

1. Send “Order a coffee and a cookie together.” Check both items are in the same draft, then send **Confirm**. Repeat twice for three distinct orders. You can change sessions between purchases.
2. Open **Learner** in Request flow. It shows the last scan, pending changes and the selected customer's latest five reviews. Wait for the next scan and model response.
3. Open **Semantic memory** from that panel. An accepted pairing is marked **Inferred by learner** with its order numbers and frequency. Explicit preferences are labeled separately.
4. Start a new session and send “Order a coffee.” A learned pairing produces an optional **Add cookie** button. **Confirm** keeps the coffee-only draft. **Add cookie** revises it and still requires confirmation. **No** discards it.

### How the learner decides

- A separate Python process scans PostgreSQL every 60 seconds by default. Configure `LEARNING_INTERVAL_SECONDS` in `.env.local` and restart the stack. Positive values have a 10-second minimum. Zero disables future scans. Stopping the stack also stops the learner.
- It checks the episodic log for new confirmed purchases or cancellations per browser and customer. A checkpoint skips unchanged histories. Drafts, seeded orders and cancelled orders provide no evidence. The window contains up to 30 recent eligible orders across sessions.
- The demo treats a bundle as one order with the main item first, for example `coffee + cookie`. Each distinct order counts once. Three pairings and at least 75% of orders containing the main item are required. Separate orders are not combined into one basket.
- Only qualifying candidates trigger an OpenAI review. The agent receives normalized product lists and counts. It can accept or reject candidate IDs. The server limits each main item to one companion and supplies the evidence. A model cannot create an unsupported product or edit an explicitly saved fact.
- Accepted pairings are written to the semantic `profile` with evidence and the model name. A later cancellation or change in frequency can retire an inference. Reviews are recorded in `learning_reviews`. A failed model decision is shown in the Learner panel and a later order change triggers a new attempt.

This is application memory. The model's weights stay unchanged.

## Tests

Run the following from the repository root with the native virtual environment. For a Docker-only setup, install Python 3.12+ locally and create the test environment with `python3 -m venv .venv` and `.venv/bin/python -m pip install -r requirements.txt`.

```sh
# Order and confirmation logic, no server or OpenAI calls
.venv/bin/python -B -m unittest -v test_orders test_learning

# Running stack, isolated browser identity, no OpenAI calls
.venv/bin/python -B -m unittest -v test_browser

# Optional live integration test with six billable turns
.venv/bin/python -B smoke.py

# Optional billable test with eight chat turns and a scheduled model review
.venv/bin/python -B smoke_learning.py
```

Run the live tests one at a time. The learning test waits for the actual scheduler and requires learning to be enabled. Run the six-turn test without other chat traffic. It checks rotation, session handoff, cancellation, cross-session recall, registered address selection, order status, retry safety and customer isolation. It uses a separate browser identity. For frontend changes, run `npm ci` once and `npm run build` after edits. Rebuild the containers if using Docker.

## Troubleshooting

| Symptom | What to check |
| --- | --- |
| Page fails to open | Wait for all workers to become ready. Check `docker compose logs --tail=50` or the native logs under `.data/`. Run only one stack on port 8787. |
| Authentication, model or quota error | Verify the key, model access and API billing. Restart native workers or run `docker compose up --build --force-recreate` after configuration changes. |
| Missing history | Check the browser profile, hostname, customer, session and run mode. Clearing cookies starts a fresh browser identity. |
| Native build or socket error | Check Python and Node versions, Xcode Command Line Tools and checkout path length. Stop the native stack before rerunning setup. |
