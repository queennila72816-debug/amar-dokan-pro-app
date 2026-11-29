import assert from 'node:assert/strict';
import React from 'react';
import { renderToString } from 'react-dom/server';
import {
  DEFAULT_VOICE_SETTINGS,
  VOICE_EVENT_MESSAGES,
  getSelectedVoice,
  isSpeechSynthesisSupported,
  loadVoiceSettings,
  mapVoiceSpeedToRate,
  resetVoiceRuntimeForTests,
  saveVoiceSettings,
  setVoiceRuntimeScope,
  speakMessage,
  speakVoiceEvent,
  stopVoice,
  subscribeVoicesChanged,
  testVoiceAssistant,
  unlockVoiceEngine,
} from '../src/utils/voiceAssistant';
import { mergeProductivityPreferences } from '../src/utils/userPreferencesService';
import { VoiceAssistantSettings } from '../src/types';
import { ThemeProvider } from '../src/context/ThemeContext';
import { AppProvider } from '../src/context/AppContext';
import { SettingsView } from '../src/components/settings/SettingsView';
import { VoiceAssistantSettingsSection } from '../src/components/settings/VoiceAssistantSettingsSection';

// LocalStorage polyfill for Node environment
const memStore = new Map<string, string>();
(globalThis as any).localStorage = {
  getItem: (k: string) => memStore.get(k) ?? null,
  setItem: (k: string, v: string) => {
    memStore.set(k, String(v));
  },
  removeItem: (k: string) => {
    memStore.delete(k);
  },
  clear: () => {
    memStore.clear();
  },
};

function makeVoice(
  name: string,
  lang: string,
  opts: Partial<SpeechSynthesisVoice> = {}
): SpeechSynthesisVoice {
  return {
    name,
    lang,
    voiceURI: opts.voiceURI || name,
    default: Boolean(opts.default),
    localService: opts.localService !== undefined ? opts.localService : true,
  } as SpeechSynthesisVoice;
}

class MockUtterance {
  text: string;
  lang = '';
  voice: SpeechSynthesisVoice | null = null;
  rate = 1;
  volume = 1;
  pitch = 1;
  onstart: ((ev?: any) => void) | null = null;
  onend: ((ev?: any) => void) | null = null;
  onerror: ((ev?: any) => void) | null = null;

  constructor(text: string) {
    this.text = text;
  }
}

// ----------------------------------------------------------------------------
// 1. Graceful Fallback When Browser SpeechSynthesis API is Unavailable
// ----------------------------------------------------------------------------
delete (globalThis as any).window;
delete (globalThis as any).SpeechSynthesisUtterance;
resetVoiceRuntimeForTests();

assert.equal(isSpeechSynthesisSupported(), false);
const unsupportedRes = speakVoiceEvent('sale_success', { fromUserAction: true });
assert.equal(unsupportedRes.spoken, false);
assert.equal(unsupportedRes.reason, 'unsupported');
stopVoice(); // Must not throw when speechSynthesis is unavailable

// ----------------------------------------------------------------------------
// 2. Setup Mock Windows/Android Chrome SpeechSynthesis Environment
// ----------------------------------------------------------------------------
const spokenUtterances: MockUtterance[] = [];
let cancelCount = 0;
let voicesList: SpeechSynthesisVoice[] = [
  makeVoice('Microsoft David Desktop', 'en-US'),
  makeVoice('Microsoft Zira Desktop', 'en-US'),
  makeVoice('Google UK English Female', 'en-GB'),
  makeVoice('Google UK English Male', 'en-GB'),
  makeVoice('Microsoft Pradeep Online (Natural)', 'bn-IN'),
  makeVoice('Microsoft Nabanita Online (Natural)', 'bn-BD'),
];

const listeners = new Map<string, Set<() => void>>();

const mockSpeechSynthesis = {
  speaking: false,
  pending: false,
  onvoiceschanged: null as (() => void) | null,
  getVoices: () => voicesList,
  addEventListener: (event: string, fn: () => void) => {
    if (!listeners.has(event)) listeners.set(event, new Set());
    listeners.get(event)!.add(fn);
  },
  removeEventListener: (event: string, fn: () => void) => {
    listeners.get(event)?.delete(fn);
  },
  cancel: () => {
    cancelCount += 1;
    mockSpeechSynthesis.speaking = false;
    mockSpeechSynthesis.pending = false;
  },
  speak: (utt: MockUtterance) => {
    spokenUtterances.push(utt);
    mockSpeechSynthesis.speaking = true;
    utt.onstart?.();
    utt.onend?.();
    mockSpeechSynthesis.speaking = false;
  },
};

(globalThis as any).SpeechSynthesisUtterance = MockUtterance;
(globalThis as any).window = {
  localStorage: (globalThis as any).localStorage,
  speechSynthesis: mockSpeechSynthesis,
  setTimeout: globalThis.setTimeout.bind(globalThis),
  clearTimeout: globalThis.clearTimeout.bind(globalThis),
  addEventListener: () => {},
  removeEventListener: () => {},
};

assert.equal(isSpeechSynthesisSupported(), true);

