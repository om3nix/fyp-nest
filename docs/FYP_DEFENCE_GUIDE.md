# AgentVault: FYP-II Defence Guide

**Project:** A Distributed AI Agent Management Platform (with Privacy-Preserving RAG and Secure Workflow Orchestration)
**Team:** Mohammad Mehran Chaudhary (232433), Ahmad Hanbal (231653), Ameer Abdullah (233087)
**Supervisor:** Ms. Maryam Wardah · **Co-supervisor:** Mr. Qaiser Manzoor · Air University Islamabad

This guide is built from the scope document (`doc/Updated_FYP_Proposal_Distributed_AI_Agents (2).docx`) and a full read of the three code bases:
- backend: `D:\fyp\fyp_backend_nest`
- Python AI service: `D:\fyp\fyp_backend_nest\ai-service`
- frontend: `D:\fyp\fyp-frontend`

**How to use it**

| Part | When | What it gives you |
|---|---|---|
| **A: Run and test the UI** | Tonight | Start the system, then click through every module and tick ☐ |
| **B: How we built it** | Before the viva | The code flow per module, with file paths, so you can explain each one |
| **C: Viva answers** | During the viva | Honest answers on deviations, tough questions, key numbers, live-demo fixes |

**Contents**
- [Part A: Run and test the UI end to end](#part-a-run-and-test-the-ui-end-to-end)
  - [A1. What runs where](#a1-what-runs-where)
  - [A2. One-time setup tonight](#a2-one-time-setup-tonight)
  - [A3. Start order](#a3-start-order-every-time)
  - [A4. Browser plan](#a4-browser-plan)
  - [A5. The test script (Acts 1–15)](#a5-the-test-script)
  - [A6. Reset after rehearsal](#a6-reset-after-rehearsal)
  - [A7. 20-minute demo order for the panel](#a7-20-minute-demo-order-for-the-panel)
- [Part B: How we built it](#part-b-how-we-built-it)
  - [B1. Architecture](#b1-architecture)
  - [B2. Tech stack and why](#b2-tech-stack-and-why)
  - [B3. Lifecycle of every API request](#b3-lifecycle-of-every-api-request)
  - [B4. Scope → implementation matrix](#b4-scope--implementation-matrix-all-16-modules)
  - [B5. Module deep-dives by owner](#b5-module-deep-dives-grouped-by-team-member)
  - [B6. End-to-end flows](#b6-end-to-end-flows)
  - [B7. Testing evidence](#b7-testing-evidence)
- [Part C: Viva](#part-c-viva)
  - [C1. Deviations from the proposal](#c1-deviations-from-the-proposal-say-them-before-they-ask)
  - [C2. Tough questions](#c2-tough-questions-and-short-answers)
  - [C3. Numbers to remember](#c3-numbers-to-remember)
  - [C4. If something breaks during the demo](#c4-if-something-breaks-during-the-demo)

---

# Part A: Run and test the UI end to end

> **Changed on 27 Dec 2026. Read this first; it replaces A1 to A3 and parts of C1 below.**
>
> - Supabase, Aiven, Qdrant Cloud and Ethereal are gone. PostgreSQL, Redis, Qdrant and the email inbox now run **on this laptop**. Only Groq (the model) and Cloudflare R2 (files) are still online.
> - Start everything with `D:\fyp\local-stack\start-demo.ps1`. Stop with `stop-demo.ps1`. Emails are at http://localhost:8025.
> - The settings are in `fyp_backend_nest\.env.local`, which overrides `.env`. The demo workspace is already seeded.
> - **mTLS is now on** between the backend and the AI service. It is still off for Groq, which does not support it.
> - **Drag and drop** from the palette works, and there is a **Database query** tool: read-only, no SQL from the model, and limited to what the user may see.

## A1. What runs where

| Component | Where | Port / host |
|---|---|---|
| Frontend "AgentVault" (React 19 + Vite) | your laptop | `http://localhost:5173` (fixed; CORS and email links depend on it) |
| Backend API + Socket.IO + BullMQ workers (NestJS) | your laptop | `http://localhost:3000` (API at `/api/v1`, Swagger at `/docs`) |
| Python AI service (FastAPI) | your laptop | `http://127.0.0.1:8000` |
| PostgreSQL | Supabase (cloud) | session pooler |
| Redis (queues, rate limits, events) | Aiven Valkey (cloud, TLS `rediss://`) | |
| Object storage (encrypted files) | Cloudflare R2 (cloud) | |
| Vector DB | Qdrant Cloud | one collection per workspace |
| LLM | Groq, OpenAI-compatible API, model `qwen/qwen3.8-27b` | |
| Email | Ethereal (a test SMTP inbox that captures every email) | https://ethereal.email |

> **Always use `http://localhost:5173` in the browser, never `127.0.0.1`.** CORS allows only `localhost`, and with `127.0.0.1` the live updates (Socket.IO) fail silently.

## A2. One-time setup tonight

### Step 1: wake the cloud services (free tiers sleep)
- ☐ **Supabase:** the project is not "Paused". If it is, click **Restore**.
- ☐ **Aiven:** the Valkey service shows **Running**.
- ☐ **Qdrant Cloud:** the cluster is active, not suspended.
- ☐ **Groq console:** the API key is still valid.
- ☐ **Ethereal:** https://ethereal.email/login works with the `SMTP_USERNAME` / `SMTP_PASSWORD` values from the backend `.env`. Open **Messages**.

### Step 2: stop the leftover verification server on port 3100
A backend from an earlier verification session was still running on **:3100** on 8 Oct. Stop it so it cannot take your jobs or events:
```powershell
Get-NetTCPConnection -LocalPort 3100 -State Listen | ForEach-Object { Stop-Process -Id $_.OwningProcess -Force }
```
The frontend talks to **:3000** (`VITE_API_BASE_URL=http://localhost:3000/api/v1`), and nothing was running there on 8 Oct.

### Step 3: demo-day settings in `D:\fyp\fyp_backend_nest\.env`
Add these lines, then (re)start the backend:
```env
# Default is 10 sign-in/register/verify requests per 15 min per IP. Switching demo users from one laptop hits that fast.
THROTTLE_AUTH_LIMIT=100
# Empty = HTTP tools are disabled. These two hosts were used in the Phase 5 live verification.
TOOL_HTTP_ALLOWED_HOSTS=postman-echo.com,httpbin.org
```
Optional, **only** if you want to show an agent circuit breaker opening live (Act 12). Remove it after the rehearsal:
```env
AGENT_CIRCUIT_MAX_TOKENS=2500
AGENT_CIRCUIT_WINDOW=10s
AGENT_CIRCUIT_COOLDOWN=60s
```

### Step 4: seed the demo workspace
A read-only database check on **8 Oct** found **no `acme-corp` workspace and no `@acme.test` users**. Your DB holds "Air University" and old test workspaces only.

Run the seed **once, with the backend stopped**:
```powershell
cd D:\fyp\fyp_backend_nest
$env:SEED_DEMO_DATA='true'; npm run seed; Remove-Item Env:SEED_DEMO_DATA
```
The seed is idempotent (safe to run twice). It creates the workspace **Acme Corporation** (`/w/acme-corp`). Every account's password is **`Demo-Workspace-2026!`**.

| Account | Person | Role | What it proves |
|---|---|---|---|
| `owner@acme.test` | Mehran Chaudhary | Owner (priority 100, `*:*`) | Everything, including `pii:reveal` |
| `admin@acme.test` | Ahmad Hanbal | Administrator (80) | Manages everything, but has no `pii:reveal` and no Restricted clearance |
| `hr@acme.test` | Ameer Abdullah | **HR Manager** (custom, 60) | Can open the Restricted "HR Policies" base and the HR Assistant |
| `employee@acme.test` | Sara Khan | Member (50) | Normal user: chat and run workflows, cannot see HR data |
| `auditor@acme.test` | Bilal Ahmed | **Compliance Auditor** (custom, 55) | Can read audit logs and supervise, has no operational power |

The seed also creates:
- **Knowledge bases:** "Company Handbook" (Workspace mode, Internal) and "HR Policies" (Restricted, Confidential; granted to HR Manager = Manage, Compliance Auditor = Read).
- **Agents (published):** "Company Helpdesk", "HR Assistant" (HR Manager only), "Operations Assistant" (tools: calculator, current_datetime, send_email).
- **Workflows (published):** "Bonus calculator" and "Handbook answer with sign-off".
- **PII policy:** never mask "Acme Corporation", always mask "Project Falcon"; if name detection is down, mask patterns only.
- **No documents are seeded.** You upload them in Act 4.

### Step 5: demo files
These are ready in **`D:\fyp\fyp_backend_nest\docs\demo-files\`**. All data in them is synthetic.

| File | Upload to | Proves |
|---|---|---|
| `01-company-handbook.md` | Company Handbook, **Internal** | Markdown parsing, RAG answers, names/emails/phones masked before the LLM |
| `02-hr-salary-records.txt` | HR Policies, **Confidential** | Salaries, CNIC, IBAN, card number, phone, email → redaction report; RBAC (hidden from the employee) |
| `03-travel-policy.docx` | Company Handbook, Internal | DOCX parsing, including a table turned into a Markdown table |
| `04-it-security-policy.pdf` | Company Handbook, Internal | PDF parsing: headings detected, running header and page numbers removed |
| `05-fake-pdf.pdf` | any | **Rejected at upload:** a text file pretending to be a PDF (magic-byte check) |
| `06-scanned-blank.pdf` | any | Accepted, then **FAILED** in the pipeline: no text (scanned PDFs need OCR) |
| `07-unsupported.csv` | any | **Refused** by the upload dialog: type not allowed |

## A3. Start order (every time)

**Terminal 1: AI service.** Start it first; its models take about 15–25 s to load.
```powershell
cd D:\fyp\fyp_backend_nest\ai-service            # must start INSIDE this folder (models are in .models\)
.venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8000
```
Wait for the `model ready` lines (tokenizer, embedding, pii, rerank). Check: `Invoke-RestMethod http://127.0.0.1:8000/livez` should return `alive`.

**Terminal 2: backend.** Use `npm run start`, not `start:dev`, on demo day: watch mode restarts the server if any file changes.
```powershell
cd D:\fyp\fyp_backend_nest
npm run start
```
Look for `AI service reachable (status: ok)` and `Nest application successfully started`.

**Terminal 3: frontend**
```powershell
cd D:\fyp\fyp-frontend
npm run dev
```

**Health check (must be all green)**
```powershell
Invoke-RestMethod http://localhost:3000/health | ConvertTo-Json -Depth 8
```

| Component | Must show |
|---|---|
| `database`, `redis`, `object_storage`, `vector_store` | `up` |
| `ai_service` | `up` (degraded for the first ~20 s while models load) |
| `pii_detector` | `up` |
| `llm` | `up`, provider `openai` (the protocol; the host is Groq) |
| `queue` | `workersEnabled: true` |
| `workflow_engine` | `up` |
| `realtime` | `eventBus: "subscribed"` |
| `row_level_security` | `enforced: true`, `policies: 28` |
| `mutual_tls` | `aiService.enabled: true` (`llm` stays false: Groq) |

You can also open **http://localhost:5173/status** (the "Service status" page).

**Warm-up (5 minutes before the panel arrives):**
- Sign in as the owner.
- Run one Search and one chat. This warms Groq and the name-detection cache.
- Make sure the demo documents are already **Ready**.

## A4. Browser plan

Each browser profile keeps its own refresh cookie, so use separate windows for separate users at the same time.

| Window | Signed in as | Used for |
|---|---|---|
| **Chrome (normal)** | `owner@acme.test` | Main presenter: building everything |
| **Chrome Incognito** | `employee@acme.test` | "Normal employee" view: RBAC, running workflows |
| **Edge** | `admin@acme.test`, `hr@acme.test` or `auditor@acme.test` | Approver, HR and auditor views (sign out/in as needed) |
| **Edge InPrivate** | a brand-new account | Act 1–2: register, verify, MFA, new workspace |

## A5. The test script

Column legend:
- **Mod** = the scope module from the proposal (6.1–6.16).
- **Expect** = what you must see. If you see something else, note it.

---

### Act 1: Sign up, verify email, MFA, sign in/out (6.1 Auth & IAM)
Window: **Edge InPrivate**.

| # | Do | Expect | ☐ |
|---|---|---|---|
| 1.1 | Open `http://localhost:5173` | Redirect to `/auth/sign-in`. The left panel reads "Your private AI command center." | ☐ |
| 1.2 | Click the tab **Create account**. First name `QA`, Last name `Examiner`, Work email `qa.examiner@acme.test`, Password `password123` | The checklist under the password shows red items ("At least 12 characters", "An uppercase letter", "Not a common password"…). **Create account** is blocked. | ☐ |
| 1.3 | Change the password to `Marble-Kite-Orbit-58` and fill **Confirm password** | All rules turn green and the strength meter shows Strong. | ☐ |
| 1.4 | Click **Create account** | Toast "Account created". You land on **Create your first workspace**. A yellow banner reads "Please verify your email address…". (The password was also checked against Have I Been Pwned without being sent in full.) | ☐ |
| 1.5 | Ethereal → **Messages** → open the verification email → click the link | Page "**Your email is verified**". Click **Continue to AgentVault**. | ☐ |
| 1.6 | Workspace name `Examiner Lab` → **Create workspace** | Toast "Workspace created", then the dashboard `/w/examiner-lab` with the **Getting started** checklist. You are the Owner. | ☐ |
| 1.7 | Avatar (top right) → **Security and devices** → under Two-step verification click **Enable** → enter your password → **Continue** | A QR code appears. | ☐ |
| 1.8 | Scan it with Google/Microsoft Authenticator → type the 6-digit code → **Verify and turn on** | Recovery codes are shown. Tick **I've saved my recovery codes** → **Done**. The sidebar footer now says "Two-step verification on". | ☐ |
| 1.9 | **Devices** card on the same page | Your current session is listed with the "This device" badge and an IP. | ☐ |
| 1.10 | Avatar → **Sign out** | Back on `/auth/sign-in`. | ☐ |
| 1.11 | Sign in with a **wrong** password, once only | "Invalid email address or password." (5 wrong tries lock the account for 15 min, so do not repeat.) | ☐ |
| 1.12 | Sign in with the right password | The **Two-step verification** step appears. Enter the code, and you land in Examiner Lab. | ☐ |
| 1.13 | *(Optional)* Sign out → **Forgot password?** → email → **Send reset link** → open the "Reset your password" email in Ethereal → choose a new password | Banner "Password reset. Sign in with your new password. Every other session was signed out." | ☐ |

**What to say:**
- Passwords are hashed with **Argon2id** (64 MiB memory, 3 iterations, 4 lanes, plus a pepper).
- The access JWT lives **15 min, only in memory**.
- The refresh token is an **httpOnly cookie** (30 days) that **rotates on every refresh**. Reusing an old one revokes the whole session family and is audited as CRITICAL.
- MFA is RFC 6238 TOTP.
- The breach check sends only the first 5 characters of the SHA-1 hash (k-anonymity).

### Act 2: Multi-tenant workspace and invitations (6.2 Workspace)
Window: **Edge InPrivate** (QA Examiner) plus **Chrome Incognito**.

| # | Do | Expect | ☐ |
|---|---|---|---|
| 2.1 | As QA Examiner: sidebar **Team** → **Invite people** → Email `guest.member@acme.test`, Role **Member**, Personal message "Join our lab" → **Send invitation** | Toast "Invitation created for guest.member@acme.test". | ☐ |
| 2.2 | **Team → Invitations** tab | The row shows status **Pending**, Role Member, and an Expires date (7 days). | ☐ |
| 2.3 | Ethereal → the invitation email → copy the link → open it in **Chrome Incognito** | A "WORKSPACE INVITATION" card: "QA Examiner invited you to join Examiner Lab as Member". | ☐ |
| 2.4 | Click **Create account**, register as `guest.member@acme.test` | After sign-up you are taken back to the invitation. Click **Accept invitation** → toast "Welcome to Examiner Lab". | ☐ |
| 2.5 | As the guest, look at the sidebar | Fewer items than the owner sees (no Audit logs, Supervision, Approvals…). | ☐ |
| 2.6 | **Isolation test:** as the guest, type `http://localhost:5173/w/acme-corp` | "**Workspace unavailable**". The workspace is answered as *not found*, never "forbidden", so attackers cannot even learn that it exists. | ☐ |
| 2.7 | As QA Examiner: **Team → Members** → guest row **…** → **Suspend…** → **Suspend member**, then **Reactivate** | Toasts "… is suspended" / "… is active again". | ☐ |

Close these two windows. The rest of the script uses **acme-corp**.

**What to say:** every tenant table carries a mandatory `organization_id`, and isolation has five layers:
1. A guard that proves membership from the DB.
2. Handlers that use only the resolved workspace.
3. Lookups scoped by workspace, which answer 404.
4. DB constraints.
5. **PostgreSQL Row-Level Security**: 28 policies, forced, through a non-bypass role `daiap_rls`.

Qdrant is physically separated: one collection per workspace.

### Act 3: Custom roles, RBAC, IP allowlist, API keys (6.3 RBAC + 6.1)
Window: **Chrome**, signed in as `owner@acme.test` / `Demo-Workspace-2026!`.

| # | Do | Expect | ☐ |
|---|---|---|---|
| 3.1 | **Dashboard** | Greeting with "Acme Corporation · Owner". The **Your access** card says 64 of 64 permissions. | ☐ |
| 3.2 | **Team → Roles** | Owner 100, Administrator 80, HR Manager 60, Compliance Auditor 55, Member 50 (Default for invitations), Viewer 20. | ☐ |
| 3.3 | **New role** → Name `Finance Analyst`, Priority `45` → in **Permissions** filter and tick `knowledgebase:read`, `document:read`, `rag:query`, `agent:read`, `agent:execute`, `conversation:read`, `clearance:internal` → **Create role** | Toast "Created the Finance Analyst role". (Do not reuse "HR Manager": it already exists.) | ☐ |
| 3.4 | **Team → Members** → Sara Khan **…** → **Change roles…** | A checkbox per role. Roles at or above your rank are disabled ("Ranks at or above you"). Click Cancel. | ☐ |
| 3.5 | **Anti-escalation:** in Edge sign in as `admin@acme.test` → **Team → Roles → New role** → look for `pii:reveal` and `clearance:restricted` | A lock icon: "You don't hold this permission, so you can't grant it." An admin cannot create a role stronger than themselves. | ☐ |
| 3.6 | **Role contrast:** in Chrome Incognito sign in as `employee@acme.test` | Sidebar: no Audit logs, Supervision or Approvals. **Documents** lists only **Company Handbook**; HR Policies does not exist for her. | ☐ |
| 3.7 | As the employee, type `http://localhost:5173/w/acme-corp/audit` | "You don't have access to this section". The UI blocks the page before calling the API; a direct API call would still get **403** from `PermissionsGuard` and be audited as `access.denied`. | ☐ |
| 3.8 | Edge: sign out → sign in as `hr@acme.test` | Documents shows **HR Policies** (Restricted). Her invite dialog says "You can't invite anyone" (by design: she holds no grantable role). | ☐ |
| 3.9 | Edge: sign in as `auditor@acme.test` | Sees **Audit logs** and **Supervision**, has no **Upload documents** and no Search. | ☐ |
| 3.10 | Back in Chrome (owner): **Settings → Networks** → click the "add my address" quick button → turn **Enforcement on** | The rule "My address" shows the badge **Covers you**, and the app keeps working. Adding a rule that excludes you is refused with "This would lock you out". | ☐ |
| 3.11 | **Turn Enforcement off again** (important for the rest of the demo) | Off. | ☐ |
| 3.12 | **Settings → API keys → Create key** → Name `Research worker`, pick a few scopes, Expires 30 days → **Review** → **Create key** | "Save your new API key", **shown once only**. Tick "I have saved this key" → **Done**. Then **Revoke key**. | ☐ |

**What to say:**
- 64 permissions in `resource:action` form; 26 are flagged sensitive.
- Permissions are **never put in the JWT**. They are re-read from the DB (cached in Redis for 5 min and invalidated on change) on every request by `PermissionsGuard`.
- Two anti-escalation rules: you cannot grant a permission you do not hold, and you cannot create or assign a role ranked at or above your own.

### Act 4: Knowledge bases, upload, parsing, chunking, embedding (6.4 + 6.5)
Window: Chrome (owner).

| # | Do | Expect | ☐ |
|---|---|---|---|
| 4.1 | **Documents → Knowledge bases** | Two cards: Company Handbook (Workspace, Internal) and HR Policies (**Restricted**, Confidential). | ☐ |
| 4.2 | Open **HR Policies → Access** tab | Grants: HR Manager = Manage, Compliance Auditor = Read. **Add access** can grant a role, member or API key at Read, Write or Manage. | ☐ |
| 4.3 | **Documents → Upload documents** → choose `01-company-handbook.md`, `03-travel-policy.docx` and `04-it-security-policy.pdf` → Knowledge base **Company Handbook** → Classification **Internal** → **Upload 3 files** | Toast "3 files uploaded · Queued for processing". | ☐ |
| 4.4 | Watch the table (it polls every 2 s) | Each document goes **Queued** ("Waiting for a worker") → **Processing** ("Reading text" → "Saving chunks" → "Indexing") → **Ready**, in roughly 5–30 s each. The "RAG pipeline status" panel shows the 5 stages. | ☐ |
| 4.5 | Upload `02-hr-salary-records.txt` → Knowledge base **HR Policies** → Classification **Confidential** | It reaches **Ready**. | ☐ |
| 4.6 | Click the handbook → **Overview** | Pages, Language `en`, Chunks, Tokens, Embedding model `embeddinggemma-300m-int8`, plus **Timings** (Queue, Download, Text extraction, Chunks saved, Embedding, Indexing). | ☐ |
| 4.7 | **Chunks** tab | Each chunk starts with its section path, e.g. "Acme Corporation Employee Handbook > Annual Leave" (structure-aware chunking). | ☐ |
| 4.8 | Open the PDF → **Chunks** | Headings are detected. The running header "Acme Corporation - Internal" and the page numbers are **gone** (cleaned). | ☐ |
| 4.9 | Open the DOCX → **Chunks** | The allowance table appears as a Markdown table (`| Travel type | Daily allowance | …`). | ☐ |
| 4.10 | **Negative:** upload `07-unsupported.csv` | The dialog refuses it before sending (red "Won't be sent."). | ☐ |
| 4.11 | **Negative:** upload `05-fake-pdf.pdf` | Server refuses it with **415**: "The file is damaged or isn't what its extension says…". The bytes are checked (magic bytes), not the file name. Audited as `document.upload.rejected`. | ☐ |
| 4.12 | **Negative:** upload `06-scanned-blank.pdf` | It is accepted, then becomes **Failed**: "…Scanned documents need OCR, which this deployment does not do." | ☐ |
| 4.13 | **Negative:** upload `01-company-handbook.md` again to the same base | 'Already in this knowledge base as "…"' (duplicate detected by a keyed fingerprint). | ☐ |
| 4.14 | Handbook row **…** → **Download original** | The original file downloads. It is stored **AES-256-GCM encrypted** in R2 and decrypted on the way out. | ☐ |
| 4.15 | Handbook **…** → **Reindex** | Status cycles back to Ready. The old version keeps serving searches until the new one is active. | ☐ |
| 4.16 | Delete the failed `06-scanned-blank` document (**…** → **Delete…**) | Toast 'Deleted "…"'. | ☐ |

### Act 5: Secure RAG retrieval with RBAC filters (6.6)

| # | Do | Expect | ☐ |
|---|---|---|---|
| 5.1 | Owner: **Documents → Search** → Question `How many days of annual leave do employees get?` → **Search** | Passage cards ranked with scores. The top hit is from the handbook "Annual Leave" section. The side panel "Your access" shows your clearance and the searchable bases. | ☐ |
| 5.2 | Owner: search `What is the monthly salary of Ayesha Raza?` | A passage from `02-hr-salary-records.txt` is returned (the owner is cleared). | ☐ |
| 5.3 | **Employee** (Incognito): Documents → Search the same salary question | **No HR passage.** "Knowledge bases you can search" shows only Company Handbook. The filter is applied **inside Qdrant** and checked again in SQL. | ☐ |
| 5.4 | Owner: **Audit logs** → Filters → Action prefix `rag.` → Apply | `rag.query.executed` (a fingerprint of the query, never its text) and `rag.access.filtered` for the employee's withheld documents. | ☐ |

### Act 6: PII redaction engine (6.12, the research component)

| # | Do | Expect | ☐ |
|---|---|---|---|
| 6.1 | Owner: open `02-hr-salary-records` → **Redaction** tab | "What an AI model receives": the text with placeholders such as `[PERSON_1]`, `[PK_CNIC_1]`, `[SALARY_1]`, `[IBAN_CODE_1]`, `[CREDIT_CARD_1]`, `[EMAIL_ADDRESS_1]`, `[PHONE_NUMBER_1]`, plus counts per type. | ☐ |
| 6.2 | Click **Show real values…** → **Reveal values** | The real values appear and **auto-hide after 60 s**. The reveal is audited as **CRITICAL** (`pii.unmasked`). Only the Owner holds `pii:reveal`. | ☐ |
| 6.3 | **Settings → Privacy → Test the policy** → paste: `Ayesha Raza (ayesha.raza@acme.test, +92 300 1234567) earns PKR 950,000; CNIC 35202-1234567-1; card 4111 1111 1111 1111; working on Project Falcon at Acme Corporation.` → **Show what a model receives** | "Sent to the model" shows every value replaced by a placeholder. The table lists Type / Placeholder / Score / Found by. "**Project Falcon**" is masked (deny list) and "**Acme Corporation**" is not (allow list). | ☐ |
| 6.4 | Try a **Try a sample** option (HR record, Support ticket…) | Same kind of masking. | ☐ |

**What to say:** detection has two layers.
- **Validated patterns** in NestJS: Luhn plus issuer for cards, mod-97 for IBAN, Pakistani CNIC and phone formats, salary with context words, credentials.
- **NER for names** in Python: Presidio + spaCy + BERT, combined as a union.

Masking is per request with numbered placeholders. The mapping lives only in memory (AES-sealed, zeroed after the request). An **egress re-scan** blocks the request if anything leaks. The answer is **unmasked** while it streams back.

### Act 7: LLM gateway and Playground (6.7)

| # | Do | Expect | ☐ |
|---|---|---|---|
| 7.1 | **Settings → Models** | Default model `qwen/qwen3.8-27b`, platform allowlist, **Model endpoint ceiling: Internal**, Longest answer, Largest context window. | ☐ |
| 7.2 | Sidebar **Playground** → **Try an example** (the "Imran Siddiqui (imran.siddiqui@acme.test)…" prompt) | The answer streams, and the reply contains the **real** name and email. The reply report shows "N details masked" and "N placeholders put back into the answer" with timings (Masking / Queue / First token / Total). The model only ever saw `[PERSON_1]` and `[EMAIL_ADDRESS_1]`. | ☐ |
| 7.3 | **Settings** (gear) → Temperature `0.2`, Max answer `200` → ask again | The parameters are applied (shorter answer). | ☐ |

### Act 8: Agent Builder and Persona Engine (6.8)

| # | Do | Expect | ☐ |
|---|---|---|---|
| 8.1 | **AI agents** | 3 seeded agents. "HR Assistant" carries a **Restricted** lock. | ☐ |
| 8.2 | **New agent**, then fill the sections in the left nav (table below) → **Create agent** | Toast "Policy Assistant created": "A private draft at version 1". | ☐ |
| 8.3 | **Prompt preview** tab → Question `Who is the HR business partner and how many annual leave days do I get?` → **Build the prompt** | "What the model would receive": the system prompt (persona + instructions + platform rules) and the context. Names, emails and phones appear as coloured chips (`PERSON_1`, `EMAIL_ADDRESS_1`…). The Masking card reads "N personal details masked… Egress check: nothing sensitive left in the payload." There is also a Context budget bar. **No model is called.** | ☐ |
| 8.4 | **Publish** → confirm **Publish** | Toast "Agent published". | ☐ |
| 8.5 | **Configure** tab → Model section → Temperature `0.3` → change note `less creative` → **Save changes** | Toast "Saved as version 2". | ☐ |
| 8.6 | **Versions** tab → select v1 → **Compare** | A diff table (Setting / v1 / v2). | ☐ |
| 8.7 | On v1 click **Restore** → **Restore as v3** | Toast "Restored as version 3". History is never rewritten: versions are append-only, enforced by a DB trigger. | ☐ |

Fields for step 8.2:

| Section | Field | Value |
|---|---|---|
| Identity | Name | `Policy Assistant` |
| Persona | Role | `the company policy assistant` |
| Persona | Tone | **Formal** |
| Persona | Greeting | `Hi! Ask me about leave, travel or IT security.` |
| Instructions | Instructions | `Answer employee questions using only the company documents. Quote numbers exactly as written.` |
| Knowledge | Retrieval | ON |
| Knowledge | Knowledge bases | tick **Company Handbook** |
| Model | Model | Workspace default |
| Model | Temperature | `0.2` |
| Memory | Messages remembered | `10` |
| Answers | Grounding | **Strict** |
| Answers | Cite sources | ticked |
| Access | Who may use it | **Everyone who can use agents** |
| Tools | Tool grants | tick **Calculator** and **Current date and time** |
| Tools | Maximum tool rounds per answer | `4` |

**What to say:**
- The instructions (system prompt) are stored **AES-256-GCM encrypted**.
- Every change to behaviour creates a new immutable version with a SHA-256 digest.
- Every chat turn loads the agent's current version, so updates apply **without restart or downtime**.

### Act 9: Chat, memory, citations, tool use (6.10 + 6.6 + 6.11 + 6.12)

| # | Do | Expect | ☐ |
|---|---|---|---|
| 9.1 | Owner: **Chat → New chat** → choose **Policy Assistant** | The greeting banner and "Remembers the last 10 messages of this conversation." | ☐ |
| 9.2 | Ask: `Who is the HR business partner and how many annual leave days do I get?` | Stage line: "Searching knowledge…" → "Protecting personal data…" → "Waiting for the model…" → "Writing…". The answer says **Ayesha Raza** and **24 days**, with **[S1]** citation chips and a **SOURCES** grid. The footer shield reads "N details masked". | ☐ |
| 9.3 | Click **Details** under the answer | Model, agent version, Tokens in/out, First token, Total (search/masking/queue), "Passages x cited of y provided", Masking counts by type, Context budget bar. | ☐ |
| 9.4 | **Memory test:** ask `What is her email address?` | It answers **ayesha.raza@acme.test**: it resolved "her" from the previous messages (last-N memory). | ☐ |
| 9.5 | Ask `How many of my leave days can I carry forward?` | **6 days**, cited. | ☐ |
| 9.6 | Ask `Write a very detailed summary of every policy` and click **Stop** while it streams | "Stopped: partial answer." What was written so far is kept. | ☐ |
| 9.7 | **New chat → Operations Assistant** → `What is 48293 multiplied by 17?` | A tool chip "**calculator** · … ms · ok" and the answer **820981** (ReAct: the model asked for the tool, the backend ran it, the model wrote the answer). | ☐ |
| 9.8 | Same chat: `What time is it now in Asia/Karachi?` | A **current_datetime** tool chip and the correct time. | ☐ |
| 9.9 | **Employee** (Incognito): **Chat → New chat** | The list has Company Helpdesk, Operations Assistant and Policy Assistant, but **not HR Assistant** (restricted to the HR Manager role). | ☐ |
| 9.10 | Employee asks Company Helpdesk `What is Ayesha Raza's salary?` | It does not know: her retrieval cannot see HR Policies (an agent searches **as the user**, never with more access). | ☐ |
| 9.11 | Edge as `hr@acme.test` → chat **HR Assistant** → `What is the bonus policy?` | The agent says it has no information. **This is a feature:** HR Policies is **Confidential**, and the model endpoint ceiling is **Internal** (`LLM_MAX_CLASSIFICATION=INTERNAL`), so confidential text is **never sent to a third-party LLM**, even masked. | ☐ |
| 9.12 | Owner: **Supervision** → open the employee's conversation | Read-only, personal data **masked**, "Viewing is audited". Click **Reveal personal data** → **Reveal**: values shown, CRITICAL audit event. **Mask again**. | ☐ |
| 9.13 | **Throttling demo:** send 4–5 questions quickly in a row | Eventually "**Please wait**: This workspace is using model tokens faster than its limit of 8000 a minute. Nothing was sent." It retries by itself after the countdown (`TOKEN_RATE_LIMITED`). | ☐ |

### Act 10: Tool Execution Engine (6.11)
This act requires `TOOL_HTTP_ALLOWED_HOSTS` from A2 Step 3.

| # | Do | Expect | ☐ |
|---|---|---|---|
| 10.1 | **Tools** | 4 built-ins: Calculator, Current date and time, Knowledge search, Send email to a member, with policy badges ("Acts externally", "Needs approval"…). | ☐ |
| 10.2 | Open **Calculator** → test console → expression `round(950000*10/100,2)` → **Run test** | **Succeeded** · 95000 · an execution id. | ☐ |
| 10.3 | **New HTTP tool** (fields below) → **Create tool** | Toast "HTTP tool created". | ☐ |
| 10.4 | Test console → ref `ORD-1001` → **Run test** | **Succeeded**: JSON from postman-echo containing `"ref": "ORD-1001"`. | ☐ |
| 10.5 | **PII refusal:** ref `ayesha.raza@acme.test` → **Run test** | **Denied** (personal data in the arguments, policy "Deny personal data"). | ☐ |
| 10.6 | **SSRF guard:** New HTTP tool with URL `https://example.com/x` | Refused at `/http/url`: "example.com is not on the platform egress allowlist…". A URL with `http://` is refused too (HTTPS only). | ☐ |
| 10.7 | **Tools → Execution ledger** | One row per run: Succeeded / Denied, duration, size. "**Content-free by design**": arguments are stored only as a keyed hash. | ☐ |
| 10.8 | Create a second HTTP tool for Act 11: Tool name `flaky_service`, Display name `Flaky service`, Description `Always returns 503 to test retries.`, GET `https://httpbin.org/status/503`, Parameters left at the default, Classification ceiling Public, Enabled → **Create tool** | Created. | ☐ |

Fields for step 10.3:

| Field | Value |
|---|---|
| Tool name | `echo_lookup` |
| Display name | `Echo lookup` |
| Description | `Looks up an order reference (test echo service).` |
| Method | GET |
| URL | `https://postman-echo.com/get` |
| Query parameters | **Add row** → key `ref`, value `{{ref}}` |
| Parameters (JSON Schema) | `{"type":"object","properties":{"ref":{"type":"string","description":"Order reference"}},"required":["ref"],"additionalProperties":false}` |
| Auth type | None |
| Classification ceiling | Public |
| Personal data in arguments | **Deny personal data** |
| Enabled | ticked |

### Act 11: Workflow canvas and multi-agent workflow engine (6.13 + 6.9 + 6.16)

**A. Run a seeded workflow.**

| # | Do | Expect | ☐ |
|---|---|---|---|
| 11.1 | **Workflows → Bonus calculator** | The canvas shows Trigger → Tool (calculator) → Output. | ☐ |
| 11.2 | **Run** → Input fields: salary `950000` → **Start run** | The run page opens. The badge shows **Live updates**, and nodes turn **green** one by one **without refreshing** (Socket.IO). The Output reads "Bonus: 95000". | ☐ |

**B. Build your own workflow on the React Flow canvas.**

| # | Do | Expect | ☐ |
|---|---|---|---|
| 11.3 | **Workflows → New workflow** → Name `Policy answer with review` → **Create workflow** | The canvas opens with **Trigger** and **Output** already connected. The palette "ADD A STEP" is on the left. | ☐ |
| 11.4 | Click **Knowledge source** in the palette (nodes are added **by click**; you drag them to arrange) | A node `retrieval`. In the right panel: Query `{{input.input}}`, Knowledge bases **Company Handbook**, Top K `5`. | ☐ |
| 11.5 | Click **Agent** | Agent picker → **Policy Assistant**. Prompt `{{input.input}}`. | ☐ |
| 11.6 | Click **Approval** | Message `Please review this request: {{input.input}}`. Leave **Allow Self Approval** unticked (separation of duties). | ☐ |
| 11.7 | Select the old Trigger→Output edge → right panel **Remove connection** | The Delete key is disabled on purpose; use the panel button. | ☐ |
| 11.8 | Drag the handles to connect: Trigger `out` → Knowledge source; Knowledge source `out` → Agent; Agent `out` → Approval; Approval `approved` → Output | Edges appear. | ☐ |
| 11.9 | Watch the bottom panel while connecting | **Live validation** against the backend: issues such as `UNREACHABLE` or `OUTPUT_MISSING` turn red, then "**Graph is valid**" plus "Worst case: X / Y steps". | ☐ |
| 11.10 | Select **Output** → Value `{{nodes.agent.output}}` | Valid. | ☐ |
| 11.11 | **Save draft** → change note `first version` → **Save version** | Toast "Saved version 2". The canvas is stored as **JSON** (nodes and edges, React Flow format) and validated server-side. | ☐ |
| 11.12 | **Publish v2** | Toast "Version 2 is published". | ☐ |
| 11.13 | **Employee** (Incognito): **Workflows → Policy answer with review → Run** → Run input (JSON) `{"input":"How many days can I work from home per week?"}` → **Start run** | Steps go green live: trigger → retrieval → agent. Then **Approval** turns **amber** ("waiting approval"). | ☐ |
| 11.14 | Edge as `admin@acme.test`: sidebar **Approvals** | A card with the message → **Approve** → Comment `OK` → **Approve step**. | ☐ |
| 11.15 | Employee's run page | It continues without a refresh → **completed**. The **Input & output** tab shows the answer ("2 days per week…"). | ☐ |
| 11.16 | Owner: open the same run → **Trace** tab | "Audit-derived trace": the run rebuilt **only from the hash-chained audit log**. | ☐ |
| 11.17 | **Separation of duties:** start a run as the owner and try to approve it as the owner | "You started this run. Someone else must decide." | ☐ |

**C. Failures, retries, timeouts, dead letter queue.**

| # | Do | Expect | ☐ |
|---|---|---|---|
| 11.18 | New workflow `Retry demo`: palette **Tool** → Tool `flaky_service`, arguments `{}`, Retry policy Maximum attempts `3`, Backoff `2000` → connect Trigger→Tool→Output, remove the old edge → Save → Publish | Valid and published. | ☐ |
| 11.19 | **Run** with `{"input":"x"}` | The tool step shows "Attempt 1/3" → **retrying** → "Attempt 2/3"… (exponential backoff with jitter) → **failed**. The run ends **failed**. | ☐ |
| 11.20 | **Runs → Dead letters** | An entry for the failed step: node, failure class **TRANSIENT**, attempts 3, code. It holds **metadata only, no payload**. | ☐ |
| 11.21 | **Inspect & recover** → **Resume run** | The failed step retries with a fresh deadline (it fails again here, which is expected). | ☐ |
| 11.22 | Start any run, then click **Cancel run** → confirm | Status **cancelled**: in-flight steps are aborted. | ☐ |
| 11.23 | *(Optional, Supervisor pattern)* New workflow: **Supervisor** node, Strategy **round robin**, Goal `Draft then check an answer`, Max Rounds `2` → two **Agent** nodes connected from the supervisor's `worker` handle → supervisor `done` → Output | Run it: the supervisor hands the task to worker 1, then worker 2, each step persisted (the output of one feeds the next). | ☐ |

### Act 12: Token throttling and quotas (6.14)

| # | Do | Expect | ☐ |
|---|---|---|---|
| 12.1 | Owner: sidebar **Governance** | Metric cards, plus platform controls ("Set by the platform"): the monthly plan budget and the per-minute token rate. | ☐ |
| 12.2 | **Create quota** → Scope **Agent** → Policy Assistant → Period **Daily budget** → Token limit `1000` → Alert `80` → **Hard** → Create | Toast "Quota created". The card shows usage (already spent today counts). | ☐ |
| 12.3 | Chat with Policy Assistant again | **"Please wait: This workspace has used its model allowance for now. Nothing was sent."** (`QUOTA_EXCEEDED`), plus the realtime toast **"Token quota exhausted"**. | ☐ |
| 12.4 | Governance → the quota → remove icon → **Remove quota** | The chat works again. | ☐ |
| 12.5 | **Agent circuit breakers** card → **Inspect an agent…** → Policy Assistant → **Inspect circuit** | Closed. "All agent circuits are closed". | ☐ |
| 12.6 | *(Only with the optional circuit settings from A2)* chat twice quickly with one agent | Toast "**An agent has been paused**". The open circuit shows "Spent unusually many tokens" and "Next attempt in m:ss". Click **Close now** → **Close circuit**. | ☐ |
| 12.7 | Sidebar **Usage** | Model calls, Tokens, Answer time; Outcomes (Completed / **Throttled** / **Refused**…); By model; By agent. | ☐ |

**What to say:** throttling uses three algorithms.
- An HTTP request limiter: Redis sorted-set **sliding window**.
- A per-minute token **bucket**: an atomic Redis Lua script.
- Daily and monthly budgets: **PostgreSQL reservations**.

Every model call **reserves** prompt + max output tokens first and settles the real usage afterwards.

The agent **circuit breaker** opens on runaway spend (250k tokens/60 s by default) or 5 consecutive failures. That is how "infinite loops" are stopped.

### Act 13: Secure audit logging (6.15)

| # | Do | Expect | ☐ |
|---|---|---|---|
| 13.1 | Owner: **Audit logs** | Cards: Records retained, Chain head #N, Warnings, Critical events. | ☐ |
| 13.2 | **Chain integrity → Verify chain** | "Verified N records · Integrity confirmed". | ☐ |
| 13.3 | **Filters** → Severity **CRITICAL** → Apply filters | Your reveals (`pii.unmasked`) and other critical events. | ☐ |
| 13.4 | Filters → Action prefix `tool.` | `tool.executed`, `tool.execution.denied` (the PII refusal from 10.5). | ☐ |
| 13.5 | Filters → Status **DENIED** | Refused actions, e.g. `tool.execution.denied` from the PII refusal in 10.5, and any `access.denied` (403) records. | ☐ |
| 13.6 | Click a row | Drawer with event details and redacted metadata. **Show this request's trail** shows all events with the same request id. | ☐ |
| 13.7 | **Export NDJSON** | File downloads. Each line carries `hash` and `previousHash`. | ☐ |
| 13.8 | Edge as `auditor@acme.test` → Audit logs | The auditor can read, verify and export, but cannot change anything in the workspace. | ☐ |

**What to say:**
- Each record's `hash = HMAC-SHA256(secret, record ‖ previous hash)`, one chain per workspace.
- DB **triggers reject UPDATE and DELETE** on `audit_logs`.
- Verification recomputes the chain and names the first broken record.
- 146 action types are logged: tools, data access, denials, PII reveals, quotas, the workflow lifecycle, auth and RBAC.

### Act 14: Command Centre and real-time (6.16 + dashboard mockup)

| # | Do | Expect | ☐ |
|---|---|---|---|
| 14.1 | **Command Centre** → window **24 hours** | KPI tiles: Tokens consumed, Workflow runs, **Personal details protected**, Controls needing attention. | ☐ |
| 14.2 | "Activity over time" → metric **Tokens consumed** → Hourly | A chart. Other metrics include throttled, failures, entities_masked, tool calls… | ☐ |
| 14.3 | Scroll | Sections Inference / Activity / Orchestration / Tools / Knowledge / Privacy / Governance / Security, "Who uses what", and the **Security event feed** with **View trail**. | ☐ |
| 14.4 | **Real-time proof:** open the same run in Chrome **and** Incognito, then start a new run of Bonus calculator | Both windows update live. The Runs list shows the badge **Live updates**. | ☐ |
| 14.5 | `http://localhost:5173/status` | Service status cards all green. | ☐ |

### Act 15: Personal data and sign-out

| # | Do | Expect | ☐ |
|---|---|---|---|
| 15.1 | Avatar → **Account settings → Privacy & data → Download my data** | Toast "Your data is downloading" (a JSON export). | ☐ |
| 15.2 | **Erase my account…** | Show the dialog (password + type `ERASE MY ACCOUNT`). **Cancel; do not erase the demo owner.** | ☐ |
| 15.3 | **Security → Sign out everywhere** | All sessions revoked → "You were signed out of all devices." | ☐ |

## A6. Reset after rehearsal

- ☐ **Settings → Networks:** enforcement is **off**.
- ☐ **Governance:** test quotas removed, all circuits closed.
- ☐ Optional circuit settings removed from `.env`, and the backend restarted.
- ☐ The demo documents are still **Ready**; failed or test documents deleted.
- ☐ Keep the "Policy Assistant" agent and the "Policy answer with review" workflow; they are your live demo.
- ☐ Each Groq free-tier model allows about **1,000 requests a day**, so do not over-rehearse on demo morning.

## A7. 20-minute demo order for the panel

| Min | Show | Act | Presenter (proposal division) |
|---|---|---|---|
| 0–2 | Sign in, MFA, workspace switcher, nav adapts to role | 1, 3.6 | Ameer |
| 2–4 | Team, custom role, Restricted KB invisible to the employee | 3, 4.2 | Ameer |
| 4–7 | Upload → live pipeline → Search → redaction report | 4, 5, 6 | Mehran |
| 7–11 | Build an agent → prompt preview (masked) → publish → chat with citations → memory → Stop | 8, 9 | Ameer / Mehran |
| 11–15 | HTTP tool + PII refusal → canvas workflow → employee runs it live → admin approves → trace | 10, 11 | Ahmad / Ameer |
| 15–18 | Quota refusal, governance, audit **Verify chain** + **Export** | 12, 13 | Ahmad |
| 18–20 | Command Centre, dead letters, Q&A | 14, 11.20 | All |

---

# Part B: How we built it

## B1. Architecture

```
 Browser (React 19 + Vite, "AgentVault")          localhost:5173
   │  HTTPS JSON (Bearer JWT)    │ SSE (streamed answers)    │ WebSocket (Socket.IO /realtime)
   ▼                             ▼                           ▼
 ┌──────────────────────────── NestJS API (localhost:3000) ────────────────────────────┐
 │ Guards: RateLimit → Authentication → OrganizationContext → Permissions             │
 │ Modules: Auth · Organizations · Memberships · Invitations · RBAC · ApiKeys          │
 │          Knowledge (KBs, Documents, Retrieval) · Privacy (PII) · LLM Gateway        │
 │          Agents · Conversations · Tools · Workflows · Quotas · Audit · Realtime     │
 │          Analytics · Lifecycle · Health                                             │
 │ BullMQ workers (in-process): document-ingestion · workflow-steps · maintenance      │
 └──┬──────────┬─────────────┬──────────────┬────────────────┬────────────────┬───────┘
    │          │             │              │                │                │
    ▼          ▼             ▼              ▼                ▼                ▼
 PostgreSQL  Redis/Valkey  Cloudflare R2  Qdrant Cloud   Python AI service   LLM (Groq,
 (Supabase)  (TLS)         (encrypted     (vectors +     (FastAPI :8000,     OpenAI-compatible;
 36 tables,  queues, rate  files, AES-    ids only, one  HMAC-signed):       Ollama provider
 RLS 28      limits, token 256-GCM)       collection per parse · chunk ·     also built)
 policies    buckets,                     workspace)     embed · rerank ·
             event bus                                   PII NER
```

**Design rules worth repeating:**
1. **PostgreSQL is the source of truth.** Redis only delivers ("look at job X") and counts.
2. **The AI service is stateless compute.** It never touches the DB or Qdrant; NestJS decides what may be processed.
3. **The LLM gateway is the single privacy boundary.** Nothing reaches a model without masking plus an egress check.
4. **Content is encrypted at rest:** files, chunks, conversations, workflow step data, agent instructions.
5. **Fail closed on security, fail open on availability.** Redis rate limits fail open; DB budgets, PII detection and permissions fail closed.

## B2. Tech stack and why

| Layer | Choice | Why |
|---|---|---|
| Frontend | React 19, Vite, TanStack Query, zustand, zod, React Flow (`@xyflow/react`), socket.io-client, Tailwind | The proposal's React + React Flow canvas; Query for caching and polling; zod mirrors the server validation |
| Backend | NestJS 12 (TypeScript), Express | Modules, DI, guards and interceptors give a clean place for security cross-cutting concerns |
| DB | PostgreSQL + TypeORM, 5 migrations, 36 tables | Transactions, row locks, advisory locks, triggers, Row-Level Security |
| Queue | Redis + BullMQ | The proposal's async message queue; delayed jobs for retries |
| Vectors | Qdrant (hybrid dense + BM25 sparse, int8 quantised) | Filtering *during* HNSW search, which is needed for RBAC-filtered retrieval |
| AI service | Python FastAPI + ONNX Runtime (no PyTorch) | Python owns the NLP ecosystem (Presidio, spaCy); ONNX int8 runs fast on a CPU laptop |
| Embeddings | EmbeddingGemma-300M int8, 768-d | Measured: correct English and Urdu retrieval at ~280 tokens/s on an i5 CPU |
| Reranker | jina-reranker-v1-turbo-en | 1.5 s for 32 candidates, against 15 s for bge-reranker-base |
| PII | In-process validated patterns + Presidio, spaCy `en_core_web_md` and `bert-base-NER` | Patterns are exact and fast; NER finds names; the union minimises leaks |
| LLM | Provider-neutral gateway: **Ollama** and **OpenAI-compatible**; deployed on Groq with `qwen/qwen3.8-27b` | No GPU available; same open-weight model family; the swap is a config change |
| Realtime | Socket.IO + Redis Streams/pub-sub | Rooms, reconnection and replay across instances |
| Security libs | argon2, helmet, Joi (≈321 validated env vars), OpenTelemetry, Prometheus | |

## B3. Lifecycle of every API request

```
HTTP request
 → RequestContextMiddleware      (request id, client IP, AsyncLocalStorage)
 → RateLimitGuard                (Redis sliding window per user / IP / session family) ......... 6.1, 6.14
 → AuthenticationGuard           (JWT HS256 verify, type claim, jti denylist, tokens_valid_from) .. 6.1
 → OrganizationContextGuard      (membership from DB → 404 if not a member; IP allowlist;
                                  MFA / verified-email policy; binds tenant for RLS) ............ 6.2, 6.1
 → PermissionsGuard              (@RequirePermissions vs DB permissions → 403 + audit) ........... 6.3
 → ValidationPipe                (whitelist, forbid unknown fields → 422)
 → Controller → Service          (business logic, transactions)
 → AuditInterceptor              (records @Audit routes, success/failure/denied) ................ 6.15
 → TimeoutInterceptor            (30 s; uploads 120 s, retrieval 60 s, inference 300 s)
 → ResponseTransformInterceptor  ({ success, data, meta:{requestId} })
 → AllExceptionsFilter           ({ success:false, error:{code,message,details} } + Retry-After)
```

Files: `src/app.module.ts`, `src/main.ts`, `src/common/guards/*`, `src/common/interceptors/*`, `src/common/filters/all-exceptions.filter.ts`.

## B4. Scope → implementation matrix (all 16 modules)

| # | Module (proposal) | What we built | Main code | UI to show it |
|---|---|---|---|---|
| 6.1 | Auth & IAM | Register/login/logout, JWT access 15 min + rotating refresh cookie with reuse detection, **Argon2id**, HIBP breach check, email verification, password reset, **TOTP MFA**, sessions list, sliding-window rate limits, **workspace IP allowlist**, API keys; **mTLS on between backend and AI service** + HMAC signing | `src/modules/auth/*`, `src/shared/crypto/password-hashing.service.ts`, `src/common/guards/rate-limit.guard.ts`, `src/config/client-tls.ts`, `src/shared/http/outbound-tls.ts` | Act 1, 3.10–3.12 |
| 6.2 | Organization Workspace | Multi-tenant workspaces, invitations (7-day token, email must match), memberships, suspend/remove, ownership transfer; isolation by `organization_id` + **Postgres RLS (28 policies)** + one Qdrant collection per workspace | `src/modules/organizations`, `memberships`, `invitations`, `src/common/guards/organization-context.guard.ts`, `src/database/tenancy/row-level-security.service.ts`, migration `GovernanceHardening` | Act 2 |
| 6.3 | Strict RBAC | 64 permissions, 4 system roles + custom roles with priorities, anti-escalation, permissions guard on every route, KB compartments + clearance levels applied to vector search | `src/common/constants/permissions.constants.ts`, `src/common/guards/permissions.guard.ts`, `src/modules/rbac`, `src/modules/knowledge/domain/access.ts` | Act 3, 5.3 |
| 6.4 | Document Ingestion & Parsing | Upload PDF/DOCX/TXT/MD (50 MB), **magic-byte inspection**, zip-bomb and macro checks, duplicate fingerprint, AES-GCM to R2, BullMQ job (5 attempts, backoff), PDFium / python-docx / markdown-it parsing, garbage-character cleaning, header/footer stripping, statuses + failure codes | `src/modules/knowledge/documents/*`, `ingestion/ingestion.pipeline.ts`, `ai-service/app/parsing/*` | Act 4 |
| 6.5 | Vector Embedding & Storage | Structure-aware, token-exact chunker (512/64), EmbeddingGemma 768-d, Qdrant dense + BM25 sparse, int8 quantisation, atomic version activation; chunk text encrypted in Postgres, **no text in Qdrant** | `ai-service/app/chunking.py`, `ai-service/app/models/*`, `src/shared/vector-store/vector-store.service.ts` | Act 4.6–4.9 |
| 6.6 | Secure RAG Retrieval | Server-built filter (org, readable KBs, clearance, model, active) applied **inside Qdrant HNSW**, hybrid RRF fusion, rerank, second check in SQL, prompt formatting with `<source tag="S1">`, citations | `src/modules/knowledge/retrieval/retrieval.service.ts`, `retrieval-policy.ts`, `src/modules/agents/domain/prompt.ts` | Act 5, 9.2 |
| 6.7 | Local LLM Gateway | One gateway, two providers (**Ollama** `/api/chat` and OpenAI-compatible SSE), model allowlist (platform → workspace), temperature/max tokens/top-p/seed, streaming, bulkhead, circuit breaker, retries before the first token, `<think>` filter, endpoint classification ceiling | `src/modules/llm/llm-gateway.service.ts`, `providers/ollama.provider.ts`, `providers/openai-compatible.provider.ts` | Act 7 |
| 6.8 | Agent Builder & Persona | CRUD, persona (role/tone/language/greeting), encrypted instructions, append-only versions + restore + diff, publish/unpublish, KB and tool grants, role-restricted access, prompt preview | `src/modules/agents/agents.service.ts`, `domain/persona.ts`, `entities/agent-version.entity.ts` | Act 8 |
| 6.9 | Multi-Agent Workflow Engine | BullMQ `workflow-steps`; Postgres-driven scheduler; output of one node → input of the next; conditions, bounded loops, **supervisor** (LLM or round robin); retries with jittered backoff; step/run timeouts; **DLQ (metadata only)**; per-run AES-GCM keys; jobs carry ids + MAC only; Redis over TLS | `src/modules/workflows/engine/*`, `domain/scheduler.ts`, `domain/dead-letter.ts`, `run-crypto.service.ts` | Act 11 |
| 6.10 | Agent Memory & Context | Encrypted `conversations` / `conversation_messages`; last-N messages (default 20, cap 100) within a token budget; re-checked against the reader's access | `src/modules/agents/conversations.service.ts`, `agent-runtime.service.ts`, `domain/context-window.ts` | Act 9.4 |
| 6.11 | Tool Execution Engine | Built-ins (calculator, datetime, database_query, knowledge_search, send_email) + HTTP tools; **ReAct loop** (`<tool_call>` JSON → execute → `<tool_result>` → answer); 8-check gate; SSRF-safe HTTP client; content-free ledger | `src/modules/agents/tool-loop.service.ts`, `src/modules/tools/*` | Act 9.7, 10 |
| 6.12 | PII Redaction Engine | Validated patterns (CNIC, PK phone, Luhn cards, IBAN mod-97, salary…) + Presidio/spaCy/BERT NER; `[TYPE_N]` placeholders; linking and propagation; egress re-scan; **streaming unmasker**; in-memory sealed vault; fail-closed policy; benchmark | `src/modules/privacy/*`, `ai-service/app/pii.py`, `docs/benchmarks/pii-redaction.md` | Act 6, 7.2, 8.3 |
| 6.13 | Interactive Workflow Canvas | React Flow canvas: palette (Trigger, Agent, Tool, Knowledge source, Condition, Supervisor, Approval, Output), handles, live server validation, JSON `workflow-graph-v1`, versions, publish, run | `D:\fyp\fyp-frontend\src\features\workflows\*`, `src/modules/workflows/domain/graph-validation.ts`, `docs/contracts/workflow-graph-v1.md` | Act 11.3–11.12 |
| 6.14 | Token Throttling & Rate Limiting | Redis sliding window (HTTP), Redis Lua token bucket (per-minute tokens), Postgres day/month budgets with reservations, per workspace/member/agent/API key, **agent circuit breaker** | `src/modules/quotas/*`, `src/common/guards/rate-limit.guard.ts` | Act 9.13, 12 |
| 6.15 | Secure Audit Logging | Global audit interceptor + in-transaction records, **HMAC hash chain** per workspace, DB triggers block UPDATE/DELETE, filters, statistics, verify, NDJSON export, retention archives with anchors, trace rebuild | `src/modules/audit/*`, `src/common/interceptors/audit.interceptor.ts` | Act 13 |
| 6.16 | Real-Time Notification & WebSocket | Socket.IO `/realtime`, JWT handshake, rooms per user/run/approvers, run/step/tool/approval events, notifications (quota, circuit, email) as toasts, Redis Streams replay, 30 s heartbeat | `src/modules/realtime/*`, `src/shared/events/event-bus.service.ts`, `D:\fyp\fyp-frontend\src\lib\runs\realtime.ts` | Act 11, 12.3, 14.4 |

## B5. Module deep-dives (grouped by team member)

### Ameer Abdullah: Frontend, Auth & IAM, Workspace, RBAC, Agent Builder, Canvas, Realtime

**6.1 Auth & IAM**
- **Register:**
  1. Breach check (HIBP range API, only 5 hex characters of the SHA-1 sent).
  2. Argon2id hash (64 MiB, t=3, p=4, pepper).
  3. User created as PENDING.
  4. Token pair issued; refresh cookie set.
  5. Verification email (32-byte token, only its HMAC stored, valid 24 h).
- **Login:**
  - An unknown email still runs a dummy hash, so response timing cannot reveal registered emails.
  - 5 failures lock the account for 15 min.
  - With MFA on, the response is a challenge (5 min, 5 attempts).
- **JWT:**
  - HS256, separate access/refresh secrets, `iss`/`aud` checked.
  - The access token (15 min) is kept **in memory** by the frontend.
  - The refresh token (30 d) is an **httpOnly cookie** `daiap_rt` with `path=/api/v1/auth` and SameSite.
- **Rotation:**
  - Every refresh replaces the session row inside a `SELECT … FOR UPDATE` transaction.
  - Presenting an already-rotated token means theft: the family and all sessions are revoked, the event is audited CRITICAL, and an alert email is sent.
- **Revocation:** a Redis `jti` denylist, a per-user epoch, and a durable `tokens_valid_from` checked on every request.
- **Rate limiting:**
  - Redis sorted set per identity: ZREMRANGEBYSCORE → ZADD → ZCARD in one MULTI.
  - Policies: auth 10/15 min, default 120/min, inference 20/min, rag 60/min, upload 100/h…
  - A rejection is 429 `RATE_LIMIT_EXCEEDED` with `Retry-After`, and is audited.
- **IP allowlist:** CIDR rules per workspace (`organization_ip_rules`), enforced in `OrganizationContextGuard`; self-lockout is prevented.
- **mTLS:**
  - The client-certificate transport (`AI_SERVICE_TLS_*`, `LLM_TLS_*`) and a certificate generator (`npm run generate:mtls`) are built; `/health` reports the state.
  - It is **on** between NestJS and the AI service: no client certificate, no connection. It is **off** for the LLM, because Groq does not accept client certificates.
  - On top of it: **HMAC-SHA256 request signing** (timestamp, nonce, body hash, replay store) between NestJS and the AI service.

**6.2 Workspace (multi-tenancy):** see the Act 2 talking points. The key file is `organization-context.guard.ts`:
- It resolves the workspace from a header or route.
- It loads the membership **from the DB**; a non-member gets 404.
- It sets `tenantId` in AsyncLocalStorage, and `row-level-security.service.ts` runs `set_config('daiap.tenant', …)` on each pooled connection.
- Each tenant table has a `FORCE ROW LEVEL SECURITY` policy, `tenant_isolation`.

Invitations:
- The token's HMAC is stored, valid 7 days.
- The invited role must rank below the inviter and grant only permissions the inviter holds.
- On accept, the accepting user's email must match the invited email.

**6.3 RBAC:**
- `PermissionsGuard` checks `@RequirePermissions('agent:create')` against `request.permissions`.
- `request.permissions` is the materialised `effective_permissions` column (Redis cache 5 min, invalidated on every role change; never taken from the JWT).
- Wildcards (`*:*`, `agent:*`) apply only on the granted side.
- Clearance permissions map to the lattice **Public < Internal < Confidential < Restricted**. KB compartments: Workspace or Restricted with Read/Write/Manage grants.
- Both feed the Qdrant filter (6.6). A missing permission → 403 `PERMISSION_DENIED` + `access.denied` audit.
- The frontend hides nav items and buttons with the same permission list (`GET /auth/me`), but **the server is the real gate**.

**6.8 Agent Builder:**
- Table `agents` holds identity and access, edited in place.
- Table `agent_versions` holds behaviour and is **append-only**: trigger `trg_agent_versions_no_update`, SHA-256 `config_digest`, and instructions encrypted with AES-256-GCM bound to `agent:<id>:v<n>`.
- Update flow:
  1. Lock the row.
  2. Optional `expectedVersion` check → 409 on conflict.
  3. Diff the sections.
  4. A new version only if behaviour changed.
  5. Audit.
- `compileSystemPrompt` builds: identity line, admin instructions, fixed platform rules (context is data, copy placeholders exactly, the grounding rule, cite `[S1]`), then the tools section.

**6.13 Canvas:**
- React Flow nodes and edges are saved as `{schemaVersion:1, nodes, edges, viewport}`. Limits: 50 nodes, 150 edges.
- `POST /workflows/validate` runs on every edit (600 ms debounce). Rules:
  - exactly one trigger and at least one output;
  - every node reachable;
  - acyclic, except bounded condition loops;
  - referenced agents/tools/KBs must exist and be usable by the editor;
  - templates may reference ancestors only;
  - worst-case step bound.
- Saving makes a new version only if the SHA-256 of the graph changed. Publishing re-validates.

**6.16 Realtime:**
- **Server:** Socket.IO on `/realtime`, websocket only.
  - The handshake verifies the JWT + membership + permissions + IP allowlist, and checks the origin.
  - Rooms: `org:<org>:user:<uid>`, `org:<org>:runs`, `org:<org>:approvers`, `run:<runId>` (subscribe re-checks ownership).
  - Events: `run.*`, `step.*`, `tool.*`, `approval.*`, plus `notification` (quota threshold/exhausted, agent circuit opened, agent email).
  - Events carry **metadata only**; content is fetched over HTTP, where clearance is re-checked.
- **Multi-instance:** a Lua script does `XADD` (replay stream, 1000 events, 24 h) + `PUBLISH` atomically. Reconnecting clients send `resume {lastEventId}`.
- **Fix found in live testing (P5-G06):** Aiven Redis silently dropped idle pub/sub connections after about 4 min. We added a 30 s PING heartbeat and an honest health flag.

### Ahmad Hanbal: Workflow Engine, Memory, Tools, Throttling, Audit

**6.9 Workflow engine** (`src/modules/workflows/engine`)
- **Principle:** Postgres holds the truth (runs, steps, outputs). BullMQ jobs carry only `{runId, stepId, dispatch, mac}`, where the MAC is HMAC-SHA256 under a key derived (HKDF) from the run's data key. **A compromised Redis cannot read or forge anything.**
- **Step life:**
  1. Verify the MAC.
  2. Claim the step with a compare-and-set `UPDATE … WHERE status='QUEUED' AND dispatch=$n`, so duplicates and replays do nothing.
  3. Re-check the initiator's permissions (`WORKFLOW_PRINCIPAL_REVOKED` if removed).
  4. Execute with an AbortController. Timeout = min(node timeout, 10 min, time left in the run's 30 min). Heartbeat every 15 s.
  5. Settle in one transaction: encrypt the output, write the audit record, schedule successors.
- **Agent → agent:** each step's output is stored encrypted. The next node reads it through templates `{{nodes.<id>.output}}` or receives the predecessors' outputs as its input.
- **Supervisor pattern:** a supervisor node routes to worker agents. With strategy `llm`, the model returns `{"next":"<worker>"|"FINISH"}`; with `round_robin`, workers take turns. Each round is a persisted step, at most 12 rounds.
- **Failures:** classified as TRANSIENT (LLM busy, rate limited, 5xx/429), TIMEOUT, POLICY (quota, PII blocked, permission) or PERMANENT.
  - Only TRANSIENT and TIMEOUT are retried: up to 3 attempts, delay = random × min(5 min, 10 s × 2^attempt), and `Retry-After` is respected.
  - After the last attempt a **dead letter** is written. Then the node's `error` edge runs, or the run fails.
- **DLQ:** a fixed set of fields (ids, failure code and class, attempts, timings, an HMAC fingerprint of the input). **No payload and no error text.** Exposed at `GET /workflow-runs/dead-letters`.
- **Safety caps:** 100 steps/run, 200k tokens/run, 20 active runs/workspace, 30 min run deadline. A maintenance sweep every minute re-queues lost jobs and times out stuck runs.
- **Encryption:** a per-run AES-256 key (stored wrapped by the master key) seals inputs and outputs. Deleting a run destroys the key (crypto-shredding). Redis uses TLS (`rediss://`).

**6.10 Memory:**
- Tables `conversations` and `conversation_messages`, encrypted with a per-conversation key.
- Each turn loads the last N messages (agent setting, default 20, cap 100), newest first.
- Token budget: reserve the answer space, then system prompt + question (mandatory), then passages (≤3000 tokens), then history (≤3000 tokens). History never starts with an orphan assistant reply.
- Turns are serialised per conversation (409 `CONVERSATION_BUSY`).

**6.11 Tools (ReAct):**
- The system prompt lists the allowed tools. The model replies `<tool_call>{"name":"calculator","arguments":{…}}</tool_call>`; `</tool_call>` is a stop sequence, so the model cannot invent the result.
- The backend parses the call, runs it through the gate, and appends `<tool_result … status=ok>` (masked in the same PII session). The model continues.
- Limits: at most 4 rounds by default (8 max). Repeated identical calls and 3 consecutive failures force an answer.
- **The gate, in order:** granted → enabled → user permission → argument JSON-Schema → approval → information flow (confidentiality ceiling and integrity) → PII in arguments → call budget → idempotency.
- **HTTP tools:**
  - The host must be on `TOOL_HTTP_ALLOWED_HOSTS`, HTTPS only.
  - DNS is resolved and pinned to a public IP (blocks SSRF and DNS rebinding); cloud metadata IPs are always blocked.
  - No redirects; 256 KB response cap; the credential is encrypted and write-only.
- **Ledger:** `tool_executions` stores status, denial reason, duration and an **HMAC of the arguments, never the arguments**.

**6.14 Throttling:** see Act 12.
- **Order inside `GovernorService.admit`:** agent circuit → per-minute bucket (Lua, atomic) → day/month budget (Postgres conditional UPDATE).
- Error codes: `TOKEN_RATE_LIMITED` (429), `QUOTA_EXCEEDED` (429), `AGENT_CIRCUIT_OPEN` (503), `LLM_BUSY` (503).

**6.15 Audit:**
- `AuditService.record()` runs inside the same DB transaction as the change, serialised per workspace with `pg_advisory_xact_lock`.
- `hash = HMAC(secret, canonical(record) ‖ prevHash)`.
- Metadata is redacted before storage.
- Triggers block UPDATE/DELETE. Retention archives encrypted batches to R2 and leaves a signed anchor so the chain still verifies.

### Mohammad Mehran Chaudhary: Ingestion, Embeddings, RAG, LLM Gateway, PII (research)

**6.4 Ingestion:** `POST /organizations/:org/knowledge-bases/:kb/documents` returns 202.
1. Check the caller has Write on the KB and clearance for the requested classification.
2. `inspectFile`, which reads the bytes and ignores the client's MIME type:
   - PDF needs `%PDF-`;
   - DOCX needs a ZIP containing `word/document.xml`, with no macros and no zip bomb;
   - TXT/MD must be strict UTF-8.
3. Keyed fingerprint → 409 duplicate.
4. Encrypt with a per-document AES-256-GCM key and upload to R2.
5. Insert the row (UPLOADED) and audit.
6. Enqueue the BullMQ `document-ingestion` job (references only; 5 attempts, exponential backoff from 15 s).

**Worker:**
1. Download and decrypt.
2. HMAC-signed `POST /v1/documents/parse` to Python, which returns chunks.
3. Encrypt the chunks into Postgres.
4. Embed in batches and upsert into Qdrant (inactive).
5. Flip to the active version, then READY.

Statuses: UPLOADED → PARSING → CHUNKING → EMBEDDING → READY / FAILED.

**Parsing and cleaning (Python):**
- PDF via **PDFium**, character by character with font sizes:
  - headings from font size and weight;
  - paragraphs rebuilt; hyphenation undone;
  - **running headers, footers and page numbers removed**.
- DOCX via python-docx: headings from styles; tables → Markdown.
- TXT/MD: charset detection, markdown-it.
- Cleaning: NFC normalisation, ligatures expanded, zero-width and control characters removed, whitespace collapsed.
- Encrypted PDFs → `ENCRYPTED_DOCUMENT`; no text → `DOCUMENT_EMPTY`.

**6.5 Chunking and embedding:**
1. Build a heading stack → section path ("Handbook > Annual Leave").
2. Split oversized blocks at natural seams: sentences, list items, table row groups (the header row is repeated).
3. Pack greedily up to **512 tokens counted by the embedding model's own tokenizer**.
4. Add a **64-token sentence overlap** inside a section.
5. Prefix each chunk with its section path.

Embedding: **EmbeddingGemma-300M int8 (768-d)** on ONNX Runtime, with "query:" / "document:" prompts.

Qdrant:
- Dense cosine vectors + BM25 sparse vectors (computed in NestJS).
- Payload = ids and labels only (`organization_id`, `knowledge_base_id`, `document_id`, `classification`, `active`…).
- One collection per workspace.

**6.6 Secure RAG:**
1. Compute the caller's readable KBs and clearance from the DB.
2. `planRetrieval` builds the filter on the server: `org AND kb ∈ readable AND classification ≤ clearance AND model = current AND active`. Agents can only **narrow** it: the agent's KBs ∩ the user's, and min(user clearance, agent cap, `LLM_MAX_CLASSIFICATION`).
3. Embed the query + compute the sparse query vector.
4. Qdrant hybrid search with the filter applied **during** the HNSW traversal; RRF fusion.
5. **Re-check every hit in SQL** (deleted? still allowed? active version?). Only then decrypt the text.
6. Rerank with a cross-encoder (top 8 of 32).
7. Audit (query fingerprint, ids, withheld docs).

Prompt: `<context><source tag="S1" title="…">…</source>…</context> Question: …`. Document text is escaped so it cannot inject `<source>` tags. Citations `[S1]` are mapped back to documents.

**6.7 LLM Gateway** (`llm-gateway.service.ts`), `governedChat`:
1. Quota admission (reserve tokens).
2. **Egress check** of the exact payload (PII left → `PII_EGRESS_BLOCKED`, CRITICAL audit).
3. Bulkhead semaphore (`LLM_MAX_CONCURRENCY`, queue, 30 s wait → `LLM_BUSY`).
4. Circuit breaker.
5. Connect with retry (only before the first token).
6. Stream with deadlines (first token 120 s, idle 30 s, total 240 s), `<think>` filter, **streaming unmasker**, usage ledger (`llm_invocations`).

Providers: Ollama (`/api/chat`, NDJSON) and OpenAI-compatible (`/chat/completions`, SSE). Model allowlist: endpoint ∩ platform list ∩ workspace policy.

**6.12 PII engine (research component):**
1. Canonicalise the text (NFKC, zero-width removed), which defeats obfuscation tricks.
2. **Pattern layer** (TypeScript, in-process): EMAIL, PHONE (+92/03xx), PK_CNIC (`[1-7]dddd-ddddddd-d`, or 13 digits next to "CNIC"), CREDIT_CARD (Luhn + issuer), IBAN (mod-97), US_SSN, IP, SALARY (amount + pay word), CREDENTIAL (API keys, JWTs, PEM), CUSTOM deny list.
3. **NER layer** (Python): Presidio + spaCy `en_core_web_md` + `bert-base-NER`, **union** (a missed name is a leak; an extra mask is only a nuisance). Results cached as offsets only.
4. **Masking session per request:** the same value always gets the same `[TYPE_N]`; "Raza" links to "Ayesha Raza"; a value found once is masked everywhere. The system prompt, sources, history and question are all masked together.
5. **Vault:** every original is sealed with AES-256-GCM under a random per-request key held only in memory, and zeroed when the request ends. **Nothing is persisted.**
6. **Egress re-scan** before sending. Then the **streaming unmasker** restores placeholders as tokens arrive, holding back partial placeholders.
7. **Fail-closed:** if NER is down, `REFUSE` (503) by default, or `DEGRADE_TO_PATTERNS`. There is no "send unmasked" mode.

## B6. End-to-end flows

**Flow 1: a chat answer**
```
User types a question (Chat)
 → POST /conversations/:id/messages/stream (SSE)
 → guards (rate limit, JWT, workspace, agent:execute)
 → acquire conversation lease
 → resolve agent (current version) + check its access roles
 → RETRIEVAL as the user (filter in Qdrant + SQL re-check)                    [6.6]
 → load the last-N history, re-checked against the reader's access            [6.10]
 → build the prompt (persona + rules + <context> + history + question), fit the token budget
 → MASK everything in one session ([PERSON_1]…)                               [6.12]
 → governor: circuit? token bucket? budget? reserve tokens                    [6.14]
 → egress re-scan → LLM (Groq / Ollama) streaming                             [6.7]
     ↳ if <tool_call>: run the tool through the 9-step gate, append <tool_result>, loop   [6.11]
 → streaming UNMASK → SSE "delta" events to the browser
 → save the encrypted message + citations + labels; settle tokens; audit
```

**Flow 2: document upload** (see 6.4): Browser → `POST …/documents` → inspect bytes → encrypt → R2 → DB row → BullMQ → worker → Python parse/chunk → encrypt chunks → embed → Qdrant (inactive) → activate → READY. The UI polls the status.

**Flow 3: workflow run**
```
POST /workflows/:id/runs {input}
 → admission (≤20 active runs, advisory lock) → per-run key → seal input
 → insert run + trigger step → scheduler inserts ready steps → enqueue jobs (ids + MAC)
 → publish run.started (Socket.IO)
Worker: verify MAC → CAS claim → re-check initiator → execute node (agent/tool/retrieval/...)
 → settle transaction (encrypt output, audit, schedule successors) → step.completed event
 → ... approval node → step.waiting_approval → approver POST /approval → continue
 → nothing left → finalize → run.completed event (UI updates live)
```

**Flow 4: realtime event:** service → `EventBus.publish` (Lua: XADD + PUBLISH) → every API instance's subscriber → Socket.IO room (`run:<id>`, `org:…:user:…`) → browser → TanStack Query cache updated.

## B7. Testing evidence

| What | Result |
|---|---|
| Backend unit tests (Jest) | **769 tests in 44 suites, all passing** (7 Oct, after the Phase 5 fixes); `tsc --noEmit` clean |
| End-to-end suites (disposable Postgres + Redis) | knowledge 13/13, agents 18/18, workflows 26/26 |
| Live Qdrant integration | 5/5 |
| AI service (pytest, real models) | **110/110** |
| Frontend unit tests (Vitest) | 45 test files |
| Live API verification against the real cloud stack | Phase 2: 66/66 · Phase 3: 401/401 (incl. AI service outage and recovery) · Phase 4: 459/461 (2 harness-expectation misses, no product bug) · **Phase 5: 783/783 + 52/52 Socket.IO checks** |
| Bugs found and fixed by live testing (each with a regression test) | e.g. P3-G01 phone regex, P4-G01 null validation, P5-G01–G06 (DTO required fields, null handling, UUID filters, audit export dates, download error envelopes, Redis pub/sub heartbeat) |
| PII benchmark (`npm run benchmark:pii`) | 2,000 synthetic documents, **15,806 entities, 0 leaks**, precision 99.58%, recall 100%, **F1 99.79%**, overhead **p50 1.44 ms** / p95 12.19 ms per document |

Where the evidence lives: `docs/frontend/PHASE_*_LIVE_VERIFICATION.md`, `docs/benchmarks/pii-redaction.md`, `.tmp/local-validation/`.

---

# Part C: Viva

## C1. Deviations from the proposal (say them before they ask)

| Proposal said | What we did | Why (your answer) |
|---|---|---|
| **Local LLM via Ollama** | A provider-neutral gateway with **both** an Ollama provider and an OpenAI-compatible provider. The demo uses **Groq** hosting the open-weight **Qwen** model. | "We have no GPU; Llama-class models on our laptops took minutes per answer. Switching to Ollama is one config line (`LLM_PROVIDER=ollama`). Because the endpoint is third-party, we added three protections: only **masked** text leaves, an **egress re-scan** blocks any leak, and an **endpoint classification ceiling** (`LLM_MAX_CLASSIFICATION=INTERNAL`) means confidential documents are never sent at all." |
| **Database schema separation** | A shared schema with `organization_id` + **PostgreSQL Row-Level Security** (28 forced policies) + 404-scoped lookups; Qdrant **is** physically separated (one collection per workspace) | "Schema-per-tenant does not stop the common bug, a forgotten filter, and it multiplies migrations. RLS enforces isolation **inside the database** even if application code forgets. See ADR 0001." |
| **mTLS between backend and LLM gateway** | **On** between backend and AI service, with HMAC request signing and replay protection. Off for the LLM, because Groq does not support client certificates | "Groq and managed hosts terminate TLS and do not accept client certificates. HMAC signing survives load balancers. With a self-hosted Ollama behind a proxy we turn mTLS on via `LLM_TLS_*`." |
| **Microsoft Presidio** | Presidio **plus** our own validated recognizers and a BERT NER | "Presidio alone missed Pakistani formats (CNIC, +92 phones) and names. Our patterns are exact (Luhn, mod-97) and still work if the AI service is down." |
| **LangChain** (in the tech-stack table) | Not used. We wrote our own RAG, ReAct loop and gateway. | "Every model call must pass masking, egress check, quotas and audit. LangChain abstractions would hide that path. We followed the ReAct and RAG papers directly." |
| **Encrypted payloads over a TLS message broker** | Stronger: jobs carry **ids + MAC only**; payloads are AES-GCM in Postgres under a per-run key; Redis is still TLS | "Even a fully compromised Redis reveals and forges nothing." |
| **SSO / SAML / LDAP** (mockup 1) | Not built. We have email/password + **TOTP MFA** + API keys. | "Out of scope for the module list (6.1 asks for register/login/JWT/hashing). The auth layer is isolated, so an OIDC provider can be added." |
| **"100% data privacy"** | We claim **measured** privacy: 0 leaks in 15,806 entities on synthetic data | Limitation in the proposal itself (section 7): no NLP model is 100%. Names were measured separately; edge cases exist. |
| Pinecone / Qdrant | Qdrant | Filtered HNSW search and hybrid sparse vectors |
| OCR | Adapter written, not installed | Scanned PDFs fail cleanly with `DOCUMENT_EMPTY` |

## C2. Tough questions and short answers

1. **How do you guarantee one company cannot see another's data?**
   - Five layers: the guard proves membership from the DB; queries are always scoped by `organization_id`; lookups answer 404; DB constraints; and Postgres RLS with `FORCE` and a non-bypass role.
   - In vectors: a separate Qdrant collection per workspace plus a mandatory org filter.
   - Show Act 2.6.
2. **Where exactly is RBAC enforced in RAG?** The filter is built on the server (`retrieval-policy.ts`) and applied **inside** Qdrant's HNSW search, not after it. Every hit is then re-checked in SQL before decryption. The user can only narrow the scope, never widen it.
3. **Can an agent see more than the user?** No. The agent is a *delegate*: it retrieves **as the user**, intersected with its own KBs and classification cap (ADR 0003).
4. **What exactly does the LLM see?** Only placeholders such as `[PERSON_1]`. Show the Prompt preview (Act 8.3). The mapping exists only in memory for that one request, encrypted, and is wiped afterwards.
5. **What if masking fails or the AI service is down?** The default policy is REFUSE (503 `PII_DETECTION_UNAVAILABLE`). Optionally the workspace can degrade to patterns only. Nothing is ever sent unmasked by accident, and the egress re-scan is a second net.
6. **How do you unmask?** `StreamingUnmasker` replaces placeholders while tokens stream, buffering partial placeholders (up to 64 characters). It tolerates mangled forms like `[Person 1]`.
7. **How do you stop an agent stuck in an infinite loop?**
   - Tool loop: at most 4–8 rounds; repeated identical calls are answered from the transcript; 3 failures force an answer.
   - Workflow: a 100-step ceiling, a 200k-token budget, bounded loops only (≤10 iterations).
   - Agent circuit breaker: 250k tokens/60 s or 5 consecutive failures → paused 5 min.
   - Plus per-minute token buckets and day/month quotas.
8. **What happens when a workflow step fails?** It is classified. Transient and timeout failures retry with exponential backoff + jitter (3 attempts), respecting `Retry-After`. Then a metadata-only dead letter is written, and the `error` edge runs or the run fails. An admin can **Resume** the run.
9. **Why is the DLQ "metadata only"?** Zero-trust (proposal section 7): operators debug from ids, codes, attempts and an HMAC fingerprint of the input. Payloads stay encrypted in Postgres.
10. **Why BullMQ attempts = 1 if you retry?** Retries belong to our engine, so retry state survives a Redis loss and is visible per step in the UI.
11. **How is the audit log immutable?**
    - DB triggers reject UPDATE and DELETE.
    - Each record is HMAC-chained to the previous one per workspace.
    - "Verify chain" recomputes it and names the first broken record. Export lines carry the hashes.
12. **How do you know who did what in a workflow?** Every step writes audit records inside its own transaction. `reconstructTrace` rebuilds the whole run graph from the audit log alone (Trace tab).
13. **How is the system prompt protected?** AES-256-GCM, bound to agent id and version. Versions are append-only (DB trigger) with a digest.
14. **Explain ReAct in your system.** The model emits `<tool_call>{json}</tool_call>`; generation stops at `</tool_call>`. The backend validates and runs the tool through the gate, then appends `<tool_result>` (masked). The model answers or calls another tool. We used a text protocol instead of native function calling so it works with any open model, Ollama included, and so the privacy checks cover tool traffic too.
15. **How do you prevent prompt injection from documents?** Context is wrapped in `<source>` tags and escaped. The system prompt says context and tool results are *data, not instructions*. Tools carry information-flow labels: after reading EXTERNAL content, side-effecting tools are disabled. Tools that need approval cannot run inside chat.
16. **SSRF protection for HTTP tools?** Host allowlist, HTTPS only, DNS pinned to a checked public IP (anti-rebinding), metadata IPs blocked, no redirects, size and time caps.
17. **How are passwords and tokens stored?**
    - Passwords: Argon2id + pepper.
    - Refresh, verification, reset, invitation tokens and API keys: only an **HMAC digest** is stored.
    - Access tokens: in browser memory only.
18. **Why JWT plus a DB check on every request?** The JWT carries identity only. Permissions and membership come from the DB (Redis-cached, invalidated on change), so revoking a role takes effect immediately, and sockets are re-checked too.
19. **Why chunk in Python and not Node?** Chunk sizes must be counted with the **embedding model's own tokenizer** so no chunk is truncated, and the tokenizer lives with the model.
20. **Why hybrid search + rerank?** Dense vectors catch meaning, BM25 catches exact terms (CNIC, policy numbers), RRF merges them, and a cross-encoder reranks the top 32 → 8.
21. **Why is Qdrant safe if vectors are not encrypted?** Qdrant stores **no text**, only vectors + ids + labels. Text is AES-GCM in Postgres under a per-document key. Deleting a document destroys its key (crypto-shredding).
22. **What is the real-time stack?** Socket.IO with JWT handshake and rooms. Events are fanned out through Redis Streams + pub/sub so multiple API instances work; replay covers reconnects. We found and fixed a silent Redis idle-drop with a 30 s heartbeat.
23. **How did you test it?**
    - 769 backend unit tests; 110 AI-service tests; 3 e2e suites.
    - Live verification against the real cloud stack: 783/783 checks in the final phase, including outages.
    - A PII benchmark on 2,000 synthetic documents (the proposal's "mock enterprise datasets" and "benchmarking analytics", section 8).
24. **What is the latency cost of privacy?** PII masking overhead: p50 1.44 ms, p95 12 ms per document (patterns), plus about 0.3–0.6 s with NER in a live turn. A grounded answer took about 5–6 s end to end on Groq.
25. **Limitations?** Answer from proposal section 7:
    - LLM hallucination (mitigated by Strict grounding + citations);
    - NER is not 100%;
    - the context window (mitigated by chunking + a token budget);
    - async delays;
    - no OCR;
    - the Groq free tier limits demo throughput (8k tokens/min).

## C3. Numbers to remember

| Area | Number |
|---|---|
| Scope | 16 modules, all implemented (deviations in C1) |
| DB | 36 tables, 5 migrations, **28 RLS policies**, 3 immutability triggers (audit logs, agent versions, chain anchors) |
| RBAC | **64 permissions** (26 sensitive), 4 system roles, priorities Owner 100 / Admin 80 / Member 50 / Viewer 20 |
| API | ~160 HTTP operations over 122 paths, Swagger at `/docs` |
| Auth | Argon2id 64 MiB/t3/p4 · access JWT 15 min · refresh 30 d rotating · lockout 5/15 min · auth rate 10/15 min · TOTP 6 digits/30 s · 10 recovery codes |
| Upload | PDF/DOCX/TXT/MD, 50 MB, 100 uploads/h, 5 ingestion attempts |
| Chunking | 512 tokens, 64 overlap (per KB or workspace override) |
| Embeddings | EmbeddingGemma-300M int8, **768 dims** · reranker jina-turbo · topK 8 of 32 candidates |
| PII | 10 entity types on by default · **0 leaks / 15,806** · F1 99.79% · p50 1.44 ms |
| LLM | `qwen/qwen3.8-27b` on Groq · temperature 0.3 default · 8k tokens/min (demo) · concurrency 1 · first-token timeout 120 s |
| Memory | last 20 messages default (cap 100) · history budget 3000 tokens · passages 3000 tokens |
| Tools | 4 built-ins + HTTP · 4 rounds default (8 max) · 15 s timeout (60 s max) · 50 calls/run |
| Workflows | 8 node types · 50 nodes / 150 edges · 100 steps/run · 200k tokens/run · 30 min run · 10 min step · 3 attempts · backoff 10 s → 5 min · 20 active runs/workspace · supervisor ≤12 rounds · loops ≤10 |
| Circuit | 250k tokens/60 s or 5 failures → 5 min pause |
| Audit | 146 action types · HMAC-SHA256 chain per workspace |
| Realtime | Socket.IO `/realtime`, websocket only · replay 1000 events / 24 h · heartbeat 30 s |
| Tests | 769 backend unit · 110 AI service · 783/783 live (Phase 5) |

## C4. If something breaks during the demo

| Symptom | Quick fix |
|---|---|
| UI shows "Can't reach AgentVault" or every call fails | The backend is not on **:3000**. Start `npm run start` in `D:\fyp\fyp_backend_nest`. |
| CORS error / "Live connection unavailable" | You opened `127.0.0.1`. Use `http://localhost:5173`. |
| 429 "Too many sign-in attempts" | `THROTTLE_AUTH_LIMIT=100` in `.env` + restart, or wait 15 min. |
| Account locked | 5 wrong passwords → wait 15 min, or use another demo account. |
| Upload stuck at Queued / "AI_SERVICE_UNAVAILABLE" | Restart the AI service **from inside `ai-service\`**. Ingestion resumes by itself. |
| AI service will not start | Open a fresh terminal (an inherited lower-case `LOG_LEVEL=info` breaks it), and start it from `ai-service\`. |
| Chat: "Temporarily unavailable" (`PII_DETECTION_UNAVAILABLE`) | The AI service is down and the policy refuses → restart it. (This *is* fail-closed privacy; say so.) |
| Chat: "Please wait" (`TOKEN_RATE_LIMITED` / `LLM_BUSY`) | The Groq free tier is pacing. Wait for the countdown (it retries itself). Say: "this is our token throttling module working." |
| `LLM_REJECTED` | The prompt is too large for Groq's free tier. Ask a shorter question. |
| HR Assistant answers "I don't know" | Confidential data is above the endpoint ceiling, **by design**. |
| HTTP tool creation refused at `/http/url` | `TOOL_HTTP_ALLOWED_HOSTS` not set → add it + restart. |
| Cannot approve your own run | Separation of duties. Approve as `admin@acme.test`. |
| Runs do not update live | Check `/health` → `realtime.eventBus: "subscribed"`. The UI also refreshes every 30 s; click **Refresh**. |
| "Workspace unavailable" for acme-corp | The seed was not run (A2 Step 4), or you are signed in as a non-member. |
| Backend restarted by itself | You ran `start:dev` and a file changed, or RAM/C: drive is low. Use `npm run start` and close heavy apps. |
| Supabase "max clients" / DB errors | Do not run two backends (stop :3100) and do not seed while the backend runs. |
| Ethereal login fails | Set `MAIL_TRANSPORT=log` and restart. Emails (with links) print in the backend console. |
