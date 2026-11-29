import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import {
  FeedbackMessage,
  globalFeedback,
  NotifyOptions,
  RunActionOptions,
  RunActionResult,
} from '../utils/feedbackStore';

interface ActionFeedbackContextType {
  messages: FeedbackMessage[];
  busyKeys: string[];
  isBusy: (actionKey: string) => boolean;
  notify: (options: NotifyOptions) => string;
  showLoading: (title: string, message?: string, id?: string) => string;
  showSuccess: (title: string, message?: string, id?: string) => string;
  showInfo: (title: string, message?: string, id?: string) => string;
  showWarning: (title: string, message?: string, id?: string) => string;
  showError: (
    title: string,
    message?: string,
    options?: {
      id?: string;
      onRetry?: () => void | Promise<void>;
      retryLabel?: string;
      durationMs?: number;
    }
  ) => string;
  dismiss: (id: string) => void;
  clearAll: () => void;
  runAction: <T>(options: RunActionOptions<T>) => Promise<RunActionResult<T>>;
}

const ActionFeedbackContext = createContext<ActionFeedbackContextType | undefined>(undefined);

export const ActionFeedbackProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [messages, setMessages] = useState<FeedbackMessage[]>(() => globalFeedback.getItems());
  const [busyKeys, setBusyKeys] = useState<string[]>(() => globalFeedback.getBusyKeys());

  useEffect(() => {
    return globalFeedback.subscribe(() => {
      setMessages(globalFeedback.getItems());
      setBusyKeys(globalFeedback.getBusyKeys());
    });
  }, []);

  const isBusy = useCallback((actionKey: string) => busyKeys.includes(actionKey), [busyKeys]);

  const notify = useCallback((options: NotifyOptions) => globalFeedback.notify(options), []);
  const showLoading = useCallback(
    (title: string, message?: string, id?: string) => globalFeedback.showLoading(title, message, id),
    []
  );
  const showSuccess = useCallback(
    (title: string, message?: string, id?: string) => globalFeedback.showSuccess(title, message, id),
    []
  );
  const showInfo = useCallback(
    (title: string, message?: string, id?: string) => globalFeedback.showInfo(title, message, id),
    []
  );
  const showWarning = useCallback(
    (title: string, message?: string, id?: string) => globalFeedback.showWarning(title, message, id),
    []
  );
  const showError = useCallback(
    (
      title: string,
      message?: string,
      options?: {
        id?: string;
        onRetry?: () => void | Promise<void>;
        retryLabel?: string;
        durationMs?: number;
      }
    ) => globalFeedback.showError(title, message, options),
    []
  );
  const dismiss = useCallback((id: string) => globalFeedback.dismiss(id), []);
  const clearAll = useCallback(() => globalFeedback.clearAll(), []);
  const runAction = useCallback(
    <T,>(options: RunActionOptions<T>) => globalFeedback.runAction(options),
    []
  );

  const value = useMemo<ActionFeedbackContextType>(
    () => ({
      messages,
      busyKeys,
      isBusy,
      notify,
      showLoading,
      showSuccess,
      showInfo,
      showWarning,
      showError,
      dismiss,
      clearAll,
      runAction,
    }),
    [
      messages,
      busyKeys,
      isBusy,
      notify,
      showLoading,
      showSuccess,
      showInfo,
      showWarning,
      showError,
      dismiss,
      clearAll,
      runAction,
    ]
  );

  return <ActionFeedbackContext.Provider value={value}>{children}</ActionFeedbackContext.Provider>;
};

export const useActionFeedback = (): ActionFeedbackContextType => {
  const ctx = useContext(ActionFeedbackContext);
  if (ctx) return ctx;
  // Safe fallback bound to global store so isolated widgets never crash if mounted outside provider
  return {
    messages: globalFeedback.getItems(),
    busyKeys: globalFeedback.getBusyKeys(),
    isBusy: (key: string) => globalFeedback.isBusy(key),
    notify: opts => globalFeedback.notify(opts),
    showLoading: (t, m, id) => globalFeedback.showLoading(t, m, id),
    showSuccess: (t, m, id) => globalFeedback.showSuccess(t, m, id),
    showInfo: (t, m, id) => globalFeedback.showInfo(t, m, id),
    showWarning: (t, m, id) => globalFeedback.showWarning(t, m, id),
    showError: (t, m, opts) => globalFeedback.showError(t, m, opts),
    dismiss: id => globalFeedback.dismiss(id),
    clearAll: () => globalFeedback.clearAll(),
    runAction: opts => globalFeedback.runAction(opts),
  };
};
