import {
  VoiceAssistantSettings,
  VoiceGender,
  VoiceLanguage,
  VoiceSpeed,
} from '../types';

const VOICE_SETTINGS_STORAGE_PREFIX = 'PROTIVA_VOICE_ASSISTANT_V1';

export type VoiceEventKey =
  | 'test'
  | 'product_added'
  | 'stock_out'
  | 'stock_low'
  | 'sale_success'
  | 'invoice_created'
  | 'purchase_success'
  | 'stock_updated'
  | 'customer_required'
  | 'customer_saved'
  | 'payment_received';

export const DEFAULT_VOICE_SETTINGS: VoiceAssistantSettings = {
  enabled: true,
  language: 'bn',
  gender: 'female',
  speed: 'normal',
  volume: 85,
};

export const VOICE_EVENT_MESSAGES: Record<VoiceEventKey, Record<VoiceLanguage, string>> = {
  test: {
    bn: 'আমি Protiva Voice Assistant। আপনার দোকানের কাজ সহজ করতে আমি প্রস্তুত।',
    en: 'I am Protiva Voice Assistant. I am ready to help you.',
  },
  product_added: {
    bn: 'প্রোডাক্ট কার্টে যোগ করা হয়েছে।',
    en: 'Product added to cart.',
  },
  stock_out: {
    bn: 'সতর্কতা! এই প্রোডাক্টের স্টক শেষ।',
    en: 'Warning! This product is out of stock.',
  },
  stock_low: {
    bn: 'সতর্কতা! এই প্রোডাক্টের স্টক কম।',
    en: 'Warning! Stock is low for this product.',
  },
  sale_success: {
    bn: 'বিক্রয় সফল হয়েছে।',
    en: 'Sale completed successfully.',
  },
  invoice_created: {
    bn: 'ইনভয়েস তৈরি হয়েছে।',
    en: 'Invoice created.',
  },
  purchase_success: {
    bn: 'ক্রয় এন্ট্রি সফল হয়েছে।',
    en: 'Purchase entry completed.',
  },
  stock_updated: {
    bn: 'প্রোডাক্টের স্টক আপডেট হয়েছে।',
    en: 'Product stock has been updated.',
  },
  customer_required: {
    bn: 'কাস্টমার নির্বাচন করুন।',
    en: 'Please select a customer.',
  },
  customer_saved: {
    bn: 'কাস্টমার সংরক্ষণ করা হয়েছে।',
    en: 'Customer saved successfully.',
  },
  payment_received: {
    bn: 'পেমেন্ট গ্রহণ সফল হয়েছে।',
    en: 'Payment received successfully.',
  },
};

export interface VoiceSelectionResult {
  voice: SpeechSynthesisVoice | null;
  matchedLanguage: boolean;
  matchedGender: boolean;
  genderMetadataReliable: boolean;
  detectedGender: VoiceGender | 'unknown';
  availableCount: number;
  fallbackReason?: string;
}

export interface SpeakMessageOptions {
  settingsOverride?: Partial<VoiceAssistantSettings>;
  fromUserAction?: boolean;
  force?: boolean;
  dedupeCooldownMs?: number;
  followUpText?: string;
  followUpEvent?: VoiceEventKey;
  onStart?: () => void;
  onEnd?: () => void;
  onError?: (reason: string) => void;
}

export interface SpeakMessageResult {
  spoken: boolean;
  reason?: 'disabled' | 'unsupported' | 'empty' | 'awaiting_interaction' | 'duplicate' | 'error';
  selection?: VoiceSelectionResult;
}

// Runtime singleton state (never blocks POS/Purchase/Scanner)
let runtimeScopeKey: string | null = null;
let runtimeVoiceSettings: VoiceAssistantSettings = { ...DEFAULT_VOICE_SETTINGS };
let userInteractionUnlocked = false;
let unlockListenersAttached = false;
let activeSpeakTimer: number | null = null;
let activeSequenceToken = 0;
let lastSpokenMessage = '';
let lastSpokenAt = 0;

