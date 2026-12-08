# Arabic & English WhatsApp CRM AI Agent 🤖💬

[![License: MIT](https://img.shields.io/badge/License-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/Node.js-20%2B-339933.svg)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178C6.svg)](https://www.typescriptlang.org/)
[![n8n Ready](https://img.shields.io/badge/n8n-Workflow%20Included-EA4B71.svg)](n8n/whatsapp-crm-agent.workflow.json)
[![Docker](https://img.shields.io/badge/Docker-Compose%20Ready-2496ED.svg)](docker-compose.yml)

**Production-grade Arabic (Egyptian / Gulf / MSA) & English WhatsApp & CRM AI Agent** built with **Node.js + TypeScript**, an importable **n8n automation workflow**, **Docker Compose**, **MENA country-aware CRM lead scoring**, and **Human-in-the-Loop (HITL) safety guardrails**.

> **وكيل ذكاء اصطناعي احترافي لإدارة عملاء واتساب وCRM باللهجة المصرية والخليجية والفصحى والإنجليزية** — مبني بـ TypeScript وNode.js مع مسار n8n جاهز للاستيراد وDocker وتقييم تلقائي للعملاء وتحويل بشري ذكي (Human-in-the-Loop).

---

## 🏗️ Architecture / المعمارية

```mermaid
flowchart LR
    WA["WhatsApp Cloud API\n(Meta Webhook)"] -->|GET verify / POST signed| SRV["Node.js + TypeScript\nWebhook Server (src/server.ts)"]
    SRV --> DR["Dialect & Intent Router\n(Egyptian / Gulf / MSA / EN)"]
    DR --> HITL["Human-in-the-Loop Guardrails\n(Confidence + Sensitive Keywords)"]
    HITL --> LLM["Pluggable LLM Provider\n(OpenAI / Gemini / Ollama / Offline Fallback)"]
    LLM --> CRM["Persistent CRM Lead Store\n(JSONL + Country Scoring + CSV)"]
    LLM -->|Auto Reply| WA
    HITL -->|Urgent / Enterprise Escalation| HUMAN["Human Specialist\n+20 109 803 0332"]
    WA -.->|Optional Low-Code Path| N8N["n8n Workflow\n(Webhook -> AI Agent -> Switch -> Sheets -> WA)"]
```

---

## ✨ Key Features / المميزات الرئيسية

| Capability | Details |
|---|---|
| **Arabic Dialect & English Router** | Normalizes diacritics, Alef/Teh-Marbuta variants, and Arabic-Indic numerals (`٠-٩`). Classifies Egyptian, Gulf (Saudi/UAE/Kuwait/Qatar), MSA Arabic, and English across `training_inquiry`, `corporate_service_quote`, `technical_support`, and `human_escalation`. |
| **Human-in-the-Loop Guardrails** | Automatically escalates low-confidence turns, explicit human requests, billing/refund disputes, legal/NDA inquiries, complaints, and enterprise leads (20+ seats). |
| **Pluggable LLM Engine** | Native HTTP support for **OpenAI**, **Google Gemini**, and local **Ollama**, plus a dialect-aware **deterministic offline fallback** so WhatsApp leads never get silence during outages. |
| **MENA CRM Lead Scoring & Export** | Persistent JSON + append-only JSONL audit log with automatic phone prefix detection (`+971`, `+966`, `+965`, `+974`, `+20`, etc.), 0–100 lead scoring (`hot`/`warm`/`cold`), and Excel-ready UTF-8 BOM CSV export (`GET /leads?format=csv`). |
| **WhatsApp Cloud API Security** | Full `hub.challenge` webhook verification + timing-safe HMAC-SHA256 (`X-Hub-Signature-256`) signature validation. |
| **Ready-to-Import n8n Workflow** | Production workflow in [`n8n/whatsapp-crm-agent.workflow.json`](n8n/whatsapp-crm-agent.workflow.json) with AI Agent, Window Memory, Auto-Fixing Structured Output Parser, Switch routing, Google Sheets CRM upsert, retries, and structured error responses. |

---

## 🚀 Quickstart / التشغيل السريع

### 1. Local Node.js & TypeScript Setup

```bash
git clone https://github.com/madonamero8-ship-it/arabic-whatsapp-crm-ai-agent.git
cd arabic-whatsapp-crm-ai-agent

cp .env.example .env
npm install
npm test        # Compiles TypeScript and runs the full automated test suite
npm start       # Starts the webhook server on http://localhost:3000
```

### 2. Test Inbound Arabic & English Messages Immediately

```bash
# Health Check
curl http://localhost:3000/health

# Simulate a Gulf Corporate WhatsApp Inquiry
curl -X POST http://localhost:3000/webhook \
  -H "Content-Type: application/json" \
  -d '{
    "from": "+971501234567",
    "name": "Khalid Al Mansoori",
    "text": "هلا يعطيك العافية، نبغى عرض سعر لبناء وكيل واتساب وربط CRM لشركتنا في دبي لعدد 15 موظف"
  }'

# List Hot Leads (JSON) or Export to Excel (CSV)
curl "http://localhost:3000/leads?grade=hot"
curl "http://localhost:3000/leads?format=csv" -o crm-leads.csv
```

### 3. Docker Compose (Node.js Agent + n8n)

```bash
cp .env.example .env
docker compose up --build -d
```

- **WhatsApp CRM Agent API:** `http://localhost:3000`
- **n8n Automation Studio:** `http://localhost:5678`

### 4. Importing the n8n Workflow

1. Open n8n (`http://localhost:5678`) → **Workflows** → **Import from File**.
2. Select [`n8n/whatsapp-crm-agent.workflow.json`](n8n/whatsapp-crm-agent.workflow.json).
3. Bind your credentials inside the n8n UI (never paste secrets in plaintext):
   - `openAiApi` for **OpenAI Chat Model**
   - `googleSheetsOAuth2Api` for **Append Lead to Google Sheets CRM**
   - `httpBearerAuth` for **Send WhatsApp Cloud Reply**
4. Activate the workflow and point your Meta App Webhook URL to n8n or the TypeScript server.

---

## ⚙️ Environment Variables

| Variable | Default | Description |
|---|---|---|
| `PORT` | `3000` | HTTP server port |
| `WHATSAPP_VERIFY_TOKEN` | `learn_ai_academy_verify_token` | Meta webhook GET verification token |
| `WHATSAPP_ACCESS_TOKEN` | _(empty)_ | Meta WhatsApp Cloud API bearer token (if omitted, runs in dry-run reply mode) |
| `WHATSAPP_PHONE_NUMBER_ID` | _(empty)_ | WhatsApp Business phone number ID |
| `WHATSAPP_APP_SECRET` | _(empty)_ | Enables `X-Hub-Signature-256` HMAC verification when set |
| `LLM_PROVIDER` | `deterministic` | `deterministic`, `openai`, `gemini`, or `ollama` |
| `HANDOFF_CONFIDENCE_THRESHOLD` | `0.65` | Minimum router confidence before human escalation |
| `HUMAN_AGENT_WHATSAPP` | `+20 109 803 0332` | Escalation contact shared with customers |

---

## 📁 Project Structure

```text
arabic-whatsapp-crm-ai-agent/
├── src/
│   ├── server.ts                  # HTTP server (/health, /webhook, /leads) + Meta HMAC validation
│   ├── agent/
│   │   ├── dialectRouter.ts       # Egyptian / Gulf / MSA / English normalizer & intent classifier
│   │   └── llmProvider.ts         # OpenAI, Gemini, Ollama + resilient offline fallback provider
│   ├── crm/
│   │   └── leadStore.ts           # Persistent JSONL/JSON CRM store, phone scoring, CSV export
│   └── guardrails/
│       └── handoff.ts             # Confidence, sensitive keyword & enterprise HITL guardrails
├── n8n/
│   └── whatsapp-crm-agent.workflow.json
├── tests/
│   └── agent.test.mjs             # Automated Node.js test suite (node --test)
├── SKILL.md                       # Standard AI Agent Skill spec (Claude Code / Cursor / Codex / Agensi.io)
├── Dockerfile
├── docker-compose.yml
└── .env.example
```

---

## 🤖 Use as an AI Agent Skill (`SKILL.md`)

This repository ships with a standard [`SKILL.md`](SKILL.md) definition compatible with **Claude Code**, **Cursor**, **OpenAI Codex**, **Antigravity**, and **Agensi.io**.

```bash
# Install into your local skills directory
git clone https://github.com/madonamero8-ship-it/arabic-whatsapp-crm-ai-agent.git \
  ~/.claude/skills/arabic-whatsapp-crm-ai-agent
```

Agents reading [`SKILL.md`](SKILL.md) can test Arabic/English dialect routing via `POST /webhook`, filter and export MENA CRM leads via `GET /leads?format=csv`, enforce Meta HMAC + HITL escalation guardrails, and wire up the importable n8n workflow safely.

---

## 👨‍🏫 Author & Maintainer / المطور والجهة الداعمة

**Ibrahim Elghazaly (م. إبراهيم الغزالي)**  
**AI Solutions Lead @ ELARABY Group | Founder @ Learn AI Academy**

- 🌐 **Official Website:** [https://tantajobs.com](https://tantajobs.com)
- 🧩 **Projects Portfolio:** [https://tantajobs.com/projects](https://tantajobs.com/projects)
- 📺 **YouTube (Learn AI Academy Arabic):** [https://www.youtube.com/@LearnAIAcademyAr](https://www.youtube.com/@LearnAIAcademyAr)
- 🏢 **Corporate AI & Automation Services:** [https://tantajobs.com/services](https://tantajobs.com/services)
- 💬 **International WhatsApp (Training & Enterprise Consulting):** [+20 109 803 0332](https://wa.me/201098030332)
- 💼 **LinkedIn (Personal):** [https://www.linkedin.com/in/ibrahim-elghazaly-ai/](https://www.linkedin.com/in/ibrahim-elghazaly-ai/)
- 🎓 **LinkedIn (Learn AI Academy):** [https://www.linkedin.com/company/learn-ai-academy-online/](https://www.linkedin.com/company/learn-ai-academy-online/)
- 📘 **Facebook:** [https://www.facebook.com/Learn.AI.Academy](https://www.facebook.com/Learn.AI.Academy)

Licensed under the [MIT License](LICENSE).
