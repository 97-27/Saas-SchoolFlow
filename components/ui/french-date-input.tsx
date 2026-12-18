'use client';

import React, { useState, useRef, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Calendar as CalendarIcon, ChevronLeft, ChevronRight, X } from 'lucide-react';

interface FrenchDateInputProps {
  value: string; // Format 'YYYY-MM-DD' or 'DD/MM/YYYY'
  onChange: (value: string) => void;
  className?: string;
  disabled?: boolean;
  placeholder?: string;
  align?: 'left' | 'right' | 'auto'; // conservé pour compatibilité : le calendrier s'ouvre toujours au centre
  showDirectInput?: boolean;
  /** Année affichée à l'ouverture quand aucune date n'est choisie (ex. 2014 pour une date de naissance d'élève). */
  startYear?: number;
}

const MONTHS_NAMES_FR = [
  'Janvier',
  'Février',
  'Mars',
  'Avril',
  'Mai',
  'Juin',
  'Juillet',
  'Août',
  'Septembre',
  'Octobre',
  'Novembre',
  'Décembre',
];

const WEEKDAYS_FR = ['Lu', 'Ma', 'Me', 'Je', 'Ve', 'Sa', 'Di'];
const MIN_YEAR = 1940;
const MAX_YEAR = 2100;
const YEARS = Array.from({ length: MAX_YEAR - MIN_YEAR + 1 }, (_, i) => MIN_YEAR + i);

const pad = (n: number) => String(n).padStart(2, '0');

/** Jour réellement existant ce mois-là (avril = 30 jours, février = 28/29 selon l'année bissextile). */
function validYMD(y: number, m: number, d: number): boolean {
  if (!(m >= 1 && m <= 12 && d >= 1)) return false;
  return d <= new Date(y, m, 0).getDate();
}

