export type Dialect = 'egyptian' | 'gulf' | 'msa_arabic' | 'english';

export type Intent =
  | 'training_inquiry'
  | 'corporate_service_quote'
  | 'technical_support'
  | 'human_escalation'
  | 'general_inquiry';

export interface ExtractedEntities {
  teamSize?: number;
  topics: string[];
  hasBudgetSignal: boolean;
  hasUrgencySignal: boolean;
}

export interface RoutingResult {
  normalizedText: string;
  dialect: Dialect;
  language: 'ar' | 'en';
  intent: Intent;
  confidence: number;
  matchedSignals: string[];
  entities: ExtractedEntities;
}

const ARABIC_DIACRITICS_REGEX = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED]/g;
const ARABIC_SCRIPT_REGEX = /[\u0600-\u06FF]/;
const ARABIC_INDIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

/**
 * Normalizes Arabic and English text for resilient matching across dialects.
 */
export function normalizeText(raw: string): string {
  let text = raw.normalize('NFKC');
  // Convert Arabic-Indic digits to ASCII digits
  text = text.replace(/[٠-٩]/g, (digit) => String(ARABIC_INDIC_DIGITS.indexOf(digit)));
  // Strip diacritics and tatweel
  text = text.replace(ARABIC_DIACRITICS_REGEX, '').replace(/\u0640/g, '');
  // Normalize common Arabic orthographic variants
  text = text
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي');
  return text.toLowerCase().replace(/\s+/g, ' ').trim();
}

const EGYPTIAN_MARKERS = [
  'ازيك',
  'ازيكم',
  'عايز',
  'عاوز',
  'عايزين',
  'عاوزين',
  'بكام',
  'بكم',
  'ازاي',
  'دلوقتي',
  'حضرتك',
  'فين',
  'عشان',
  'علشان',
  'ممكن تفاصيل',
  'شغالين',
  'محتاجين',
  'محتاج',
  'في مصر',
  'القاهره',
  'طنطا',
  'اسكندريه',
  'يا بشمهندس',
  'يا هندسه',
  'كورس',
  'كورسات',
];

const GULF_MARKERS = [
  'وش',
  'ابي',
  'ابغي',
  'بغيت',
  'شلونك',
  'هلا',
  'يعطيك العافيه',
  'الله يعطيك العافيه',
  'ابشر',
  'ودنا',
  'نبغي',
  'نبي',
  'كم السعر',
  'كم سعر',
  'الرياض',
  'جده',
  'دبي',
  'ابوظبي',
  'الامارات',
  'السعوديه',
  'الكويت',
  'قطر',
  'الدوحه',
  'ريال',
  'درهم',
  'دينار',
];

interface IntentRule {
  intent: Intent;
  weight: number;
  keywords: string[];
}

const INTENT_RULES: IntentRule[] = [
  {
    intent: 'human_escalation',
    weight: 1.25,
    keywords: [
      'اكلم حد',
      'اكلم موظف',
      'موظف بشري',
      'خدمه العملاء',
      'اكلم مهندس',
      'كلمني',
      'اتصل بي',
      'مكالمه',
      'مدير',
      'شكوي',
      'استرداد',
      'رجع فلوسي',
      'talk to human',
      'human agent',
      'speak to someone',
      'call me',
      'representative',
      'manager',
      'complaint',
      'refund',
      'urgent escalation',
    ],
  },
  {
    intent: 'corporate_service_quote',
    weight: 1.15,
    keywords: [
      'عرض سعر',
      'تسعير',
      'شركه',
      'شركات',
      'موسسه',
      'للشركه',
      'فريق عمل',
      'تدريب شركات',
      'استشاره',
      'بناء ايجنت',
      'بناء وكيل',
      'اتمته',
      'ربط crm',
      'واتساب للشركه',
      'نظام داخلي',
      'on-premise',
      'on premise',
      'enterprise',
      'corporate',
      'proposal',
      'quotation',
      'quote',
      'rfp',
      'b2b',
      'deployment',
      'consulting',
      'automation for our company',
      'custom ai',
    ],
  },
  {
    intent: 'training_inquiry',
    weight: 1.0,
    keywords: [
      'كورس',
      'كورسات',
      'دوره',
      'دورات',
      'دبلومه',
      'منهج',
      'التدريب',
      'اتعلم',
      'تعليم',
      'الاكاديميه',
      'شهاده',
      'اشتراك',
      'بكام الكورس',
      'مواعيد',
      'مبتدي',
      'course',
      'courses',
      'bootcamp',
      'training',
      'curriculum',
      'syllabus',
      'academy',
      'learn ai',
      'workshop',
      'enrollment',
      'certificate',
      'tuition',
    ],
  },
  {
    intent: 'technical_support',
    weight: 1.0,
    keywords: [
      'مشكله تقنيه',
      'خطا',
      'ايرور',
      'مش شغال',
      'لا يعمل',
      'توقف',
      'webhook',
      'api',
      'docker',
      'token',
      'bug',
      'error',
      'failed',
      'crash',
      'broken',
      'not working',
      'troubleshoot',
      'debug',
      'fix',
      '500',
      '401',
      '403',
    ],
  },
];

