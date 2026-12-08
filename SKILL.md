---
name: arabic-whatsapp-crm-ai-agent
description: Operate and integrate a production Arabic (Egyptian, Gulf, MSA) and English WhatsApp Cloud API + CRM AI Agent server and importable n8n workflow with dialect/intent routing, MENA country-aware lead scoring (0-100 hot/warm/cold), Excel UTF-8 BOM CSV export, Meta HMAC-SHA256 webhook verification, and Human-in-the-Loop (HITL) escalation guardrails. Use when testing, deploying, or automating bilingual WhatsApp customer support, lead qualification, CRM sync, or n8n messaging pipelines.
license: MIT
metadata:
  author: Ibrahim Elghazaly (AI Solutions Lead @ ELARABY Group | Founder @ Learn AI Academy)
  version: "1.0.0"
  repository: https://github.com/madonamero8-ship-it/arabic-whatsapp-crm-ai-agent
  homepage: https://tantajobs.com/projects
  youtube: https://www.youtube.com/@LearnAIAcademyAr
  tags:
    - whatsapp-ai
    - arabic-dialects
    - crm-automation
    - n8n-workflow
    - human-in-the-loop
    - typescript
    - lead-scoring
---

# Arabic & English WhatsApp CRM AI Agent

Production TypeScript/Node.js WhatsApp Cloud API webhook server + importable **n8n workflow** (`n8n/whatsapp-crm-agent.workflow.json`) featuring Egyptian/Gulf/MSA Arabic & English dialect routing, pluggable LLM providers (`deterministic`, `openai`, `gemini`, `ollama`), persistent JSON/JSONL CRM lead scoring, and Human-in-the-Loop (HITL) safety guardrails.

## When to Use This Skill

Trigger this skill when the user wants to:
- Start, test, or integrate a **WhatsApp Business Cloud API** webhook server handling Arabic (Egyptian, Gulf, MSA) and English inquiries.
- Simulate inbound WhatsApp messages (`POST /webhook`) to verify dialect detection (`egyptian`, `gulf`, `msa_arabic`, `english`), intent classification (`training_inquiry`, `corporate_service_quote`, `technical_support`, `human_escalation`, `general_inquiry`), and HITL escalation rules.
- Query, filter, or export qualified **MENA CRM leads** (`GET /leads`, `GET /leads?grade=hot`, `GET /leads?format=csv`, `GET /leads/{phone}`).
- Import or extend the production **n8n workflow** (`n8n/whatsapp-crm-agent.workflow.json`) for WhatsApp + Google Sheets CRM automation.

Do **not** hardcode Meta WhatsApp tokens, OpenAI/Gemini API keys, or app secrets inside workflow JSON or committed source files; always inject them via `.env` or n8n UI credentials.

## Prerequisites & Setup

- **Runtime:** Node.js `>= 20.0.0` (TypeScript strict build, zero runtime external framework bloat).
- **Local setup & verification:**
  ```bash
  cp .env.example .env
  npm install
  npm test     # Builds TypeScript + runs 6 automated unit/integration/n8n tests
  npm start    # Starts HTTP webhook server on http://localhost:3000
  ```
- **Docker Compose (Node.js Agent + n8n Studio):**
  ```bash
  cp .env.example .env
  docker compose up --build -d
  # Agent API: http://localhost:3000 | n8n Studio: http://localhost:5678
  ```

### Key Environment Variables (`.env.example`)

| Variable | Default | Purpose |
| --- | --- | --- |
| `PORT` / `HOST` | `3000` / `0.0.0.0` | HTTP webhook bind address |
| `WHATSAPP_VERIFY_TOKEN` | `learn_ai_academy_verify_token` | Meta `GET /webhook` challenge verification token |
| `WHATSAPP_APP_SECRET` | _(empty)_ | Enforces timing-safe `X-Hub-Signature-256` HMAC validation when set |
| `WHATSAPP_ACCESS_TOKEN` / `WHATSAPP_PHONE_NUMBER_ID` | _(empty)_ | Meta Cloud API credentials (if unset, runs in safe dry-run reply mode without external Graph API sends) |
| `LLM_PROVIDER` | `deterministic` | `deterministic` \| `openai` \| `gemini` \| `ollama` |
| `CRM_DATA_DIR` | `./data` | Directory for persistent JSON/JSONL CRM lead storage |
| `HANDOFF_CONFIDENCE_THRESHOLD` | `0.65` | Minimum dialect/intent confidence before triggering human escalation |
| `HUMAN_AGENT_WHATSAPP` | `+20 109 803 0332` | Human specialist contact shared when escalating |

## HTTP API & n8n Invocation

Base URL: `http://localhost:3000`

