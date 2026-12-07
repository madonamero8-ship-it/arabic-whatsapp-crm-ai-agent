import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { routeMessage, detectDialect, normalizeText } from '../dist/agent/dialectRouter.js';
import { evaluateHandoff } from '../dist/guardrails/handoff.js';
import { createLLMProvider } from '../dist/agent/llmProvider.js';
import { LeadStore, detectCountryByPhone } from '../dist/crm/leadStore.js';
import { createAppServer, verifyMetaSignature } from '../dist/server.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));

test('Arabic normalization strips diacritics, unifies alef/teh-marbuta, and converts Arabic-Indic digits', () => {
  const normalized = normalizeText('أَهْلاً — عَايِزْ عَرْض سِعْر لِـ ٢٥ مُوَظَّف في الشَّرِكَة');
  assert.ok(normalized.includes('25'));
  assert.ok(normalized.includes('الشركه'));
  assert.ok(!/[\u064B-\u065F]/.test(normalized));
});

test('Dialect router accurately classifies Egyptian, Gulf, MSA Arabic, and English intents', () => {
  const egyptian = routeMessage('ازيك يا هندسة، عايز اعرف بكام كورس n8n والذكاء الاصطناعي للمبتدئين؟');
  assert.equal(egyptian.dialect, 'egyptian');
  assert.equal(egyptian.language, 'ar');
  assert.equal(egyptian.intent, 'training_inquiry');
  assert.ok(egyptian.confidence >= 0.7);
  assert.ok(egyptian.entities.topics.includes('n8n_automation'));

  const gulf = routeMessage('هلا يعطيك العافية، نبغى عرض سعر لبناء وكيل واتساب وربط CRM لشركتنا في الرياض لعدد 30 موظف');
  assert.equal(gulf.dialect, 'gulf');
  assert.equal(gulf.intent, 'corporate_service_quote');
  assert.equal(gulf.entities.teamSize, 30);
  assert.ok(gulf.entities.topics.includes('whatsapp_crm'));

  const englishTech = routeMessage('Our Docker container threw a 500 error on the WhatsApp webhook API, can you help debug?');
  assert.equal(englishTech.dialect, 'english');
  assert.equal(englishTech.language, 'en');
  assert.equal(englishTech.intent, 'technical_support');

  const msa = detectDialect('السلام عليكم، نرجو تزويدنا بتفاصيل الدبلومة التدريبية');
  assert.equal(msa.dialect, 'msa_arabic');
});

test('Handoff guardrails escalate low confidence, sensitive keywords, human requests, and enterprise leads', () => {
  // Explicit refund/dispute sensitive keyword
  const refundText = 'عندي مشكلة دفع واتخصم مرتين وعايز استرداد فوراً';
  const refundRouting = routeMessage(refundText);
  const refundDecision = evaluateHandoff(refundText, refundRouting);
  assert.equal(refundDecision.shouldEscalate, true);
  assert.equal(refundDecision.priority, 'urgent');
  assert.ok(refundDecision.reasons.some((r) => r.includes('refund_or_billing_dispute')));
  assert.ok(refundDecision.customerNotice.includes('+20 109 803 0332'));

  // Low confidence ambiguous text
  const vagueText = 'مرحبا';
  const vagueRouting = routeMessage(vagueText);
  const vagueDecision = evaluateHandoff(vagueText, vagueRouting, { confidenceThreshold: 0.65 });
  assert.equal(vagueDecision.shouldEscalate, true);
  assert.ok(vagueDecision.reasons.some((r) => r.startsWith('low_confidence:')));

  // Enterprise size >= 20
  const corpText = 'We need an enterprise corporate proposal for 45 employees in Dubai';
  const corpRouting = routeMessage(corpText);
  const corpDecision = evaluateHandoff(corpText, corpRouting);
  assert.equal(corpDecision.shouldEscalate, true);
  assert.equal(corpDecision.priority, 'high');
  assert.ok(corpDecision.reasons.includes('enterprise_lead_size:45'));

  // Normal high-confidence training question should NOT escalate
  const normalText = 'عايز تفاصيل كورس n8n والتدريب في الاكاديمية ومواعيد الاشتراك';
  const normalRouting = routeMessage(normalText);
  const normalDecision = evaluateHandoff(normalText, normalRouting);
  assert.equal(normalDecision.shouldEscalate, false);
});