function getStorageKey(scopeKey?: string | null): string {
  const cleanScope = scopeKey && scopeKey.trim() ? scopeKey.trim() : 'default';
  return `${VOICE_SETTINGS_STORAGE_PREFIX}_${cleanScope}`;
}

export function normalizeVoiceSettings(raw: unknown): VoiceAssistantSettings {
  if (!raw || typeof raw !== 'object') return { ...DEFAULT_VOICE_SETTINGS };
  const obj = raw as Record<string, unknown>;

  const language: VoiceLanguage = obj.language === 'en' ? 'en' : 'bn';
  const gender: VoiceGender = obj.gender === 'male' ? 'male' : 'female';
  const speed: VoiceSpeed =
    obj.speed === 'slow' || obj.speed === 'fast' || obj.speed === 'normal'
      ? obj.speed
      : 'normal';

  const rawVolume = Number(obj.volume);
  const volume = Number.isFinite(rawVolume)
    ? Math.max(0, Math.min(100, Math.round(rawVolume)))
    : DEFAULT_VOICE_SETTINGS.volume;

  return {
    enabled: obj.enabled !== undefined ? Boolean(obj.enabled) : DEFAULT_VOICE_SETTINGS.enabled,
    language,
    gender,
    speed,
    volume,
  };
}

export function loadVoiceSettings(scopeKey?: string | null): VoiceAssistantSettings {
  const effectiveScope = scopeKey !== undefined ? scopeKey : runtimeScopeKey;
  if (typeof window === 'undefined' || typeof localStorage === 'undefined') {
    return { ...runtimeVoiceSettings };
  }
  try {
    const raw =
      localStorage.getItem(getStorageKey(effectiveScope)) ||
      localStorage.getItem(getStorageKey(null));
    if (!raw) return { ...DEFAULT_VOICE_SETTINGS };
    const parsed = normalizeVoiceSettings(JSON.parse(raw));
    runtimeVoiceSettings = parsed;
    return parsed;
  } catch {
    return { ...DEFAULT_VOICE_SETTINGS };
  }
}

export function saveVoiceSettings(
  settings: VoiceAssistantSettings,
  scopeKey?: string | null
): VoiceAssistantSettings {
  const effectiveScope = scopeKey !== undefined ? scopeKey : runtimeScopeKey;
  const normalized = normalizeVoiceSettings(settings);
  runtimeVoiceSettings = normalized;
  if (typeof window !== 'undefined' && typeof localStorage !== 'undefined') {
    try {
      const serialized = JSON.stringify(normalized);
      localStorage.setItem(getStorageKey(effectiveScope), serialized);
      localStorage.setItem(getStorageKey(null), serialized);
    } catch {
      // ignore storage quota errors
    }
  }
  return normalized;
}

export function setVoiceRuntimeScope(scopeKey?: string | null): VoiceAssistantSettings {
  runtimeScopeKey = scopeKey || null;
  return loadVoiceSettings(runtimeScopeKey);
}

export function syncRuntimeVoiceSettings(settings?: Partial<VoiceAssistantSettings>): VoiceAssistantSettings {
  runtimeVoiceSettings = normalizeVoiceSettings({
    ...runtimeVoiceSettings,
    ...(settings || {}),
  });
  return runtimeVoiceSettings;
}

export function getVoiceRuntimeSettings(): VoiceAssistantSettings {
  return runtimeVoiceSettings;
}

export function isSpeechSynthesisSupported(): boolean {
  if (typeof window === 'undefined') return false;
  return Boolean(
    'speechSynthesis' in window &&
      window.speechSynthesis &&
      typeof window.speechSynthesis.speak === 'function' &&
      typeof SpeechSynthesisUtterance !== 'undefined'
  );
}

export function unlockVoiceEngine(): void {
  userInteractionUnlocked = true;
}

