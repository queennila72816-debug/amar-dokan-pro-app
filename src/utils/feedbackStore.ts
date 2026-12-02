export type FeedbackTone = 'loading' | 'success' | 'error' | 'warning' | 'info';

export interface FeedbackMessage {
  id: string;
  tone: FeedbackTone;
  title: string;
  message?: string;
  durationMs: number;
  retryLabel?: string;
  onRetry?: () => void | Promise<void>;
  createdAt: number;
}

export interface NotifyOptions {
  id?: string;
  tone: FeedbackTone;
  title: string;
  message?: string;
  durationMs?: number;
  retryLabel?: string;
  onRetry?: () => void | Promise<void>;
  essential?: boolean;
}

export interface FeedbackStoreOptions {
  suppressRoutineSuccess?: boolean;
  suppressRoutineInfo?: boolean;
}

export interface RunActionOptions<T> {
  actionKey: string;
  loadingTitle: string;
  loadingMessage?: string;
  successTitle?: string | ((result: T) => string);
  successMessage?: string | ((result: T) => string | undefined);
  errorTitle?: string;
  permissionAllowed?: boolean;
  permissionMessage?: string;
  requiresOnline?: boolean;
  isOnline?: boolean;
  retryable?: boolean;
  essentialSuccess?: boolean;
  onRetry?: () => void | Promise<void>;
  onRetryOverride?: () => void | Promise<void>;
  fn?: () => Promise<T> | T;
  action?: () => Promise<T> | T;
}

export interface RunActionResult<T> {
  ok: boolean;
  skippedDuplicate?: boolean;
  data?: T;
  error?: string;
}

const DEFAULT_DURATIONS: Record<FeedbackTone, number> = {
  loading: 0, // sticky until completed or dismissed
  success: 3500,
  info: 3200,
  warning: 4500,
  error: 6200,
};

const MAX_VISIBLE_TOASTS = 4;
const DUPLICATE_COOLDOWN_MS = 1400;

export class FeedbackStore {
  private items: FeedbackMessage[] = [];
  private busyKeys = new Set<string>();
  private timers = new Map<string, ReturnType<typeof setTimeout>>();
  private recentFingerprints = new Map<string, { id: string; at: number }>();
  private listeners = new Set<() => void>();
  private suppressRoutineSuccess: boolean;
  private suppressRoutineInfo: boolean;

  constructor(options: FeedbackStoreOptions = {}) {
    this.suppressRoutineSuccess = Boolean(options.suppressRoutineSuccess);
    this.suppressRoutineInfo = Boolean(options.suppressRoutineInfo);
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    this.listeners.forEach(fn => {
      try {
        fn();
      } catch {
        // ignore subscriber errors
      }
    });
  }

  getItems(): FeedbackMessage[] {
    return this.items;
  }

  getBusyKeys(): string[] {
    return Array.from(this.busyKeys);
  }

  isBusy(actionKey: string): boolean {
    return this.busyKeys.has(actionKey);
  }

  private clearTimer(id: string): void {
    const t = this.timers.get(id);
    if (t !== undefined) {
      clearTimeout(t);
      this.timers.delete(id);
    }
  }

  notify(options: NotifyOptions): string {
    if (
      !options.essential &&
      ((options.tone === 'success' && this.suppressRoutineSuccess) ||
        (options.tone === 'info' && this.suppressRoutineInfo))
    ) {
      if (options.id) {
        this.dismiss(options.id);
      }
      return options.id || '';
    }

    const now = Date.now();
    const fingerprint = `${options.tone}|${options.title}|${options.message || ''}`;

    // Deduplicate rapid identical non-loading notifications so toast container never stacks spam
    if (options.tone !== 'loading') {
      const recent = this.recentFingerprints.get(fingerprint);
      if (recent && now - recent.at < DUPLICATE_COOLDOWN_MS) {
        const existingActive = this.items.find(item => item.id === recent.id);
        if (existingActive) {
          this.recentFingerprints.set(fingerprint, { id: existingActive.id, at: now });
          return existingActive.id;
        }
      }
    }

    const id =
      options.id ||
      `fb_${now.toString(36)}_${Math.random().toString(36).slice(2, 6)}`;

    this.clearTimer(id);

    const hasRetry = typeof options.onRetry === 'function';
    const durationMs =
      options.durationMs !== undefined
        ? options.durationMs
        : options.tone === 'error' && hasRetry
        ? 0
        : DEFAULT_DURATIONS[options.tone];

    const entry: FeedbackMessage = {
      id,
      tone: options.tone,
      title: options.title,
      message: options.message,
      durationMs,
      retryLabel: options.retryLabel || 'Retry',
      onRetry: options.onRetry,
      createdAt: now,
    };

    const idx = this.items.findIndex(item => item.id === id);
    if (idx >= 0) {
      const next = [...this.items];
      next[idx] = entry;
      this.items = next;
    } else {
      const next = [...this.items, entry];
      if (next.length > MAX_VISIBLE_TOASTS) {
        const overflow = next.slice(0, next.length - MAX_VISIBLE_TOASTS);
        overflow.forEach(removed => this.clearTimer(removed.id));
        this.items = next.slice(next.length - MAX_VISIBLE_TOASTS);
      } else {
        this.items = next;
      }
    }

    if (options.tone !== 'loading') {
      this.recentFingerprints.set(fingerprint, { id, at: now });
      if (this.recentFingerprints.size > 40) {
        const cutoff = now - DUPLICATE_COOLDOWN_MS * 2;
        this.recentFingerprints.forEach((v, k) => {
          if (v.at < cutoff) this.recentFingerprints.delete(k);
        });
      }
    }

    if (durationMs > 0) {
      const timer = setTimeout(() => {
        this.dismiss(id);
      }, durationMs);
      this.timers.set(id, timer);
    }

    this.emit();
    return id;
  }