test('Phone country detection and CRM LeadStore persistence + CSV export', () => {
  assert.equal(detectCountryByPhone('+971501234567').code, 'AE');
  assert.equal(detectCountryByPhone('+966551234567').code, 'SA');
  assert.equal(detectCountryByPhone('+201098030332').code, 'EG');
  assert.equal(detectCountryByPhone('+96599123456').code, 'KW');
  assert.equal(detectCountryByPhone('+97455123456').code, 'QA');
  assert.equal(detectCountryByPhone('+447911123456').code, 'INTL');

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-lead-store-'));
  try {
    const store = new LeadStore(tmpDir);
    const msg = 'نبغى عرض سعر لبناء وكيل واتساب وCRM لشركتنا في دبي لعدد 15 موظف عاجل';
    const routing = routeMessage(msg);
    const handoff = evaluateHandoff(msg, routing);

    const lead = store.upsertLead({
      phone: '+971 50 987 6543',
      name: 'Khalid Al Mansoori',
      message: msg,
      reply: 'حياك الله خالد!',
      routing,
      handoff,
    });

    assert.equal(lead.countryCode, 'AE');
    assert.equal(lead.marketTier, 'gulf_priority');
    assert.equal(lead.grade, 'hot');
    assert.ok(lead.score >= 75);

    // Reload from disk to verify persistence
    const reloaded = new LeadStore(tmpDir);
    const persisted = reloaded.getLead('+971509876543');
    assert.ok(persisted);
    assert.equal(persisted.name, 'Khalid Al Mansoori');
    assert.equal(persisted.messageCount, 1);

    // Verify JSONL event audit trail exists
    const eventsPath = path.join(tmpDir, 'events.jsonl');
    assert.equal(fs.existsSync(eventsPath), true);
    const lines = fs.readFileSync(eventsPath, 'utf8').trim().split('\n');
    assert.equal(lines.length, 1);

    // Verify CSV export contains UTF-8 BOM and record
    const csv = reloaded.exportCsv();
    assert.ok(csv.startsWith('\uFEFFphone,name,country_code'));
    assert.ok(csv.includes('+971509876543'));
    assert.ok(csv.includes('United Arab Emirates'));
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('HTTP Webhook Server end-to-end integration (/health, GET/POST /webhook, HMAC, /leads)', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'crm-http-test-'));
  const appSecret = 'test_meta_app_secret';
  const verifyToken = 'secret_verify_token_123';

  const { server } = createAppServer({
    crmDataDir: tmpDir,
    verifyToken,
    whatsappAppSecret: appSecret,
    llmProvider: createLLMProvider({ provider: 'deterministic' }),
  });

  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // 1. Health check
    const healthRes = await fetch(`${baseUrl}/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');
    assert.equal(health.provider, 'deterministic');

    // 2. Meta Webhook GET Verification
    const verifyOk = await fetch(
      `${baseUrl}/webhook?hub.mode=subscribe&hub.verify_token=${verifyToken}&hub.challenge=CHALLENGE_999`,
    );
    assert.equal(verifyOk.status, 200);
    assert.equal(await verifyOk.text(), 'CHALLENGE_999');

    const verifyFail = await fetch(
      `${baseUrl}/webhook?hub.mode=subscribe&hub.verify_token=wrong&hub.challenge=CHALLENGE_999`,
    );
    assert.equal(verifyFail.status, 403);

    // 3. Meta WhatsApp Cloud API POST Webhook with valid HMAC signature
    const metaPayload = JSON.stringify({
      object: 'whatsapp_business_account',
      entry: [
        {
          id: 'waba-1',
          changes: [
            {
              field: 'messages',
              value: {
                contacts: [{ wa_id: '966501112233', profile: { name: 'Saad Al-Qahtani' } }],
                messages: [
                  {
                    id: 'wamid.test1',
                    from: '966501112233',
                    type: 'text',
                    text: {
                      body: 'هلا يعطيك العافية، نبغى عرض سعر لتدريب شركات وبناء ايجنت واتساب لفريق 12 موظف في الرياض',
                    },
                  },
                ],
              },
            },
          ],
        },
      ],
    });

    const sig = `sha256=${crypto.createHmac('sha256', appSecret).update(metaPayload).digest('hex')}`;
    assert.equal(verifyMetaSignature(Buffer.from(metaPayload), sig, appSecret), true);

    const postRes = await fetch(`${baseUrl}/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': sig,
      },
      body: metaPayload,
    });
    assert.equal(postRes.status, 200);
    const postJson = await postRes.json();
    assert.equal(postJson.processed, 1);
    assert.equal(postJson.results[0].routing.dialect, 'gulf');
    assert.equal(postJson.results[0].routing.intent, 'corporate_service_quote');
    assert.equal(postJson.results[0].lead.countryCode, 'SA');
    assert.ok(postJson.results[0].reply.includes('https://tantajobs.com/services'));

    // 4. Reject forged signature
    const badSigRes = await fetch(`${baseUrl}/webhook`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Hub-Signature-256': 'sha256=deadbeef',
      },
      body: metaPayload,
    });
    assert.equal(badSigRes.status, 403);

    // 5. Retrieve CRM leads JSON & CSV
    const leadsRes = await fetch(`${baseUrl}/leads?country=SA`);
    assert.equal(leadsRes.status, 200);
    const leadsJson = await leadsRes.json();
    assert.equal(leadsJson.count, 1);
    assert.equal(leadsJson.leads[0].phone, '+966501112233');

    const csvRes = await fetch(`${baseUrl}/leads?format=csv`);
    assert.equal(csvRes.status, 200);
    assert.ok((csvRes.headers.get('content-type') || '').includes('text/csv'));
    const csvBody = await csvRes.text();
    assert.ok(csvBody.includes('Saad Al-Qahtani'));
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('n8n workflow JSON is valid, importable, and contains zero hardcoded secrets', () => {
  const wfPath = path.resolve(__dirname, '../n8n/whatsapp-crm-agent.workflow.json');
  const raw = fs.readFileSync(wfPath, 'utf8');
  const workflow = JSON.parse(raw);

  assert.ok(Array.isArray(workflow.nodes) && workflow.nodes.length >= 10);
  assert.ok(workflow.connections && typeof workflow.connections === 'object');

  const nodeTypes = new Set(workflow.nodes.map((n) => n.type));
  assert.ok(nodeTypes.has('n8n-nodes-base.webhook'));
  assert.ok(nodeTypes.has('@n8n/n8n-nodes-langchain.agent'));
  assert.ok(nodeTypes.has('n8n-nodes-base.switch'));
  assert.ok(nodeTypes.has('n8n-nodes-base.googleSheets'));
  assert.ok(nodeTypes.has('n8n-nodes-base.respondToWebhook'));

  // Ensure zero real API tokens leaked into workflow JSON
  assert.equal(/sk-[a-zA-Z0-9]{20,}/.test(raw), false);
  assert.equal(/EAAG[a-zA-Z0-9]{20,}/.test(raw), false);
});