export function FrenchDateInput({
  startYear,
  value,
  onChange,
  className = '',
  disabled = false,
  placeholder = 'JJ/MM/AAAA',
}: FrenchDateInputProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [mounted, setMounted] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => setMounted(true), []);

  // Analyse robuste de la valeur (ISO, FR slash, FR tiret, horodatage)
  const parsed = useMemo(() => {
    const now = new Date();
    const fallback = { year: startYear || now.getFullYear(), month: now.getMonth() + 1, day: now.getDate(), valid: false };
    if (value && typeof value === 'string') {
      const clean = value.trim().split('T')[0];
      const iso = clean.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
      if (iso) {
        const y = parseInt(iso[1], 10);
        const m = parseInt(iso[2], 10);
        const d = parseInt(iso[3], 10);
        if (y >= MIN_YEAR && validYMD(y, m, d)) return { year: y, month: m, day: d, valid: true };
      }
      const fr = clean.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
      if (fr) {
        const d = parseInt(fr[1], 10);
        const m = parseInt(fr[2], 10);
        const y = parseInt(fr[3], 10);
        if (y >= MIN_YEAR && validYMD(y, m, d)) return { year: y, month: m, day: d, valid: true };
      }
    }
    return fallback;
  }, [value, startYear]);

  const displayDateStr = useMemo(() => {
    if (!value || !parsed.valid) return '';
    return `${pad(parsed.day)}/${pad(parsed.month)}/${parsed.year}`;
  }, [value, parsed]);

  const [inputText, setInputText] = useState(displayDateStr);
  useEffect(() => {
    setInputText(displayDateStr);
  }, [displayDateStr]);

  const [pick, setPick] = useState<null | 'month' | 'year'>(null);
  const yearListRef = useRef<HTMLDivElement>(null);
  const [viewYear, setViewYear] = useState<number>(parsed.year);
  const [viewMonth, setViewMonth] = useState<number>(parsed.month - 1);
  useEffect(() => {
    setViewYear(parsed.year);
    setViewMonth(parsed.month - 1);
  }, [parsed.year, parsed.month]);

  // La liste des années s'ouvre centrée sur l'année affichée ; le choix repart sur les jours à chaque ouverture.
  useEffect(() => {
    if (!isOpen) setPick(null);
  }, [isOpen]);
  useEffect(() => {
    if (pick !== 'year') return;
    const el = yearListRef.current?.querySelector<HTMLElement>(`[data-year="${viewYear}"]`);
    if (el && yearListRef.current) yearListRef.current.scrollTop = el.offsetTop - yearListRef.current.clientHeight / 2 + el.clientHeight / 2;
  }, [pick, viewYear]);

  // Fermeture avec Échap ; la page derrière ne défile pas pendant que le calendrier est ouvert.
  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setIsOpen(false);
    document.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = prev;
    };
  }, [isOpen]);

  const shiftMonth = (delta: number) => {
    const d = new Date(viewYear, viewMonth + delta, 1);
    if (d.getFullYear() < MIN_YEAR || d.getFullYear() > MAX_YEAR) return;
    setViewYear(d.getFullYear());
    setViewMonth(d.getMonth());
  };

  const commit = (y: number, m: number, d: number) => {
    onChange(`${y}-${pad(m)}-${pad(d)}`);
    setIsOpen(false);
  };

  const handleSetToday = () => {
    const t = new Date();
    commit(t.getFullYear(), t.getMonth() + 1, t.getDate());
  };

  const tryParseTyped = (raw: string) => {
    const fr = raw.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/);
    if (fr) return { d: +fr[1], m: +fr[2], y: +fr[3] };
    const iso = raw.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/);
    if (iso) return { y: +iso[1], m: +iso[2], d: +iso[3] };
    return null;
  };

  const handleInputChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const raw = e.target.value;
    setInputText(raw);
    const p = tryParseTyped(raw);
    if (p && validYMD(p.y, p.m, p.d) && p.y >= MIN_YEAR && p.y <= MAX_YEAR) {
      onChange(`${p.y}-${pad(p.m)}-${pad(p.d)}`);
      setViewYear(p.y);
      setViewMonth(p.m - 1);
    }
  };

  const handleInputBlur = () => {
    if (!inputText.trim()) {
      setInputText(displayDateStr);
      return;
    }
    const p = tryParseTyped(inputText);
    if (p && validYMD(p.y, p.m, p.d) && p.y >= MIN_YEAR && p.y <= MAX_YEAR) {
      onChange(`${p.y}-${pad(p.m)}-${pad(p.d)}`);
      return;
    }
    setInputText(displayDateStr);
  };

  const calendarGrid = useMemo(() => {
    let start = new Date(viewYear, viewMonth, 1).getDay() - 1;
    if (start === -1) start = 6;
    const daysIn = new Date(viewYear, viewMonth + 1, 0).getDate();
    const daysPrev = new Date(viewYear, viewMonth, 0).getDate();
    const now = new Date();
    const cells: Array<{ day: number; month: number; year: number; cur: boolean; sel: boolean; today: boolean }> = [];
    const mk = (day: number, offset: number, cur: boolean) => {
      const dt = new Date(viewYear, viewMonth + offset, 1);
      cells.push({
        day,
        month: dt.getMonth(),
        year: dt.getFullYear(),
        cur,
        sel: parsed.valid && parsed.year === dt.getFullYear() && parsed.month - 1 === dt.getMonth() && parsed.day === day,
        today: now.getFullYear() === dt.getFullYear() && now.getMonth() === dt.getMonth() && now.getDate() === day,
      });
    };
    for (let i = start - 1; i >= 0; i--) mk(daysPrev - i, -1, false);
    for (let d = 1; d <= daysIn; d++) mk(d, 0, true);
    // Toujours 6 lignes : la fenêtre garde la même hauteur d'un mois à l'autre.
    let n = 1;
    while (cells.length < 42) mk(n++, 1, false);
    return cells;
  }, [viewYear, viewMonth, parsed]);

  const popup = isOpen && mounted && (
    <div
      className="fixed inset-0 z-[300] flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-[2px] animate-in fade-in duration-150"
      onMouseDown={(e) => e.target === e.currentTarget && setIsOpen(false)}
      onTouchStart={(e) => e.target === e.currentTarget && setIsOpen(false)}
      role="dialog"
      aria-modal="true"
      aria-label="Choisir une date"
    >
      <div className="w-full max-w-[22rem] max-h-[calc(100dvh-2rem)] overflow-y-auto p-4 bg-white rounded-3xl shadow-2xl border border-slate-200 text-slate-800 animate-in zoom-in-95 duration-150">
        {/* Date choisie */}
        <div className="flex items-start justify-between mb-3">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-widest text-slate-400">Date</p>
            <p className="text-lg font-extrabold text-slate-900 font-heading leading-tight">
              {parsed.valid ? `${pad(parsed.day)} ${MONTHS_NAMES_FR[parsed.month - 1]} ${parsed.year}` : 'Aucune date choisie'}
            </p>
          </div>
          <button
            type="button"
            onClick={() => setIsOpen(false)}
            aria-label="Fermer"
            className="p-2 -mr-1 -mt-1 rounded-xl text-slate-400 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mois et année */}
        <div className="flex items-center gap-1.5 mb-3">
          <button
            type="button"
            onClick={() => shiftMonth(-1)}
            aria-label="Mois précédent"
            className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center text-slate-600 bg-slate-50 hover:bg-slate-100 active:scale-95 transition cursor-pointer"
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          {/* Mois et année : listes DANS le calendrier (jamais la fenêtre native du téléphone, qui faisait sauter l'écran) */}
          <button
            type="button"
            onClick={() => setPick(pick === 'month' ? null : 'month')}
            aria-label="Choisir le mois"
            className={`flex-1 min-w-0 h-10 px-2 rounded-xl border text-sm font-bold cursor-pointer ${pick === 'month' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-slate-50 border-slate-200 text-slate-900'}`}
          >
            {MONTHS_NAMES_FR[viewMonth]} ▾
          </button>
          <button
            type="button"
            onClick={() => setPick(pick === 'year' ? null : 'year')}
            aria-label="Choisir l'année"
            className={`w-[5.5rem] shrink-0 h-10 px-2 rounded-xl border text-sm font-bold cursor-pointer ${pick === 'year' ? 'bg-emerald-600 text-white border-emerald-600' : 'bg-slate-50 border-slate-200 text-slate-900'}`}
          >
            {viewYear} ▾
          </button>
          <button
            type="button"
            onClick={() => shiftMonth(1)}
            aria-label="Mois suivant"
            className="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center text-slate-600 bg-slate-50 hover:bg-slate-100 active:scale-95 transition cursor-pointer"
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </div>

        {pick === 'month' && (
          <div className="grid grid-cols-3 gap-1.5 mb-1">
            {MONTHS_NAMES_FR.map((m, i) => (
              <button
                key={m}
                type="button"
                onClick={() => {
                  setViewMonth(i);
                  setPick(null);
                }}
                className={`h-11 rounded-xl text-sm font-bold cursor-pointer ${i === viewMonth ? 'bg-emerald-600 text-white' : 'bg-slate-50 text-slate-800 hover:bg-emerald-50'}`}
              >
                {m.slice(0, 4)}{m.length > 4 ? '.' : ''}
              </button>
            ))}
          </div>
        )}
        {pick === 'year' && (
          <div ref={yearListRef} className="max-h-64 overflow-y-auto overscroll-contain grid grid-cols-4 gap-1.5 mb-1 pr-1">
            {YEARS.map((y) => (
              <button
                key={y}
                type="button"
                data-year={y}
                onClick={() => {
                  setViewYear(y);
                  setPick(null);
                }}
                className={`h-10 rounded-xl text-sm font-bold cursor-pointer ${y === viewYear ? 'bg-emerald-600 text-white' : 'bg-slate-50 text-slate-800 hover:bg-emerald-50'}`}
              >
                {y}
              </button>
            ))}
          </div>
        )}
        {/* Jours */}
        <div className={`grid grid-cols-7 gap-1 text-center mb-1 ${pick ? 'hidden' : ''}`}>
          {WEEKDAYS_FR.map((wd) => (
            <span key={wd} className="text-[11px] font-bold text-slate-400 py-1">
              {wd}
            </span>
          ))}
        </div>
        <div className={`grid grid-cols-7 gap-1 ${pick ? 'hidden' : ''}`}>
          {calendarGrid.map((c, idx) => (
            <button
              key={idx}
              type="button"
              onClick={() => commit(c.year, c.month + 1, c.day)}
              className={`relative aspect-square min-h-[2.5rem] rounded-xl flex items-center justify-center text-sm transition active:scale-90 cursor-pointer ${
                c.sel
                  ? 'bg-emerald-600 text-white font-extrabold shadow-md shadow-emerald-600/30'
                  : c.cur
                  ? 'text-slate-800 font-semibold hover:bg-emerald-50 hover:text-emerald-800'
                  : 'text-slate-300 hover:bg-slate-50'
              } ${c.today && !c.sel ? 'ring-2 ring-emerald-500/50' : ''}`}
            >
              {c.day}
            </button>
          ))}
        </div>

        {/* Raccourcis */}
        <div className="mt-4 pt-3 border-t border-slate-100 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={handleSetToday}
            className="h-10 rounded-xl text-xs font-bold text-emerald-700 bg-emerald-50 hover:bg-emerald-100 transition cursor-pointer"
          >
            Aujourd&apos;hui
          </button>
          <button
            type="button"
            onClick={() => commit(2026, 9, 7)}
            title="Rentrée scolaire officielle"
            className="h-10 rounded-xl text-xs font-bold text-blue-700 bg-blue-50 hover:bg-blue-100 transition cursor-pointer"
          >
            Rentrée 07/09/2026
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className={`relative inline-block w-full ${className}`}>
      <div
        className={`w-full flex items-center justify-between rounded-xl bg-white border border-slate-200 transition-all shadow-2xs ${
          disabled ? 'opacity-50 cursor-not-allowed bg-slate-100' : 'hover:border-emerald-500/70 focus-within:ring-2 focus-within:ring-emerald-500/20 focus-within:border-emerald-500'
        } ${isOpen ? 'ring-2 ring-emerald-500/20 border-emerald-500' : ''}`}
      >
        <input
          ref={inputRef}
          type="text"
          inputMode="numeric"
          disabled={disabled}
          value={inputText}
          onChange={handleInputChange}
          onBlur={handleInputBlur}
          placeholder={placeholder}
          className="w-full min-w-0 px-3 py-2 text-xs font-mono font-bold text-slate-900 bg-transparent focus:outline-none placeholder:text-slate-400 placeholder:font-normal"
        />
        <button
          type="button"
          disabled={disabled}
          onClick={() => setIsOpen(true)}
          title="Ouvrir le calendrier"
          aria-label="Ouvrir le calendrier"
          className="p-2 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 rounded-r-xl transition-colors cursor-pointer shrink-0"
        >
          <CalendarIcon className="w-4 h-4" />
        </button>
      </div>
      {popup ? createPortal(popup, document.body) : null}
    </div>
  );
}
