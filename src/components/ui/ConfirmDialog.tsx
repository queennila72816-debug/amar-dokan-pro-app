import React from 'react';
import { AlertTriangle, HelpCircle } from 'lucide-react';
import { Modal } from './Modal';
import { ActionButton } from './ActionButton';

export interface ConfirmDialogProps {
  isOpen: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  message: React.ReactNode;
  confirmLabel?: string;
  cancelLabel?: string;
  tone?: 'danger' | 'warning' | 'primary';
  loading?: boolean;
}

export const ConfirmDialog: React.FC<ConfirmDialogProps> = ({
  isOpen,
  onClose,
  onConfirm,
  title,
  message,
  confirmLabel = 'Confirm',
  cancelLabel = 'Cancel',
  tone = 'danger',
  loading = false,
}) => {
  const icon =
    tone === 'primary' ? (
      <HelpCircle className="w-4 h-4" />
    ) : (
      <AlertTriangle className="w-4 h-4" />
    );

  const confirmVariant =
    tone === 'danger' ? 'danger' : tone === 'warning' ? 'accent' : 'primary';

  return (
    <Modal
      isOpen={isOpen}
      onClose={onClose}
      title={title}
      icon={icon}
      size="sm"
      closeOnBackdrop={!loading}
      footer={
        <>
          <ActionButton variant="outline" size="sm" onClick={onClose} disabled={loading}>
            {cancelLabel}
          </ActionButton>
          <ActionButton
            variant={confirmVariant}
            size="sm"
            loading={loading}
            onClick={onConfirm}
          >
            {confirmLabel}
          </ActionButton>
        </>
      }
    >
      <div className="text-xs sm:text-sm text-[#475569] dark:text-slate-300 leading-relaxed">
        {message}
      </div>
    </Modal>
  );
};