// ----------------------------------------------------------------------------
// 3. Default Settings, Persistence Across Refresh, & Speed/Volume Controls
// ----------------------------------------------------------------------------
assert.equal(DEFAULT_VOICE_SETTINGS.language, 'bn');
assert.equal(DEFAULT_VOICE_SETTINGS.enabled, true);

const customSettings: VoiceAssistantSettings = {
  enabled: true,
  language: 'en',
  gender: 'male',
  speed: 'fast',
  volume: 65,
};
setVoiceRuntimeScope('user_1_biz_1');
saveVoiceSettings(customSettings, 'user_1_biz_1');

// Simulate browser refresh via reset + reload
resetVoiceRuntimeForTests();
setVoiceRuntimeScope('user_1_biz_1');
const reloaded = loadVoiceSettings('user_1_biz_1');
assert.deepEqual(reloaded, customSettings);

// Verify UserProductivityPreferences persistence merge
const mergedPrefs = mergeProductivityPreferences({ voiceAssistant: customSettings });
assert.deepEqual(mergedPrefs.voiceAssistant, customSettings);

assert.equal(mapVoiceSpeedToRate('slow'), 0.85);
assert.equal(mapVoiceSpeedToRate('normal'), 1.0);
assert.equal(mapVoiceSpeedToRate('fast'), 1.22);

// ----------------------------------------------------------------------------
// 4. Voice Selection Logic (bn-BD / bn-IN, en-US / en-GB, Female / Male, & Unknown Gender Honesty)
// ----------------------------------------------------------------------------
const bnFemale = getSelectedVoice({
  enabled: true,
  language: 'bn',
  gender: 'female',
  speed: 'normal',
  volume: 85,
});
assert.equal(bnFemale.voice?.lang, 'bn-BD');
assert.equal(bnFemale.matchedLanguage, true);
assert.equal(bnFemale.matchedGender, true);
assert.equal(bnFemale.fallbackReason, undefined);

const bnMale = getSelectedVoice({
  enabled: true,
  language: 'bn',
  gender: 'male',
  speed: 'normal',
  volume: 85,
});
assert.equal(bnMale.voice?.lang, 'bn-IN');
assert.equal(bnMale.matchedLanguage, true);
assert.equal(bnMale.matchedGender, true);

const enFemale = getSelectedVoice({
  enabled: true,
  language: 'en',
  gender: 'female',
  speed: 'normal',
  volume: 85,
});
assert.equal(enFemale.voice?.name, 'Microsoft Zira Desktop');
assert.equal(enFemale.matchedGender, true);

const enMale = getSelectedVoice({
  enabled: true,
  language: 'en',
  gender: 'male',
  speed: 'normal',
  volume: 85,
});
assert.equal(enMale.voice?.name, 'Microsoft David Desktop');
assert.equal(enMale.matchedGender, true);

// Honest unknown gender metadata handling (e.g. Android/Windows Chrome exposing only "Google বাংলা")
const chromeAmbiguousVoices = [makeVoice('Google বাংলা', 'bn-BD')];
const ambiguousResult = getSelectedVoice(
  { enabled: true, language: 'bn', gender: 'male', speed: 'normal', volume: 80 },
  chromeAmbiguousVoices
);
assert.equal(ambiguousResult.voice?.name, 'Google বাংলা');
assert.equal(ambiguousResult.matchedLanguage, true);
assert.equal(ambiguousResult.matchedGender, false);
assert.equal(ambiguousResult.genderMetadataReliable, false);
assert.ok(ambiguousResult.fallbackReason && ambiguousResult.fallbackReason.length > 0);

// Delayed voiceschanged event update check
let observedVoiceCount = 0;
const unsub = subscribeVoicesChanged(list => {
  observedVoiceCount = list.length;
});
assert.equal(observedVoiceCount, 6);
voicesList = [...voicesList, makeVoice('Android Bangla Voice', 'bn-BD')];
listeners.get('voiceschanged')?.forEach(fn => fn());
assert.equal(observedVoiceCount, 7);
unsub();

// ----------------------------------------------------------------------------
// 5. Autoplay Policy Unlock, ON/OFF Guard, Test Voice, Stop Voice, & Retail Events
// ----------------------------------------------------------------------------
resetVoiceRuntimeForTests();
// Before user interaction, passive event is safely deferred
const beforeUnlock = speakVoiceEvent('product_added');
assert.equal(beforeUnlock.spoken, false);
assert.equal(beforeUnlock.reason, 'awaiting_interaction');

// Test Voice works on direct user click and tests Bangla & English exact text + speed + volume
spokenUtterances.length = 0;
let started = false;
let ended = false;
const bnTest = testVoiceAssistant(
  { enabled: true, language: 'bn', gender: 'female', speed: 'slow', volume: 50 },
  {
    onStart: () => {
      started = true;
    },
    onEnd: () => {
      ended = true;
    },
  }
);
assert.equal(bnTest.spoken, true);
assert.equal(started, true);
assert.equal(ended, true);
assert.equal(
  spokenUtterances[spokenUtterances.length - 1].text,
  'আমি Protiva Voice Assistant। আপনার দোকানের কাজ সহজ করতে আমি প্রস্তুত।'
);
assert.equal(spokenUtterances[spokenUtterances.length - 1].rate, 0.85);
assert.equal(spokenUtterances[spokenUtterances.length - 1].volume, 0.5);

