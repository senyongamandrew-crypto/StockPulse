import { CheckCircle2, AlertTriangle, Info, X } from 'lucide-react';

interface ToastProps {
  message: string;
  tone?: 'default' | 'ok' | 'warn';
  onDismiss: () => void;
}

export function Toast({ message, tone = 'default', onDismiss }: ToastProps) {
  const styles =
    tone === 'ok'
      ? 'border-accent bg-accent text-surface'
      : tone === 'warn'
        ? 'border-warn-border bg-warn-soft text-warn'
        : 'border-ink bg-ink text-surface';

  const Icon =
    tone === 'ok' ? CheckCircle2 : tone === 'warn' ? AlertTriangle : Info;

  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-[74px] z-50 flex justify-center px-4"
      role="status"
      aria-live="polite"
    >
      <div
        className={`pointer-events-auto flex max-w-md items-center gap-2.5 rounded-xl border px-3.5 py-2.5 text-[13px] font-semibold ${styles}`}
      >
        <Icon className="h-4 w-4 shrink-0" strokeWidth={2.3} />
        <span className="leading-snug">{message}</span>
        <button
          type="button"
          onClick={onDismiss}
          aria-label="Dismiss notification"
          className="ml-1 rounded p-0.5 opacity-80 hover:opacity-100"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}
