import React, { useEffect, useMemo, useState } from 'react';
import { useApp } from '../../context/AppContext';
import { useActionFeedback } from '../../context/ActionFeedbackContext';
import { VoiceAssistantSettings, VoiceGender, VoiceLanguage, VoiceSpeed } from '../../types';
import {
  attachVoiceInteractionUnlockers,
  getAvailableVoices,
  getSelectedVoice,
  isSpeechSynthesisSupported,
  loadVoiceSettings,
  normalizeVoiceSettings,
  saveVoiceSettings,
  stopVoice,
  subscribeVoicesChanged,
  testVoiceAssistant,
} from '../../utils/voiceAssistant';
import {
  loadLocalUserPreferences,
  saveLocalUserPreferences,
  saveUserPreferencesToSupabase,
} from '../../utils/userPreferencesService';
import { isSupabaseConfigured } from '../../lib/supabase';
import { Module2DIcon } from '../icons/Protiva2DIcons';
import {
  AlertTriangle,
  CheckCircle2,
  Play,
  Square,
  Volume2,
  VolumeX,
} from 'lucide-react';

export const VoiceAssistantSettingsSection: React.FC = () => {
  const { user, activeBusinessId } = useApp();
  const feedback = useActionFeedback();
  const voiceScopeKey = `${user?.id || 'guest'}_${activeBusinessId || 'default'}`;

  const [voiceSettings, setVoiceSettings] = useState<VoiceAssistantSettings>(() =>
    loadVoiceSettings(voiceScopeKey)
  );
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>(() => {
    try {
      return getAvailableVoices();
    } catch {
      return [];
    }
  });
  const [isTestingVoice, setIsTestingVoice] = useState(false);
  const [voiceFeedback, setVoiceFeedback] = useState<string | null>(null);

  const speechSupported = useMemo(() => {
    try {
      return isSpeechSynthesisSupported();
    } catch {
      return false;
    }
  }, []);

  // Re-load saved Voice Settings if active user or store changes
  useEffect(() => {
    attachVoiceInteractionUnlockers();
    setVoiceSettings(loadVoiceSettings(voiceScopeKey));
  }, [voiceScopeKey]);

  useEffect(() => {
    if (!speechSupported) return;
    try {
      const unsubscribe = subscribeVoicesChanged(updated => {
        setVoices(Array.isArray(updated) ? updated : []);
      });
      return () => {
        unsubscribe();
      };
    } catch {
      return undefined;
    }
  }, [speechSupported]);

  useEffect(() => {
    return () => {
      try {
        stopVoice();
      } catch {
        // ignore cleanup errors
      }
    };
  }, []);

  const voiceSelection = useMemo(() => {
    try {
      return getSelectedVoice(voiceSettings, voices);
    } catch {
      return {
        voice: null,
        matchedLanguage: false,
        matchedGender: false,
        genderMetadataReliable: false,
        detectedGender: 'unknown' as const,
        availableCount: 0,
        fallbackReason: 'Unable to inspect browser voices on this device.',
      };
    }
  }, [voiceSettings, voices]);

  const persistVoiceSettings = (patch: Partial<VoiceAssistantSettings>) => {
    const next = normalizeVoiceSettings({
      ...voiceSettings,
      ...patch,
    });
    setVoiceSettings(next);
    saveVoiceSettings(next, voiceScopeKey);

    try {
      const currentPrefs = loadLocalUserPreferences(user?.id);
      const updatedPrefs = {
        ...currentPrefs,
        voiceAssistant: next,
        updatedAt: new Date().toISOString(),
      };
      saveLocalUserPreferences(updatedPrefs, user?.id);

      if (user?.id && isSupabaseConfigured) {
        saveUserPreferencesToSupabase(user.id, updatedPrefs).catch(() => {});
      }
    } catch {
      // Never fail local UI updates if remote preference sync is unavailable
    }
  };

  const handleToggleEnabled = () => {
    const nextEnabled = !voiceSettings.enabled;
    if (!nextEnabled) {
      stopVoice();
      setIsTestingVoice(false);
    }
    persistVoiceSettings({ enabled: nextEnabled });
    feedback.showInfo(
      nextEnabled ? 'Voice Assistant Enabled' : 'Voice Assistant Muted',
      nextEnabled ? 'Spoken notifications are now active.' : 'Spoken notifications paused.'
    );
  };

  const handleLanguageChange = (language: VoiceLanguage) => {
    stopVoice();
    setIsTestingVoice(false);
    persistVoiceSettings({ language });
  };

  const handleGenderChange = (gender: VoiceGender) => {
    stopVoice();
    setIsTestingVoice(false);
    persistVoiceSettings({ gender });
  };

  const handleSpeedChange = (speed: VoiceSpeed) => {
    persistVoiceSettings({ speed });
  };

  const handleVolumeChange = (volume: number) => {
    persistVoiceSettings({ volume: Math.max(0, Math.min(100, Math.round(volume))) });
  };

  const handleTestVoice = () => {
    setVoiceFeedback(null);
    try {
      const result = testVoiceAssistant(voiceSettings, {
        onStart: () => {
          setIsTestingVoice(true);
          feedback.showInfo('Playing sample voice', `${voiceSettings.language === 'bn' ? 'Bangla' : 'English'} · ${voiceSettings.gender}`);
        },
        onEnd: () => setIsTestingVoice(false),
        onError: reason => {
          setIsTestingVoice(false);
          const msg = `Voice test could not play (${reason}). Check device audio or browser voice pack.`;
          setVoiceFeedback(msg);
          feedback.showWarning('Voice playback blocked', msg);
        },
      });
      if (!result.spoken) {
        setIsTestingVoice(false);
        const msg =
          result.reason === 'unsupported'
            ? 'Browser SpeechSynthesis API is unavailable on this browser.'
            : 'Unable to play test voice on this browser.';
        setVoiceFeedback(msg);
        feedback.showWarning('Voice synthesis unavailable', msg);
      }
    } catch {
      setIsTestingVoice(false);
      setVoiceFeedback('Unable to play test voice on this browser.');
      feedback.showWarning('Voice playback failed', 'Unable to play test voice on this browser.');
    }
  };

  const handleStopVoice = () => {
    try {
      stopVoice();
    } catch {
      // ignore stop errors
    }
    setIsTestingVoice(false);
    feedback.showInfo('Voice playback stopped');
  };

  return (
    <section
      id="voice-assistant-settings"
      className="bg-white dark:bg-[#101B35] rounded-xl border border-slate-200 dark:border-[#1F3158] p-5 space-y-5 text-xs"
    >
      {/* Header + Master ON/OFF Toggle */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-3 border-b border-slate-200 dark:border-[#1F3158]">
        <div className="flex items-start gap-3">
          <Module2DIcon moduleId="voice-assistant" size="header" />
          <div>
            <h3 className="text-sm font-bold text-slate-900 dark:text-white flex items-center gap-2">
              <span>Voice Assistant (Free Browser Speech)</span>
              {!voiceSettings.enabled && (
                <span className="text-[10px] font-semibold px-2 py-0.5 rounded-md bg-slate-100 dark:bg-[#162344] text-slate-500 dark:text-slate-400">
                  Muted
                </span>
              )}
            </h3>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Instant spoken notifications for POS cart, stock alerts, sale completion, invoices &amp; purchase entries using your browser&apos;s built-in voice engine.
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <span className="font-bold text-slate-800 dark:text-slate-200">
            {voiceSettings.enabled ? 'ON' : 'OFF'}
          </span>
          <button
            type="button"
            role="switch"
            aria-checked={voiceSettings.enabled}
            aria-label="Toggle Voice Assistant"
            onClick={handleToggleEnabled}
            className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors ${
              voiceSettings.enabled ? 'bg-emerald-600' : 'bg-slate-300 dark:bg-slate-700'
            }`}
          >
            <span
              className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow transition ${
                voiceSettings.enabled ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Unsupported Browser Warning */}
      {!speechSupported && (
        <div className="p-3 rounded-xl border border-amber-200 dark:border-amber-500/30 bg-amber-50 dark:bg-amber-500/10 text-amber-900 dark:text-amber-200 flex items-start gap-2">
          <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
          <div>
            <div className="font-bold">Browser Voice Synthesis Not Available</div>
            <p className="text-[11px] mt-0.5">
              This browser does not support the built-in SpeechSynthesis API. Protiva will continue running normally with toast and visual alerts.
            </p>
          </div>
        </div>
      )}

      {/* Controls Grid */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
        {/* Language */}
        <div>
          <label
            htmlFor="voice-language-select"
            className="block font-medium text-slate-700 dark:text-slate-300 mb-1"
          >
            Language (ভাষা)
          </label>
          <select
            id="voice-language-select"
            value={voiceSettings.language}
            onChange={e => handleLanguageChange(e.target.value as VoiceLanguage)}
            className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
          >
            <option value="bn">বাংলা (Bangla)</option>
            <option value="en">English</option>
          </select>
        </div>

        {/* Voice Gender */}
        <div>
          <label
            htmlFor="voice-gender-select"
            className="block font-medium text-slate-700 dark:text-slate-300 mb-1"
          >
            Voice Gender (কণ্ঠ)
          </label>
          <select
            id="voice-gender-select"
            value={voiceSettings.gender}
            onChange={e => handleGenderChange(e.target.value as VoiceGender)}
            className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
          >
            <option value="female">Female Voice — মেয়ের কণ্ঠ</option>
            <option value="male">Male Voice — ছেলের কণ্ঠ</option>
          </select>
        </div>

        {/* Voice Speed */}
        <div>
          <label
            htmlFor="voice-speed-select"
            className="block font-medium text-slate-700 dark:text-slate-300 mb-1"
          >
            Voice Speed (গতি)
          </label>
          <select
            id="voice-speed-select"
            value={voiceSettings.speed}
            onChange={e => handleSpeedChange(e.target.value as VoiceSpeed)}
            className="w-full p-2.5 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] text-slate-900 dark:text-white rounded-lg"
          >
            <option value="slow">Slow</option>
            <option value="normal">Normal</option>
            <option value="fast">Fast</option>
          </select>
        </div>

        {/* Voice Volume */}
        <div>
          <div className="flex items-center justify-between mb-1">
            <label
              htmlFor="voice-volume-range"
              className="font-medium text-slate-700 dark:text-slate-300"
            >
              Voice Volume
            </label>
            <span className="font-mono-num font-bold text-slate-900 dark:text-white">
              {voiceSettings.volume}%
            </span>
          </div>
          <div className="h-[38px] px-3 border border-slate-200 dark:border-[#1F3158] bg-white dark:bg-[#0B1428] rounded-lg flex items-center">
            <input
              id="voice-volume-range"
              type="range"
              min={0}
              max={100}
              step={5}
              value={voiceSettings.volume}
              onChange={e => handleVolumeChange(Number(e.target.value))}
              className="w-full accent-[#087F8C] cursor-pointer"
            />
          </div>
        </div>
      </div>

      {/* Selected Voice & Transparent Availability Notice */}
      {speechSupported && (
        <div
          className={`p-3 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-2 ${
            voiceSelection.fallbackReason
              ? 'bg-amber-50/70 dark:bg-amber-500/10 border-amber-200 dark:border-amber-500/30 text-amber-900 dark:text-amber-200'
              : 'bg-slate-50 dark:bg-[#0B1428] border-slate-200 dark:border-[#1F3158] text-slate-700 dark:text-slate-300'
          }`}
        >
          <div className="flex items-start gap-2">
            {voiceSelection.fallbackReason ? (
              <AlertTriangle className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0 mt-0.5" />
            ) : (
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            )}
            <div className="space-y-0.5">
              <div className="font-semibold">
                {voiceSelection.voice ? (
                  <>
                    Active Browser Voice:{' '}
                    <span className="text-slate-900 dark:text-white font-bold">
                      {voiceSelection.voice.name}
                    </span>{' '}
                    <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-white dark:bg-[#162344] border border-slate-200 dark:border-[#1F3158]">
                      {voiceSelection.voice.lang}
                    </span>
                  </>
                ) : (
                  <span>Waiting for browser speech voices to load...</span>
                )}
              </div>
              {voiceSelection.fallbackReason && (
                <div className="text-[11px] leading-snug">{voiceSelection.fallbackReason}</div>
              )}
            </div>
          </div>

          <div className="text-[11px] text-slate-500 dark:text-slate-400 font-mono-num shrink-0">
            {voices.length} system voice{voices.length === 1 ? '' : 's'} detected
          </div>
        </div>
      )}

      {voiceFeedback && (
        <div className="p-2.5 rounded-lg border border-rose-200 dark:border-rose-500/30 bg-rose-50 dark:bg-rose-500/10 text-rose-700 dark:text-rose-300 text-[11px] font-medium">
          {voiceFeedback}
        </div>
      )}

      {/* Test Voice & Stop Voice Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-200 dark:border-[#1F3158]">
        <div className="text-[11px] text-slate-500 dark:text-slate-400">
          Settings save automatically for this store account and persist across browser refreshes.
        </div>

        <div className="flex items-center gap-2.5">
          <button
            type="button"
            disabled={!speechSupported}
            onClick={handleTestVoice}
            title="Play a sample voice announcement"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-[#087F8C] hover:bg-[#066974] text-white font-bold text-xs active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            <span>{isTestingVoice ? 'Speaking...' : 'Test Voice'}</span>
          </button>

          <button
            type="button"
            disabled={!speechSupported}
            onClick={handleStopVoice}
            title="Stop active speech playback"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-slate-100 dark:bg-[#0B1428] hover:bg-slate-200 dark:hover:bg-[#162344] text-slate-800 dark:text-slate-200 border border-slate-200 dark:border-[#1F3158] font-bold text-xs active:scale-95 transition-all disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer"
          >
            <Square className="w-3.5 h-3.5" />
            <span>Stop Voice</span>
          </button>
        </div>
      </div>
    </section>
  );
};
