'use client';

import React, { useEffect, useState } from 'react';
import { Check } from 'lucide-react';

type Opt = { value: string; label: string; disabled?: boolean };

/** Lit les <option> passés en enfants (tableaux compris) pour les réutiliser dans la liste mobile. */
function readOptions(children: React.ReactNode): Opt[] {
  const out: Opt[] = [];
  React.Children.toArray(children).forEach((child) => {
    if (!React.isValidElement(child)) return;
    const el = child as React.ReactElement<any>;
    if (el.type === 'option') {
      const label = React.Children.toArray(el.props.children).join('');
      out.push({ value: String(el.props.value ?? label), label, disabled: !!el.props.disabled });
    } else if (el.props?.children) {
      out.push(...readOptions(el.props.children));
    }
  });
  return out;
}

type Props = {
  value: string;
  onChange: (e: { target: { value: string } }) => void;
  className?: string;
  children: React.ReactNode;
  disabled?: boolean;
  id?: string;
  title?: string;
  /** Toujours déplier la liste dans la page, sous le champ (tous écrans, aucune fenêtre). */
  inline?: boolean;
};

/**
 * Menu déroulant « adaptatif » :
 *  - ordinateur / tablette large : le <select> natif habituel ;
 *  - téléphone : la liste se déplie SOUS le champ et défile sur place (pas de fenêtre native
 *    qui redimensionne l'écran : plus de saut ni de zoom à l'ouverture du choix).
 */
export function AdaptiveSelect({ value, onChange, className = '', children, disabled, id, title, inline = false }: Props) {
  const [mobile, setMobile] = useState(false);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767.98px)');
    const apply = () => setMobile(mq.matches);
    apply();
    mq.addEventListener('change', apply);
    return () => mq.removeEventListener('change', apply);
  }, []);

  if (!mobile && !inline) {
    return (
      <select id={id} title={title} disabled={disabled} value={value} onChange={onChange as any} className={className}>
        {children}
      </select>
    );
  }

  const options = readOptions(children);
  const current = options.find((o) => o.value === value);

  return (
    <div
      className="relative w-full"
      onBlur={(e) => !e.currentTarget.contains(e.relatedTarget as Node | null) && !inline && setOpen(false)}
    >
      <button
        type="button"
        id={id}
        title={title}
        disabled={disabled}
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className={`${className} text-left truncate`}
      >
        {current?.label || '—'}
      </button>
      {open && (
        <ul
          role="listbox"
          className={`${inline ? 'relative' : 'absolute left-0 right-0 top-full z-30'} mt-1 max-h-56 overflow-y-auto overscroll-contain rounded-2xl border border-emerald-200 bg-white shadow-lg divide-y divide-slate-100`}
        >
          {options.map((o) => {
            const active = o.value === value;
            return (
              <li key={o.value}>
                <button
                  type="button"
                  role="option"
                  aria-selected={active}
                  disabled={o.disabled}
                  onClick={() => {
                    onChange({ target: { value: o.value } });
                    setOpen(false);
                  }}
                  className={`w-full flex items-center justify-between gap-2 px-3.5 py-2.5 text-left text-xs font-bold ${
                    active ? 'bg-emerald-50 text-emerald-800' : 'text-slate-800 active:bg-slate-50'
                  } disabled:opacity-40`}
                >
                  <span className="truncate">{o.label}</span>
                  {active && <Check className="w-4 h-4 shrink-0 text-emerald-600" />}
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
