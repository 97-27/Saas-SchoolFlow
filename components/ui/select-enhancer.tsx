'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Search, X } from 'lucide-react';

/**
 * LISTES DÉROULANTES MODERNES (toute l'application).
 *
 * Les listes natives (<select>) s'ouvraient tantôt au-dessus, tantôt en dessous du champ, avec le
 * style du navigateur. Ce composant, monté une seule fois dans le layout, remplace leur fenêtre :
 *  - ordinateur : panneau stylé placé TOUJOURS sous le champ (recherche si la liste est longue) ;
 *  - téléphone  : fenêtre du bas (« bottom sheet ») avec titre, recherche et grandes lignes.
 * Le <select> d'origine reste la source de vérité : on y écrit la valeur et on déclenche « change »,
 * donc aucun écran n'a besoin d'être modifié. Pour garder la liste native sur un champ précis :
 * data-native="true".
 */

type Opt = { value: string; label: string; disabled: boolean; group?: string; index: number };

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

function readOptions(sel: HTMLSelectElement): Opt[] {
  const out: Opt[] = [];
  let i = 0;
  Array.from(sel.children).forEach((child) => {
    if (child instanceof HTMLOptGroupElement) {
      Array.from(child.children).forEach((o) => {
        const op = o as HTMLOptionElement;
        if (!op.hidden) out.push({ value: op.value, label: op.textContent?.trim() || op.value, disabled: op.disabled || child.disabled, group: child.label, index: i });
        i += 1;
      });
    } else if (child instanceof HTMLOptionElement) {
      if (!child.hidden) out.push({ value: child.value, label: child.textContent?.trim() || child.value, disabled: child.disabled, index: i });
      i += 1;
    }
  });
  return out;
}

function labelFor(sel: HTMLSelectElement): string {
  const aria = sel.getAttribute('aria-label');
  if (aria) return aria;
  if (sel.id) {
    const l = document.querySelector(`label[for="${CSS.escape(sel.id)}"]`);
    if (l?.textContent) return l.textContent.replace(/\*/g, '').trim();
  }
  const wrap = sel.closest('label');
  if (wrap?.textContent) {
    const t = Array.from(wrap.childNodes).filter((n) => n.nodeType === 3).map((n) => n.textContent).join(' ').trim();
    if (t) return t.replace(/\*/g, '').trim();
  }
  // Petit titre placé juste avant le champ (cas courant dans l'application).
  let prev: Element | null = sel.parentElement;
  for (let k = 0; k < 2 && prev; k += 1) {
    const sib = prev.previousElementSibling as HTMLElement | null;
    if (sib && /^(LABEL|SPAN|P|H\d|DIV)$/.test(sib.tagName) && sib.children.length <= 2) {
      const t = (sib.textContent || '').replace(/\*/g, '').trim();
      if (t && t.length <= 60) return t;
    }
    prev = prev.parentElement;
  }
  return 'Choisir une valeur';
}

function applyValue(sel: HTMLSelectElement, value: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')?.set;
  if (setter) setter.call(sel, value);
  else sel.value = value;
  sel.dispatchEvent(new Event('input', { bubbles: true }));
  sel.dispatchEvent(new Event('change', { bubbles: true }));
}

type Placement = { mode: 'drop'; top: number; left: number; width: number; maxH: number } | { mode: 'sheet' };

function computePlacement(sel: HTMLSelectElement): Placement {
  const vw = window.innerWidth;
  const vh = window.visualViewport?.height ?? window.innerHeight;
  if (vw < 640) return { mode: 'sheet' };
  const r = sel.getBoundingClientRect();
  const width = Math.min(Math.max(r.width, 240), vw - 24);
  const left = Math.min(Math.max(12, r.left), vw - width - 12);
  const top = r.bottom + 6;
  const maxH = Math.min(360, vh - top - 12);
  if (maxH < 170) return { mode: 'sheet' };
  return { mode: 'drop', top, left, width, maxH };
}

