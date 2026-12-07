import React, { useEffect, useState } from 'react';

interface ConfirmActionButtonProps {
  label: React.ReactNode;
  confirmLabel?: React.ReactNode;
  onConfirm: () => Promise<unknown> | void;
  className?: string;
  confirmClassName?: string;
  disabled?: boolean;
  title?: string;
  ariaLabel?: string;
  confirmAriaLabel?: string;
  resetMs?: number;
}

export const ConfirmActionButton: React.FC<ConfirmActionButtonProps> = ({
  label,
  confirmLabel = 'Confirm?',
  onConfirm,
  className = 'btn btn-danger btn-sm',
  confirmClassName = 'btn btn-primary btn-sm',
  disabled = false,
  title,
  ariaLabel,
  confirmAriaLabel,
  resetMs = 4000
}) => {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    if (!armed) return undefined;
    const timer = window.setTimeout(() => setArmed(false), resetMs);
    return () => window.clearTimeout(timer);
  }, [armed, resetMs]);

  useEffect(() => {
    if (disabled && armed) {
      setArmed(false);
    }
  }, [disabled, armed]);

  const handleClick = () => {
    if (disabled) return;
    if (!armed) {
      setArmed(true);
      return;
    }
    setArmed(false);
    void onConfirm();
  };

  const computedAriaLabel = armed
    ? (confirmAriaLabel ?? (typeof confirmLabel === 'string' ? confirmLabel : undefined))
    : ariaLabel;

  return (
    <button
      type="button"
      className={armed ? confirmClassName : className}
      disabled={disabled}
      title={armed ? 'Click again to confirm (Esc to cancel)' : title}
      aria-label={computedAriaLabel}
      onClick={handleClick}
      onBlur={() => setArmed(false)}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && armed) {
          e.stopPropagation();
          setArmed(false);
        }
      }}
    >
      {armed ? confirmLabel : label}
    </button>
  );
};