export function attachVoiceInteractionUnlockers(): void {
  if (unlockListenersAttached || typeof window === 'undefined') return;
  unlockListenersAttached = true;

  const markUnlocked = () => {
    userInteractionUnlocked = true;
  };

  try {
    window.addEventListener('pointerdown', markUnlocked, { once: true, passive: true });
    window.addEventListener('keydown', markUnlocked, { once: true, passive: true });
    window.addEventListener('touchstart', markUnlocked, { once: true, passive: true });
    window.addEventListener('click', markUnlocked, { once: true, passive: true });
  } catch {
    // ignore listener errors in constrained browsers
  }
}

export function isVoiceInteractionUnlocked(): boolean {
  return userInteractionUnlocked;
}

export function resetVoiceRuntimeForTests(): void {
  userInteractionUnlocked = false;
  unlockListenersAttached = false;
  lastSpokenMessage = '';
  lastSpokenAt = 0;
  activeSequenceToken += 1;
  runtimeVoiceSettings = { ...DEFAULT_VOICE_SETTINGS };
  runtimeScopeKey = null;
  if (activeSpeakTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(activeSpeakTimer);
  }
  activeSpeakTimer = null;
}

export function mapVoiceSpeedToRate(speed: VoiceSpeed): number {
  switch (speed) {
    case 'slow':
      return 0.85;
    case 'fast':
      return 1.22;
    case 'normal':
    default:
      return 1.0;
  }
}