| Method & Path | Purpose |
| --- | --- |
| `GET /health` | Returns server status, active `LLM_PROVIDER`, tracked lead count, and uptime |
| `GET /webhook` | Meta WhatsApp Cloud API verification (`hub.mode=subscribe`, `hub.verify_token`, `hub.challenge`) |
| `POST /webhook` | Accepts either Meta WhatsApp Cloud API webhook envelopes OR direct JSON test payloads `{ from, name, text }` |
| `GET /leads` | Lists CRM leads with optional filters `?grade=hot\|warm\|cold`, `?country=AE\|SA\|EG\|...`, `?escalated=true\|false`, and `?format=csv` (UTF-8 BOM Excel CSV) |
| `GET /leads/:phone` | Fetches a single CRM lead record by URL-encoded phone number |

## Input & Output Schemas

### `POST /webhook` Direct Test Payload

```json
{
  "from": "+971501234567",
  "name": "Khalid Al Mansoori",
  "text": "هلا يعطيك العافية، نبغى عرض سعر لبناء وكيل واتساب وربط CRM لشركتنا في دبي لعدد 15 موظف"
}
```

*(Official Meta Cloud API `entry[].changes[].value.messages[]` payloads are also parsed natively.)*

### `POST /webhook` Response (`ProcessedMessageResult`)

```json
{
  "status": "processed",
  "processed": 1,
  "results": [
    {
      "inbound": { "from": "+971501234567", "name": "Khalid Al Mansoori", "text": "..." },
      "routing": {
        "dialect": "gulf",
        "language": "ar",
        "intent": "corporate_service_quote",
        "confidence": 0.91
      },
      "handoff": {
        "shouldEscalate": false,
        "priority": "normal",
        "reasons": [],
        "escalationContact": "+20 109 803 0332",
        "customerNotice": ""
      },
      "reply": "...",
      "provider": "deterministic",
      "fallbackUsed": false,
      "lead": {
        "phone": "+971501234567",
        "countryCode": "AE",
        "score": 85,
        "grade": "hot",
        "escalated": false
      },
      "whatsappDispatched": false
    }
  ]
}
```

## Security & Operational Guardrails

1. **Meta Webhook HMAC Verification (`src/server.ts`):** When `WHATSAPP_APP_SECRET` is configured, every `POST /webhook` request must pass `crypto.timingSafeEqual` verification of `X-Hub-Signature-256`; invalid signatures return HTTP `403`.
2. **Payload Size Cap:** Inbound HTTP bodies exceeding `256 KB` are rejected with HTTP `413` (`payload_too_large`).
3. **Human-in-the-Loop (HITL) Escalation (`src/guardrails/handoff.ts`):** Automatically escalates when:
   - Router confidence is below `HANDOFF_CONFIDENCE_THRESHOLD` (`0.65`),
   - The user explicitly requests a human agent,
   - Sensitive keywords appear (billing/refund disputes, legal/NDA, complaints), or
   - Enterprise-scale requests (`20+` seats) are detected.
4. **Zero-Silence LLM Fallback (`src/agent/llmProvider.ts`):** If OpenAI, Gemini, or Ollama fails or times out, the agent automatically falls back to a dialect-matched deterministic reply (`fallbackUsed: true`) so leads never experience silence.
5. **Safe Dry-Run Outbound Mode:** When `WHATSAPP_ACCESS_TOKEN` or `WHATSAPP_PHONE_NUMBER_ID` is omitted, no outbound Meta Graph API call is dispatched (`whatsappDispatched: false`), making local testing 100% safe.
6. **Zero Hardcoded Secrets in n8n:** `n8n/whatsapp-crm-agent.workflow.json` uses named credential placeholders only; bind `openAiApi`, `googleSheetsOAuth2Api`, and `httpBearerAuth` inside the n8n UI.

## Concrete Examples

```bash
# 1. Check service health
curl -s http://localhost:3000/health

# 2. Simulate an Egyptian Arabic training inquiry
curl -s -X POST http://localhost:3000/webhook \
  -H "Content-Type: application/json" \
  -d '{"from":"+201012345678","name":"Ahmed","text":"ازيك، عايز أعرف تفاصيل برامج التدريب العملية على الذكاء الاصطناعي"}'

# 3. Simulate a Gulf corporate quote request (hot lead)
curl -s -X POST http://localhost:3000/webhook \
  -H "Content-Type: application/json" \
  -d '{"from":"+971501234567","name":"Khalid","text":"هلا يعطيك العافية، نبغى عرض سعر لبناء وكيل واتساب وربط CRM لشركتنا في دبي لعدد 15 موظف"}'

# 4. Filter hot leads and export Excel-ready UTF-8 BOM CSV
curl -s "http://localhost:3000/leads?grade=hot"
curl -s "http://localhost:3000/leads?format=csv" -o crm-leads.csv
```

## Author & Resources

- **Author:** Ibrahim Elghazaly (AI Solutions Lead @ ELARABY Group | Founder @ Learn AI Academy)
- **Website:** https://tantajobs.com
- **Projects Portfolio:** https://tantajobs.com/projects
- **YouTube (Learn AI Academy Arabic):** https://www.youtube.com/@LearnAIAcademyAr
- **Repository:** https://github.com/madonamero8-ship-it/arabic-whatsapp-crm-ai-agent