export function SelectEnhancer() {
  const [target, setTarget] = useState<HTMLSelectElement | null>(null);
  const [options, setOptions] = useState<Opt[]>([]);
  const [placement, setPlacement] = useState<Placement>({ mode: 'sheet' });
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);

  const close = useCallback(() => {
    setTarget((t) => {
      if (t) window.setTimeout(() => t.focus({ preventScroll: true }), 0);
      return null;
    });
    setQuery('');
  }, []);

  const openFor = useCallback((sel: HTMLSelectElement) => {
    const opts = readOptions(sel);
    if (opts.length === 0) return;
    // Place suffisante sous le champ : sinon on fait défiler pour que la liste s'ouvre vers le bas.
    const vh = window.visualViewport?.height ?? window.innerHeight;
    if (window.innerWidth >= 640 && sel.getBoundingClientRect().bottom > vh - 240) {
      sel.scrollIntoView({ block: 'start', behavior: 'auto' });
      window.scrollBy(0, -90);
    }
    setOptions(opts);
    setQuery('');
    const cur = opts.findIndex((o) => o.value === sel.value && !o.disabled);
    setActive(cur >= 0 ? cur : Math.max(0, opts.findIndex((o) => !o.disabled)));
    setPlacement(computePlacement(sel));
    setTarget(sel);
  }, []);

  // Interception des ouvertures natives.
  useEffect(() => {
    const eligible = (el: EventTarget | null): HTMLSelectElement | null => {
      if (!(el instanceof HTMLSelectElement)) return null;
      if (el.multiple || el.size > 1 || el.disabled || el.dataset.native === 'true') return null;
      return el;
    };
    const onDown = (e: MouseEvent) => {
      if (e.button !== 0 || !eligible(e.target)) return;
      e.preventDefault(); // empêche la fenêtre native
    };
    const onClick = (e: MouseEvent) => {
      const sel = eligible(e.target);
      if (!sel) return;
      e.preventDefault();
      openFor(sel);
    };
    const onKey = (e: KeyboardEvent) => {
      const sel = eligible(e.target);
      if (!sel) return;
      if (e.key === 'Enter' || e.key === ' ' || (e.altKey && e.key === 'ArrowDown')) {
        e.preventDefault();
        openFor(sel);
      }
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('mousedown', onDown, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [openFor]);

  // Repositionnement / fermeture.
  useEffect(() => {
    if (!target) return;
    const onMove = (e: Event) => {
      if (listRef.current && e.target instanceof Node && listRef.current.contains(e.target)) return;
      if (!document.body.contains(target)) return close();
      setPlacement(computePlacement(target));
    };
    window.addEventListener('resize', onMove);
    window.addEventListener('scroll', onMove, true);
    return () => {
      window.removeEventListener('resize', onMove);
      window.removeEventListener('scroll', onMove, true);
    };
  }, [target, close]);

  const searchable = options.length > 10;
  const visible = useMemo(() => {
    const q = norm(query.trim());
    return q ? options.filter((o) => norm(o.label).includes(q)) : options;
  }, [options, query]);

  useEffect(() => {
    if (!target) return;
    const root = document.documentElement;
    root.classList.add('sf-select-open');
    return () => root.classList.remove('sf-select-open');
  }, [target]);

  useEffect(() => {
    if (!target) return;
    const t = window.setTimeout(() => {
      if (searchable && placement.mode === 'drop') searchRef.current?.focus();
      else listRef.current?.focus();
      listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
    }, 30);
    if (placement.mode === 'sheet') {
      const prev = document.body.style.overflow;
      document.body.style.overflow = 'hidden';
      return () => {
        window.clearTimeout(t);
        document.body.style.overflow = prev;
      };
    }
    return () => window.clearTimeout(t);
  }, [target, searchable, placement.mode]);

  useEffect(() => {
    listRef.current?.querySelector('[data-active="true"]')?.scrollIntoView({ block: 'nearest' });
  }, [active, visible]);

  if (!target || typeof document === 'undefined') return null;

  const pick = (o: Opt) => {
    if (o.disabled) return;
    applyValue(target, o.value);
    close();
  };

  const onListKey = (e: React.KeyboardEvent) => {
    const ok = visible.map((o, i) => (o.disabled ? -1 : i)).filter((i) => i >= 0);
    if (e.key === 'Escape') {
      e.preventDefault();
      close();
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!ok.length) return;
      const pos = ok.indexOf(active);
      const next = e.key === 'ArrowDown' ? ok[Math.min(ok.length - 1, pos + 1)] : ok[Math.max(0, pos - 1)];
      setActive(next ?? ok[0]);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const o = visible[active];
      if (o) pick(o);
    } else if (e.key === 'Tab') {
      close();
    }
  };

  const title = labelFor(target);
  const currentValue = target.value;
  const isPlaceholder = (o: Opt) => o.value === '';

  const rows = visible.map((o, i) => {
    const selected = o.value === currentValue;
    const showGroup = o.group && (i === 0 || visible[i - 1].group !== o.group);
    return (
      <div key={`${o.index}-${o.value}`}>
        {showGroup && (
          <div className="px-3 pt-2.5 pb-1 text-[10px] font-extrabold uppercase tracking-wider text-slate-400">{o.group}</div>
        )}
        <button
          type="button"
          data-active={i === active ? 'true' : 'false'}
          disabled={o.disabled}
          onMouseEnter={() => setActive(i)}
          onClick={() => pick(o)}
          className={`w-full flex items-center gap-2 text-left px-3 py-2.5 sm:py-2 rounded-xl text-[13px] transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
            selected
              ? 'bg-emerald-600 text-white font-bold'
              : i === active
                ? 'bg-emerald-50 text-emerald-900 font-semibold'
                : isPlaceholder(o)
                  ? 'text-slate-400 font-medium'
                  : 'text-slate-700 font-medium hover:bg-slate-50'
          }`}
        >
          <span className="flex-1 min-w-0 break-words">{o.label}</span>
          {selected && <Check className="w-4 h-4 shrink-0" />}
        </button>
      </div>
    );
  });

  const search = searchable && (
    <div className="relative p-2 border-b border-slate-100 bg-white">
      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-4 top-1/2 -translate-y-1/2 pointer-events-none" />
      <input
        ref={searchRef}
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={onListKey}
        placeholder="Rechercher…"
        className="sf-compact-input w-full pl-8 pr-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-semibold text-slate-800 outline-none focus:border-emerald-500 focus:bg-white"
      />
    </div>
  );

  const list = (
    <div ref={listRef} tabIndex={-1} onKeyDown={onListKey} className="overflow-y-auto overscroll-contain p-1.5 outline-none flex-1 min-h-0">
      {rows.length ? rows : <div className="px-3 py-6 text-center text-xs font-semibold text-slate-400">Aucun résultat</div>}
    </div>
  );

  if (placement.mode === 'drop') {
    return createPortal(
      <>
        <div className="fixed inset-0 z-[2147483000]" onMouseDown={close} onTouchStart={close} />
        <div
          role="listbox"
          style={{ position: 'fixed', top: placement.top, left: placement.left, width: placement.width, maxHeight: placement.maxH, zIndex: 2147483001 }}
          className="flex flex-col bg-white rounded-2xl border border-slate-200 shadow-2xl shadow-slate-900/20 ring-1 ring-emerald-500/10 overflow-hidden"
        >
          {search}
          {list}
        </div>
      </>,
      document.body,
    );
  }

  return createPortal(
    <div className="fixed inset-0 z-[2147483000] flex items-center justify-center p-4" role="dialog" aria-modal="true" aria-label={title}>
      <div className="absolute inset-0 bg-slate-900/60" onClick={close} />
      <div
        className="relative flex flex-col w-full max-w-md bg-white rounded-3xl shadow-2xl border-t-4 border-emerald-600 overflow-hidden max-h-[80vh]"
      >
        <div className="flex items-center gap-3 px-4 pt-3.5 pb-2.5">
          <div className="flex-1 min-w-0">
            <div className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700">Sélection</div>
            <div className="text-sm font-extrabold text-slate-900 truncate">{title}</div>
          </div>
          <button type="button" onClick={close} aria-label="Fermer" className="w-9 h-9 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>
        {search}
        {list}
      </div>
    </div>,
    document.body,
  );
}