export function getAvailableVoices(): SpeechSynthesisVoice[] {
  if (!isSpeechSynthesisSupported()) return [];
  try {
    const list = window.speechSynthesis.getVoices();
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

export function subscribeVoicesChanged(callback: (voices: SpeechSynthesisVoice[]) => void): () => void {
  if (!isSpeechSynthesisSupported()) return () => {};

  const notify = () => {
    callback(getAvailableVoices());
  };

  notify();

  const synth = window.speechSynthesis;
  let prevHandler: ((this: SpeechSynthesis, ev: Event) => unknown) | null = null;

  if (typeof synth.addEventListener === 'function') {
    synth.addEventListener('voiceschanged', notify);
  } else {
    prevHandler = synth.onvoiceschanged;
    synth.onvoiceschanged = notify;
  }

  return () => {
    try {
      if (typeof synth.removeEventListener === 'function') {
        synth.removeEventListener('voiceschanged', notify);
      } else if (synth.onvoiceschanged === notify) {
        synth.onvoiceschanged = prevHandler;
      }
    } catch {
      // ignore cleanup failures
    }
  };
}

// Conservative, reliable gender cues from well-known OS/Browser voice names & metadata.
// Returns 'unknown' when voice name has no reliable gender token (e.g. "Google বাংলা").
const FEMALE_VOICE_PATTERNS: RegExp[] = [
  /\bfemale\b/i,
  /\bwoman\b/i,
  /\bgirl\b/i,
  /\bnabanita\b/i,
  /\btanisha\b/i,
  /\bkalpana\b/i,
  /\bheera\b/i,
  /\bzira\b/i,
  /\bhazel\b/i,
  /\bsusan\b/i,
  /\bsamantha\b/i,
  /\bvictoria\b/i,
  /\bkaren\b/i,
  /\bserena\b/i,
  /\bkate\b/i,
  /\bemma\b/i,
  /\bamy\b/i,
  /\baria\b/i,
  /\bjenny\b/i,
  /\bsonia\b/i,
  /\blibby\b/i,
  /\btessa\b/i,
  /\bfiona\b/i,
  /\bmoira\b/i,
  /\bveena\b/i,
  /\blekha\b/i,
  /\bneerja\b/i,
  /\bswara\b/i,
  /\bsangeeta\b/i,
  /\bmira\b/i,
];

const MALE_VOICE_PATTERNS: RegExp[] = [
  /\bmale\b/i,
  /\bman\b/i,
  /\bboy\b/i,
  /\bpradeep\b/i,
  /\bbashkar\b/i,
  /\bhemant\b/i,
  /\bravi\b/i,
  /\bprabhat\b/i,
  /\bdavid\b/i,
  /\bmark\b/i,
  /\bgeorge\b/i,
  /\bdaniel\b/i,
  /\balex\b/i,
  /\bryan\b/i,
  /\bguy\b/i,
  /\bthomas\b/i,
  /\boliver\b/i,
  /\barthur\b/i,
  /\bbrian\b/i,
  /\bandrew\b/i,
  /\beric\b/i,
  /\broger\b/i,
  /\bchris\b/i,
  /\bsteffan\b/i,
  /\bmadhur\b/i,
];

export function detectVoiceGenderFromMetadata(
  voice: Pick<SpeechSynthesisVoice, 'name' | 'voiceURI'>
): VoiceGender | 'unknown' {
  const haystack = `${voice.name || ''} ${voice.voiceURI || ''}`.trim();
  if (!haystack) return 'unknown';

  // Check female before male because "\bfemale\b" vs "\bmale\b" are word-bounded,
  // and this also stays explicit if anything unusual appears.
  if (FEMALE_VOICE_PATTERNS.some(rx => rx.test(haystack))) {
    return 'female';
  }
  if (MALE_VOICE_PATTERNS.some(rx => rx.test(haystack))) {
    return 'male';
  }
  return 'unknown';
}

function getLanguagePriorityScore(
  voice: Pick<SpeechSynthesisVoice, 'lang' | 'name'>,
  targetLanguage: VoiceLanguage
): number {
  const lang = String(voice.lang || '').toLowerCase().replace('_', '-');
  const name = String(voice.name || '').toLowerCase();

  if (targetLanguage === 'bn') {
    if (lang === 'bn-bd') return 100;
    if (lang === 'bn-in') return 90;
    if (lang === 'bn' || lang.startsWith('bn-')) return 80;
    if (name.includes('bengali') || name.includes('bangla') || name.includes('বাংলা')) return 75;
    return 0;
  }

  // English
  if (lang === 'en-us') return 100;
  if (lang === 'en-gb') return 95;
  if (lang === 'en-au' || lang === 'en-in' || lang === 'en-ca') return 85;
  if (lang === 'en' || lang.startsWith('en-')) return 80;
  if (name.includes('english')) return 70;
  return 0;
}

/**
 * Selects the best browser SpeechSynthesisVoice based on language (bn-BD -> bn-IN -> bn, or en-US -> en-GB -> en)
 * and gender metadata without falsely claiming certainty when browser voices omit gender info.
 */
export function getSelectedVoice(
  settings: VoiceAssistantSettings,
  providedVoices?: SpeechSynthesisVoice[]
): VoiceSelectionResult {
  const voices = providedVoices ?? getAvailableVoices();
  if (voices.length === 0) {
    return {
      voice: null,
      matchedLanguage: false,
      matchedGender: false,
      genderMetadataReliable: false,
      detectedGender: 'unknown',
      availableCount: 0,
      fallbackReason:
        settings.language === 'bn'
          ? 'Browser voice list এখনও লোড হয়নি বা এই ডিভাইসে কোনো voice পাওয়া যায়নি।'
          : 'No browser speech voices available on this device yet.',
    };
  }

  const languageCandidates = voices
    .map(voice => ({
      voice,
      langScore: getLanguagePriorityScore(voice, settings.language),
      detectedGender: detectVoiceGenderFromMetadata(voice),
    }))
    .filter(item => item.langScore > 0);

  if (languageCandidates.length === 0) {
    // Language voice unavailable — try gender match or default system voice
    const defaultVoice = voices.find(v => v.default) || voices[0];
    const detected = detectVoiceGenderFromMetadata(defaultVoice);
    return {
      voice: defaultVoice,
      matchedLanguage: false,
      matchedGender: detected === settings.gender,
      genderMetadataReliable: detected !== 'unknown',
      detectedGender: detected,
      availableCount: voices.length,
      fallbackReason:
        settings.language === 'bn'
          ? 'এই ব্রাউজারে বাংলা (bn-BD / bn-IN) Voice পাওয়া যায়নি; available system voice ব্যবহার করা হচ্ছে।'
          : 'No matching English voice found; using default browser voice.',
    };
  }

  const anyGenderKnownInLanguage = languageCandidates.some(c => c.detectedGender !== 'unknown');
  const exactGenderMatches = languageCandidates.filter(c => c.detectedGender === settings.gender);

  // Sort helper preferring exact language priority, then local/default voice
  const sortCandidates = <T extends { voice: SpeechSynthesisVoice; langScore: number }>(list: T[]) =>
    [...list].sort((a, b) => {
      if (b.langScore !== a.langScore) return b.langScore - a.langScore;
      if (a.voice.localService !== b.voice.localService) return a.voice.localService ? -1 : 1;
      if (a.voice.default !== b.voice.default) return a.voice.default ? -1 : 1;
      return a.voice.name.localeCompare(b.voice.name);
    });

  if (exactGenderMatches.length > 0) {
    const chosen = sortCandidates(exactGenderMatches)[0];
    return {
      voice: chosen.voice,
      matchedLanguage: true,
      matchedGender: true,
      genderMetadataReliable: true,
      detectedGender: chosen.detectedGender,
      availableCount: voices.length,
    };
  }

  // Fallback within matching language voices
  const chosen = sortCandidates(languageCandidates)[0];
  const genderLabelBn = settings.gender === 'female' ? 'Female (মেয়ের কণ্ঠ)' : 'Male (ছেলের কণ্ঠ)';
  const genderLabelEn = settings.gender === 'female' ? 'Female' : 'Male';

  const fallbackReason = anyGenderKnownInLanguage
    ? settings.language === 'bn'
      ? `নির্বাচিত ${genderLabelBn} Voice এই ব্রাউজারে পাওয়া যায়নি; available ${chosen.voice.name} ব্যবহার করা হচ্ছে।`
      : `Selected ${genderLabelEn} voice is unavailable in this browser; using ${chosen.voice.name}.`
    : settings.language === 'bn'
    ? `এই ব্রাউজারে Voice-এর Female/Male metadata পাওয়া যায়নি; available Voice (${chosen.voice.name}) ব্যবহার করা হচ্ছে।`
    : `Browser does not expose reliable Female/Male voice metadata for this language; using available voice (${chosen.voice.name}).`;

  return {
    voice: chosen.voice,
    matchedLanguage: true,
    matchedGender: false,
    genderMetadataReliable: anyGenderKnownInLanguage,
    detectedGender: chosen.detectedGender,
    availableCount: voices.length,
    fallbackReason,
  };
}

export function stopVoice(): void {
  activeSequenceToken += 1;
  if (activeSpeakTimer !== null && typeof window !== 'undefined') {
    window.clearTimeout(activeSpeakTimer);
    activeSpeakTimer = null;
  }
  if (!isSpeechSynthesisSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore speech cancel error
  }
}

export function speakMessage(
  rawText: string,
  options: SpeakMessageOptions = {}
): SpeakMessageResult {
  const cleanText = String(rawText || '').trim();
  if (!cleanText) {
    return { spoken: false, reason: 'empty' };
  }

  const effectiveSettings = normalizeVoiceSettings({
    ...runtimeVoiceSettings,
    ...(options.settingsOverride || {}),
  });

  if (!effectiveSettings.enabled) {
    return { spoken: false, reason: 'disabled' };
  }

  if (!isSpeechSynthesisSupported()) {
    return { spoken: false, reason: 'unsupported' };
  }

  // Autoplay policy protection: wait until first user interaction unless invoked directly from click/tap
  if (options.fromUserAction) {
    unlockVoiceEngine();
  } else if (!userInteractionUnlocked) {
    return { spoken: false, reason: 'awaiting_interaction' };
  }

  // Prevent spammy duplicate repeats within cooldown window
  const now = Date.now();
  const cooldownMs = options.dedupeCooldownMs ?? 1500;
  if (!options.force && cleanText === lastSpokenMessage && now - lastSpokenAt < cooldownMs) {
    return { spoken: false, reason: 'duplicate' };
  }

  lastSpokenMessage = cleanText;
  lastSpokenAt = now;

  const selection = getSelectedVoice(effectiveSettings);
  const token = ++activeSequenceToken;

  if (activeSpeakTimer !== null) {
    window.clearTimeout(activeSpeakTimer);
    activeSpeakTimer = null;
  }

  const dispatchUtterance = (textToSpeak: string, followUp?: string) => {
    if (token !== activeSequenceToken) return;
    try {
      const utterance = new SpeechSynthesisUtterance(textToSpeak);
      utterance.lang =
        selection.voice?.lang || (effectiveSettings.language === 'bn' ? 'bn-BD' : 'en-US');
      if (selection.voice) {
        utterance.voice = selection.voice;
      }
      utterance.rate = mapVoiceSpeedToRate(effectiveSettings.speed);
      utterance.volume = Math.max(0, Math.min(1, effectiveSettings.volume / 100));
      utterance.pitch = 1.0;

      utterance.onstart = () => {
        if (token === activeSequenceToken && textToSpeak === cleanText) {
          options.onStart?.();
        }
      };

      utterance.onend = () => {
        if (token !== activeSequenceToken) return;
        if (followUp && followUp.trim()) {
          dispatchUtterance(followUp.trim());
          return;
        }
        options.onEnd?.();
      };

      utterance.onerror = ev => {
        if (token !== activeSequenceToken) return;
        // 'interrupted' and 'canceled' happen normally when newer high-priority voice preempts previous speech
        if (ev?.error === 'interrupted' || ev?.error === 'canceled') {
          return;
        }
        options.onError?.(ev?.error || 'speech_error');
      };

      window.speechSynthesis.speak(utterance);
    } catch (err: any) {
      options.onError?.(err?.message || 'Unable to trigger speech synthesis');
    }
  };

  const resolvedFollowUp =
    options.followUpText ||
    (options.followUpEvent
      ? VOICE_EVENT_MESSAGES[options.followUpEvent]?.[effectiveSettings.language]
      : undefined);

  try {
    const synth = window.speechSynthesis;
    const wasBusy = Boolean(synth.speaking || synth.pending);
    synth.cancel();

    // Small async tick only if interrupting active speech (fixes Windows Chrome & Android Chrome cancel+speak race)
    if (wasBusy) {
      activeSpeakTimer = window.setTimeout(() => {
        activeSpeakTimer = null;
        dispatchUtterance(cleanText, resolvedFollowUp);
      }, 35);
    } else {
      dispatchUtterance(cleanText, resolvedFollowUp);
    }

    return { spoken: true, selection };
  } catch {
    return { spoken: false, reason: 'error', selection };
  }
}

export function speakVoiceEvent(
  eventKey: VoiceEventKey,
  options: Omit<SpeakMessageOptions, 'followUpText'> & {
    followUpEvent?: VoiceEventKey;
  } = {}
): SpeakMessageResult {
  const effectiveSettings = normalizeVoiceSettings({
    ...runtimeVoiceSettings,
    ...(options.settingsOverride || {}),
  });
  const localizedMessage = VOICE_EVENT_MESSAGES[eventKey]?.[effectiveSettings.language];
  if (!localizedMessage) {
    return { spoken: false, reason: 'empty' };
  }
  return speakMessage(localizedMessage, {
    ...options,
    settingsOverride: effectiveSettings,
  });
}

export function testVoiceAssistant(
  settingsOverride?: Partial<VoiceAssistantSettings>,
  callbacks?: Pick<SpeakMessageOptions, 'onStart' | 'onEnd' | 'onError'>
): SpeakMessageResult {
  const effective = normalizeVoiceSettings({
    ...runtimeVoiceSettings,
    ...(settingsOverride || {}),
    // Test button always speaks with current selected preferences even if user is testing before turning ON
    enabled: true,
  });
  return speakVoiceEvent('test', {
    settingsOverride: effective,
    fromUserAction: true,
    force: true,
    dedupeCooldownMs: 0,
    ...callbacks,
  });
}