  showLoading(title: string, message?: string, id?: string): string {
    return this.notify({ id, tone: 'loading', title, message, durationMs: 0 });
  }

  showSuccess(title: string, message?: string, id?: string): string {
    return this.notify({ id, tone: 'success', title, message });
  }

  showInfo(title: string, message?: string, id?: string): string {
    return this.notify({ id, tone: 'info', title, message });
  }

  showWarning(title: string, message?: string, id?: string): string {
    return this.notify({ id, tone: 'warning', title, message });
  }

  showError(
    title: string,
    message?: string,
    options?: {
      id?: string;
      onRetry?: () => void | Promise<void>;
      retryLabel?: string;
      durationMs?: number;
    }
  ): string {
    return this.notify({
      id: options?.id,
      tone: 'error',
      title,
      message,
      onRetry: options?.onRetry,
      retryLabel: options?.retryLabel,
      durationMs: options?.durationMs,
    });
  }

  dismiss(id: string): void {
    this.clearTimer(id);
    const next = this.items.filter(item => item.id !== id);
    if (next.length !== this.items.length) {
      this.items = next;
      this.emit();
    }
  }

  clearAll(): void {
    this.timers.forEach(timer => clearTimeout(timer));
    this.timers.clear();
    if (this.items.length > 0) {
      this.items = [];
      this.emit();
    }
  }

  async runAction<T>(options: RunActionOptions<T>): Promise<RunActionResult<T>> {
    const {
      actionKey,
      loadingTitle,
      loadingMessage,
      successTitle,
      successMessage,
      errorTitle = 'Action failed',
      permissionAllowed = true,
      permissionMessage = 'You do not have permission to perform this action.',
      requiresOnline = false,
      isOnline = true,
      retryable = true,
      onRetry,
      onRetryOverride,
      fn,
      action,
    } = options;

    const runner = fn || action;
    if (!runner) {
      const msg = 'No action handler provided.';
      this.showError(errorTitle, msg);
      return { ok: false, error: msg };
    }

    if (!permissionAllowed) {
      this.showWarning('Permission Denied', permissionMessage);
      return { ok: false, error: permissionMessage };
    }

    if (requiresOnline && !isOnline) {
      const offlineMsg = 'Internet disconnected. Please reconnect and try again.';
      this.showWarning('Offline', offlineMsg);
      return { ok: false, error: offlineMsg };
    }

    if (this.busyKeys.has(actionKey)) {
      return { ok: false, skippedDuplicate: true, error: 'Action already in progress.' };
    }

    this.busyKeys.add(actionKey);
    const toastId = `action_${actionKey}`;
    this.showLoading(loadingTitle, loadingMessage, toastId);
    this.emit();

    try {
      const data = await runner();
      const resolvedTitle =
        typeof successTitle === 'function'
          ? successTitle(data)
          : successTitle || 'Completed successfully';
      const resolvedMessage =
        typeof successMessage === 'function' ? successMessage(data) : successMessage;

      this.notify({
        id: toastId,
        tone: 'success',
        title: resolvedTitle,
        message: resolvedMessage,
        essential: options.essentialSuccess,
      });
      return { ok: true, data };
    } catch (err: any) {
      const reason = err?.message ? String(err.message) : 'Unexpected error occurred.';
      const retryHandler =
        retryable !== false
          ? onRetryOverride ||
            onRetry ||
            (() => {
              void this.runAction(options);
            })
          : undefined;
      this.showError(errorTitle, reason, {
        id: toastId,
        onRetry: retryHandler,
      });
      return { ok: false, error: reason };
    } finally {
      this.busyKeys.delete(actionKey);
      this.emit();
    }
  }
}

export const globalFeedback = new FeedbackStore({
  suppressRoutineSuccess: true,
  suppressRoutineInfo: true,
});