const TOPIC_KEYWORDS: Record<string, string[]> = {
  whatsapp_crm: ['واتساب', 'whatsapp', 'crm', 'مبيعات', 'عملاء', 'leads'],
  n8n_automation: ['n8n', 'اتمته', 'automation', 'workflow', 'وورك فلو'],
  local_rag: ['rag', 'ollama', 'محلي', 'خصوصيه', 'on-premise', 'قواعد بيانات', 'مستندات'],
  data_analysis: ['تحليل بيانات', 'اكسيل', 'excel', 'sql', 'python', 'data analysis', 'bi'],
  ai_agents: ['ايجنت', 'وكيل', 'agent', 'agents', 'وكلاء'],
};

function countMatches(text: string, markers: string[]): string[] {
  const hits: string[] = [];
  for (const marker of markers) {
    const normalizedMarker = normalizeText(marker);
    if (!normalizedMarker) continue;
    // Word-boundary-safe check for short Latin words to avoid substring false positives
    if (/^[a-z0-9-]+$/.test(normalizedMarker) && normalizedMarker.length <= 4) {
      const escaped = normalizedMarker.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      if (new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`).test(text)) {
        hits.push(marker);
      }
    } else if (text.includes(normalizedMarker)) {
      hits.push(marker);
    }
  }
  return hits;
}

export function detectDialect(rawText: string): { dialect: Dialect; language: 'ar' | 'en' } {
  const normalized = normalizeText(rawText);
  const hasArabic = ARABIC_SCRIPT_REGEX.test(normalized);
  if (!hasArabic) {
    return { dialect: 'english', language: 'en' };
  }

  const egyptianHits = countMatches(normalized, EGYPTIAN_MARKERS);
  const gulfHits = countMatches(normalized, GULF_MARKERS);

  if (gulfHits.length > egyptianHits.length) {
    return { dialect: 'gulf', language: 'ar' };
  }
  if (egyptianHits.length > 0) {
    return { dialect: 'egyptian', language: 'ar' };
  }
  return { dialect: 'msa_arabic', language: 'ar' };
}

export function extractEntities(normalizedText: string): ExtractedEntities {
  let teamSize: number | undefined;
  const sizeMatch = normalizedText.match(
    /(\d{1,4})\s*(?:موظف|موظفين|متدرب|متدربين|شخص|اشخاص|فرد|افراد|employees?|seats?|users?|people|team\s*members?|staff)/i,
  );
  if (sizeMatch) {
    const parsed = Number.parseInt(sizeMatch[1], 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      teamSize = parsed;
    }
  }

  const topics: string[] = [];
  for (const [topic, keywords] of Object.entries(TOPIC_KEYWORDS)) {
    if (countMatches(normalizedText, keywords).length > 0) {
      topics.push(topic);
    }
  }

  const hasBudgetSignal = countMatches(normalizedText, [
    'ميزانيه',
    'سعر',
    'بكام',
    'تكلفه',
    'ريال',
    'درهم',
    'جنيه',
    'دولار',
    'budget',
    'price',
    'cost',
    'pricing',
    'usd',
    'sar',
    'aed',
  ]).length > 0;

  const hasUrgencySignal = countMatches(normalizedText, [
    'عاجل',
    'فورا',
    'دلوقتي',
    'اليوم',
    'مستعجل',
    'urgent',
    'asap',
    'immediately',
    'today',
  ]).length > 0;

  return {
    teamSize,
    topics,
    hasBudgetSignal,
    hasUrgencySignal,
  };
}

/**
 * Classifies dialect, language, intent, entities, and routing confidence.
 */
export function routeMessage(rawText: string): RoutingResult {
  const normalizedText = normalizeText(rawText);
  const { dialect, language } = detectDialect(rawText);
  const entities = extractEntities(normalizedText);

  let bestIntent: Intent = 'general_inquiry';
  let bestScore = 0;
  let bestSignals: string[] = [];
  let secondBestScore = 0;

  for (const rule of INTENT_RULES) {
    const hits = countMatches(normalizedText, rule.keywords);
    if (hits.length === 0) continue;

    let score = hits.length * rule.weight;
    if (rule.intent === 'corporate_service_quote' && entities.teamSize && entities.teamSize >= 5) {
      score += 1.0;
    }

    if (score > bestScore) {
      secondBestScore = bestScore;
      bestScore = score;
      bestIntent = rule.intent;
      bestSignals = hits;
    } else if (score > secondBestScore) {
      secondBestScore = score;
    }
  }

  let confidence: number;
  if (bestScore === 0) {
    confidence = 0.42;
  } else {
    const base = Math.min(0.96, 0.62 + bestScore * 0.13);
    const ambiguityPenalty = secondBestScore > 0 ? Math.min(0.14, (secondBestScore / bestScore) * 0.12) : 0;
    confidence = Number(Math.max(0.45, base - ambiguityPenalty).toFixed(2));
  }

  return {
    normalizedText,
    dialect,
    language,
    intent: bestIntent,
    confidence,
    matchedSignals: bestSignals,
    entities,
  };
}