const enTest = testVoiceAssistant({
  enabled: true,
  language: 'en',
  gender: 'male',
  speed: 'fast',
  volume: 100,
});
assert.equal(enTest.spoken, true);
assert.equal(
  spokenUtterances[spokenUtterances.length - 1].text,
  'I am Protiva Voice Assistant. I am ready to help you.'
);
assert.equal(spokenUtterances[spokenUtterances.length - 1].rate, 1.22);
assert.equal(spokenUtterances[spokenUtterances.length - 1].volume, 1.0);

// Stop Voice cancels playback
const prevCancels = cancelCount;
stopVoice();
assert.equal(cancelCount, prevCancels + 1);

// Master OFF blocks all passive events
saveVoiceSettings({ ...DEFAULT_VOICE_SETTINGS, enabled: false });
unlockVoiceEngine();
const offRes = speakVoiceEvent('sale_success');
assert.equal(offRes.spoken, false);
assert.equal(offRes.reason, 'disabled');

// Re-enable and verify all POS, Purchase, Stock, Customer & Duplicate Suppression flows
saveVoiceSettings({ ...DEFAULT_VOICE_SETTINGS, enabled: true, language: 'bn' });
spokenUtterances.length = 0;

// POS Product Add + Duplicate Suppression
const add1 = speakVoiceEvent('product_added');
assert.equal(add1.spoken, true);
assert.equal(spokenUtterances[spokenUtterances.length - 1].text, VOICE_EVENT_MESSAGES.product_added.bn);

// Immediate duplicate within cooldown is suppressed cleanly
const addDup = speakVoiceEvent('product_added');
assert.equal(addDup.spoken, false);
assert.equal(addDup.reason, 'duplicate');

// Stock Out & Low Stock warnings
assert.equal(speakVoiceEvent('stock_out').spoken, true);
assert.equal(spokenUtterances[spokenUtterances.length - 1].text, 'সতর্কতা! এই প্রোডাক্টের স্টক শেষ।');

assert.equal(speakVoiceEvent('stock_low').spoken, true);
assert.equal(spokenUtterances[spokenUtterances.length - 1].text, 'সতর্কতা! এই প্রোডাক্টের স্টক কম।');

// Customer Required
assert.equal(speakVoiceEvent('customer_required').spoken, true);
assert.equal(spokenUtterances[spokenUtterances.length - 1].text, 'কাস্টমার নির্বাচন করুন।');

// Sale Success + Invoice Creation follow-up
assert.equal(speakVoiceEvent('sale_success', { followUpEvent: 'invoice_created' }).spoken, true);
assert.equal(spokenUtterances[spokenUtterances.length - 2].text, 'বিক্রয় সফল হয়েছে।');
assert.equal(spokenUtterances[spokenUtterances.length - 1].text, 'ইনভয়েস তৈরি হয়েছে।');

// Purchase Entry + Stock Updated follow-up
assert.equal(speakVoiceEvent('purchase_success', { followUpEvent: 'stock_updated' }).spoken, true);
assert.equal(spokenUtterances[spokenUtterances.length - 2].text, 'ক্রয় এন্ট্রি সফল হয়েছে।');
assert.equal(spokenUtterances[spokenUtterances.length - 1].text, 'প্রোডাক্টের স্টক আপডেট হয়েছে।');

// Custom direct message check
assert.equal(speakMessage('Custom check', { force: true }).spoken, true);

// ----------------------------------------------------------------------------
// 6. Real React Component Render Verification (SettingsView & VoiceAssistantSettingsSection without ProductivityProvider)
// ----------------------------------------------------------------------------
if (typeof (globalThis as any).document === 'undefined') {
  (globalThis as any).document = {
    documentElement: {
      classList: { add: () => {}, remove: () => {} },
      setAttribute: () => {},
    },
  };
}
if (typeof (globalThis as any).window.matchMedia !== 'function') {
  (globalThis as any).window.matchMedia = () => ({
    matches: false,
    addEventListener: () => {},
    removeEventListener: () => {},
  });
}

const voiceSectionHtml = renderToString(
  React.createElement(
    ThemeProvider,
    null,
    React.createElement(
      AppProvider,
      null,
      React.createElement(VoiceAssistantSettingsSection)
    )
  )
);
assert.ok(voiceSectionHtml.includes('Voice Assistant (Free Browser Speech)'));
assert.ok(voiceSectionHtml.includes('Test Voice'));
assert.ok(voiceSectionHtml.includes('Stop Voice'));

const settingsHtml = renderToString(
  React.createElement(
    ThemeProvider,
    null,
    React.createElement(
      AppProvider,
      null,
      React.createElement(SettingsView)
    )
  )
);
assert.ok(settingsHtml.includes('Settings &amp; Store Control Center'));
assert.ok(settingsHtml.includes('Voice Assistant (Free Browser Speech)'));

console.log('ALL VOICE ASSISTANT TESTS PASSED');
