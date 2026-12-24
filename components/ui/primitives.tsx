'use client';

import React from 'react';
import { cn } from '@/lib/utils';

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'danger';
  size?: 'sm' | 'md' | 'lg';
}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant = 'secondary', size = 'md', type = 'button', ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(
          'inline-flex items-center justify-center gap-2 rounded-lg font-medium whitespace-nowrap shrink-0 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-[#090D12] disabled:opacity-45 disabled:pointer-events-none cursor-pointer',
          size === 'sm' && 'px-3 py-1.5 text-xs min-h-[34px]',
          size === 'md' && 'px-4 py-2 text-sm min-h-[40px]',
          size === 'lg' && 'px-5 py-2.5 text-sm min-h-[44px]',
          variant === 'primary' &&
            'bg-sky-600 text-white hover:bg-sky-500 dark:bg-sky-500 dark:text-slate-950 dark:hover:bg-sky-400',
          variant === 'secondary' &&
            'bg-slate-900 text-white hover:bg-slate-800 dark:bg-[#1B2430] dark:text-[#E6EDF3] dark:hover:bg-[#243040]',
          variant === 'outline' &&
            'border border-slate-300 text-slate-700 hover:bg-slate-100 dark:border-[#243040] dark:text-slate-200 dark:hover:bg-[#161E29]',
          variant === 'ghost' &&
            'text-slate-600 hover:text-slate-900 hover:bg-slate-100 dark:text-slate-400 dark:hover:text-slate-100 dark:hover:bg-[#161E29]',
          variant === 'danger' &&
            'bg-red-600 text-white hover:bg-red-500 dark:bg-red-500/90 dark:text-white dark:hover:bg-red-500',
          className
        )}
        {...props}
      />
    );
  }
);
Button.displayName = 'Button';

export function Panel({
  className,
  children,
}: {
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      className={cn(
        'rounded-xl border border-slate-200 bg-white dark:border-[#1C2532] dark:bg-[#10161F]',
        className
      )}
    >
      {children}
    </section>
  );
}

export function PanelHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-start justify-between gap-3 border-b border-slate-200 px-5 py-4 dark:border-[#1C2532]">
      <div className="min-w-0">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-[#E6EDF3]">{title}</h2>
        {description && (
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{description}</p>
        )}
      </div>
      {action && <div className="flex items-center gap-2 shrink-0">{action}</div>}
    </div>
  );
}

export function ToggleSwitch({
  checked,
  onChange,
  label,
  description,
  disabled,
  id,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  id?: string;
}) {
  const autoId = React.useId();
  const controlId = id ?? autoId;
  return (
    <div className="flex items-start justify-between gap-4 py-2">
      <label
        htmlFor={controlId}
        className={cn('min-w-0 cursor-pointer select-none', disabled && 'opacity-50 cursor-not-allowed')}
      >
        <div className="text-sm font-medium text-slate-900 dark:text-slate-100">{label}</div>
        {description && (
          <div className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{description}</div>
        )}
      </label>
      <button
        id={controlId}
        type="button"
        role="switch"
        aria-checked={checked}
        aria-label={label}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative inline-flex h-6 w-11 shrink-0 cursor-pointer rounded-full border-2 border-transparent transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/60 disabled:opacity-45 disabled:cursor-not-allowed',
          checked ? 'bg-sky-600 dark:bg-sky-500' : 'bg-slate-300 dark:bg-[#243040]'
        )}
      >
        <span
          className={cn(
            'pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow transition-transform',
            checked ? 'translate-x-5' : 'translate-x-0'
          )}
        />
      </button>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center px-6 py-12 text-center">
      <div className="mb-3 flex h-11 w-11 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-500 dark:border-[#1C2532] dark:bg-[#0D131B] dark:text-slate-400">
        {icon}
      </div>
      <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">{title}</h3>
      <p className="mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}
