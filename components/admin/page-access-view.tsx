'use client';
import { askConfirm } from '@/components/ui/confirm-dialog';

import React, { useEffect, useState } from 'react';
import { KeyRound, Lock, RotateCcw } from 'lucide-react';
import { ALL_PAGES, ASSIGNABLE_ROLES, CUSTOM_ROLE_PAGES, CUSTOM_ROLE_PREFIX, FOUNDER_ONLY_PAGES, ROLE_LABELS, allowedPages, customRoles, effectivePages, isCustomRole, isFounderRole, roleCanWrite, type PageOverrides } from '@/lib/auth/roles';
import { readPageOverrides, savePageOverrides } from '@/lib/data/page-access';
import { DATA_UPDATED_EVENT, getLiveStaffUsers, updateFullStaffUser } from '@/lib/data/live-store';

const PAGE_LABELS: Record<string, string> = {
  dashboard: 'Tableau de bord',
  administration: 'Administration & Codes',
  inscriptions: 'Inscriptions',
  eleves: 'Élèves (vue d’ensemble)',
  documents: 'Documents scolaires',
  cantine: 'Cantine',
  transport: 'Transport',
  internat: 'Internat',
  versements: 'Suivi des versements',
  depenses: 'Dépenses',
  rapports: 'Rapports & Statistiques',
  reductions: 'Réductions spéciales',
  salaires: 'Salaires du personnel',
  classes: 'Classes & Niveaux',
  presences: 'Présences & Absences',
  notes: 'Pédagogie & Notes',
  bulletins: 'Bulletins scolaires',
  distinctions: 'Tableaux d’honneur',
  primaire: 'Notes & bulletins du primaire',
  coffre: 'Coffre-fort (documents de l’établissement)',
  communication: 'Messagerie & Diffusions',
  'bulletins-parents': 'Notes & Bulletins Parents',
  personnel: 'Enseignants & Personnel',
  pointage: 'Pointage du personnel',
  cartes: 'Cartes scolaires & Scan',
  sante: 'Santé & Suivi médical',
  'notes-diverses': 'Notes diverses',
  corbeille: 'Corbeille & Journal',
  'eleves-supprimes': 'Élèves supprimés',
  archives: 'Archives des années',
  parametres: 'Paramètres',
  acces: 'Accès par poste (cette page)',
};

export function PageAccessView({ schoolSlug }: { schoolSlug: string }) {
  const slug = schoolSlug === 'college-excellence' ? 'epc-manoi' : schoolSlug;
  const [overrides, setOverrides] = useState<PageOverrides>({});
  const [roleId, setRoleId] = useState('');
  const [ready, setReady] = useState(false);
  const [saved, setSaved] = useState('');

  useEffect(() => {
    const load = () => {
      setOverrides(readPageOverrides(slug));
      try {
        setRoleId(JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || '{}').roleId || '');
      } catch {}
      setReady(true);
    };
    load();
    window.addEventListener(DATA_UPDATED_EVENT, load);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, load);
  }, [slug]);

  const canEdit = isFounderRole(roleId);
  const pages = ALL_PAGES;
  const customs = customRoles(overrides);
  const columns = [...ASSIGNABLE_ROLES, ...customs.map((c) => c.id)];
  const labelOf = (r: string) => customs.find((c) => c.id === r)?.label || ROLE_LABELS[r] || r;
  const [newPosteName, setNewPosteName] = useState('');

  // Création d'un poste par la Direction : consultation seule, pages cochées ensuite.
  const createPoste = () => {
    const name = newPosteName.trim().replace(/\s+/g, ' ');
    if (!canEdit || name.length < 3) {
      setSaved('Saisissez le nom du poste (3 lettres au moins).');
      window.setTimeout(() => setSaved(''), 3500);
      return;
    }
    const slugPart = name.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 30);
    const id = `${CUSTOM_ROLE_PREFIX}${slugPart || Date.now()}`;
    if (overrides[id]) {
      setSaved('Un poste porte déjà ce nom.');
      window.setTimeout(() => setSaved(''), 3500);
      return;
    }
    const next: PageOverrides = { ...overrides, [id]: { custom: true, label: name, add: [] } };
    setOverrides(next);
    savePageOverrides(slug, next);
    setNewPosteName('');
    setSaved(`Poste « ${name} » créé. Cochez ses pages, puis créez ses membres dans Administration & Codes.`);
    window.setTimeout(() => setSaved(''), 5000);
  };
  // Renommer un poste créé : l'identifiant (donc les pages cochées et les membres) ne change pas,
  // seul le nom affiché change — y compris sur la fiche de chaque membre de ce poste.
  const [renamingId, setRenamingId] = useState('');
  const [renameValue, setRenameValue] = useState('');
  const renamePoste = () => {
    const id = renamingId;
    const name = renameValue.trim().replace(/\s+/g, ' ');
    const cur = overrides[id];
    if (!canEdit || !id || !cur?.custom) return;
    if (name.length < 3) {
      setSaved('Le nom du poste doit avoir 3 lettres au moins.');
      window.setTimeout(() => setSaved(''), 3500);
      return;
    }
    if (customs.some((c) => c.id !== id && c.label.toLowerCase() === name.toLowerCase())) {
      setSaved('Un autre poste porte déjà ce nom.');
      window.setTimeout(() => setSaved(''), 3500);
      return;
    }
    const next: PageOverrides = { ...overrides, [id]: { ...cur, label: name } };
    setOverrides(next);
    savePageOverrides(slug, next);
    try {
      getLiveStaffUsers(slug)
        .filter((u) => u.roleId === id)
        .forEach((u) => updateFullStaffUser({ ...u, role: name }, slug, false));
    } catch {}
    setRenamingId('');
    setSaved(`Poste renommé « ${name} ».`);
    window.setTimeout(() => setSaved(''), 3500);
  };
  const deletePoste = async (id: string) => {
    if (!canEdit) return;
    if (!(await askConfirm(`Supprimer le poste « ${labelOf(id)} » ? Ses membres ne pourront plus se connecter.`))) return;
    const next = { ...overrides };
    delete next[id];
    setOverrides(next);
    savePageOverrides(slug, next);
  };

  const toggle = (role: string, page: string, checked: boolean) => {
    if (!canEdit || FOUNDER_ONLY_PAGES.includes(page)) return;
    if (isCustomRole(role)) {
      const cur = overrides[role];
      if (!cur?.custom || !CUSTOM_ROLE_PAGES.includes(page)) return;
      const add = new Set(cur.add || []);
      if (checked) add.add(page);
      else add.delete(page);
      const next: PageOverrides = { ...overrides, [role]: { ...cur, add: Array.from(add) } };
      setOverrides(next);
      savePageOverrides(slug, next);
      setSaved('Enregistré — le poste voit le changement dans la minute.');
      window.setTimeout(() => setSaved(''), 3500);
      return;
    }
    const base = allowedPages(role);
    const cur = overrides[role] || {};
    const add = new Set(cur.add || []);
    const remove = new Set(cur.remove || []);
    if (checked) {
      remove.delete(page);
      if (!base.includes(page)) add.add(page);
    } else {
      add.delete(page);
      if (base.includes(page)) remove.add(page);
    }
    const next: PageOverrides = { ...overrides };
    if (add.size === 0 && remove.size === 0 && typeof cur.write !== 'boolean') delete next[role];
    else next[role] = { ...cur, add: Array.from(add), remove: Array.from(remove) };
    setOverrides(next);
    savePageOverrides(slug, next);
    setSaved('Enregistré — le poste voit le changement dans la minute.');
    window.setTimeout(() => setSaved(''), 3500);
  };

  // « Peut modifier » : élèves, photos et fiches (jamais les encaissements, réservés à la Direction et au Comptable).
  const toggleWrite = (role: string, checked: boolean) => {
    if (!canEdit || isCustomRole(role) || !ASSIGNABLE_ROLES.includes(role)) return;
    const cur = overrides[role] || {};
    const next: PageOverrides = { ...overrides, [role]: { ...cur, write: checked } };
    setOverrides(next);
    savePageOverrides(slug, next);
    setSaved(checked ? 'Enregistré — ce poste peut désormais modifier.' : 'Enregistré — ce poste est en consultation seule.');
    window.setTimeout(() => setSaved(''), 3500);
  };

  const reset = (role: string) => {
    if (!canEdit) return;
    const next = { ...overrides };
    delete next[role];
    setOverrides(next);
    savePageOverrides(slug, next);
    setSaved(`Droits par défaut rétablis pour « ${ROLE_LABELS[role]} ».`);
    window.setTimeout(() => setSaved(''), 3500);
  };

  if (!ready) return null;

  return (
    <div className="space-y-5 pb-12">
      <div className="flex items-center gap-2.5">
        <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center shrink-0">
          <KeyRound className="w-5 h-5" />
        </div>
        <div>
          <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 font-heading">Accès par poste</h1>
          <p className="text-xs text-slate-500">
            Cochez les pages que chaque poste peut ouvrir. Un clic suffit : la page apparaît (ou disparaît) du menu du poste concerné.
          </p>
        </div>
      </div>

      {!canEdit && <p className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-semibold">Seuls le Fondateur et le DGA peuvent modifier ces accès.</p>}
      {saved && <p className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-800 font-bold">{saved}</p>}

      {canEdit && (
        <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs p-4 sm:p-5 space-y-3">
          <div>
            <p className="text-sm font-extrabold text-slate-900 font-heading">Créer un poste</p>
            <p className="text-xs text-slate-500">
              Ex. « Assistante de classe », « Surveillant ». Le poste est en consultation seule : il voit les pages que vous cochez, sans rien modifier. Créez ensuite ses membres dans Administration & Codes.
            </p>
          </div>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={newPosteName}
              onChange={(e) => setNewPosteName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && createPoste()}
              placeholder="Nom du poste"
              maxLength={40}
              className="flex-1 px-3.5 py-2.5 rounded-xl border border-slate-300 text-sm font-semibold text-slate-900 focus:border-emerald-600"
            />
            <button type="button" onClick={createPoste} className="px-4 py-2.5 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer">
              Créer le poste
            </button>
          </div>
        </div>
      )}

      <div className="bg-white rounded-3xl border border-slate-200/80 shadow-xs overflow-x-auto">
        <table className="w-full text-xs min-w-[760px]">
          <thead className="bg-slate-50">
            <tr>
              <th className="text-left py-3 px-4 font-extrabold text-slate-700 sticky left-0 bg-slate-50 z-10">Page</th>
              {columns.map((r) => (
                <th key={r} className="py-3 px-2 text-center font-bold text-slate-700 align-bottom">
                  {renamingId === r ? (
                    <span className="block space-y-1">
                      <input
                        autoFocus
                        value={renameValue}
                        maxLength={40}
                        onChange={(e) => setRenameValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') renamePoste();
                          if (e.key === 'Escape') setRenamingId('');
                        }}
                        className="w-28 px-2 py-1 rounded-lg border border-slate-300 text-[11px] font-semibold text-slate-900 focus:border-emerald-600"
                      />
                      <span className="flex justify-center gap-2">
                        <button type="button" onClick={renamePoste} className="text-[10px] font-bold text-emerald-700 hover:text-emerald-900 cursor-pointer">OK</button>
                        <button type="button" onClick={() => setRenamingId('')} className="text-[10px] font-bold text-slate-500 hover:text-slate-800 cursor-pointer">Annuler</button>
                      </span>
                    </span>
                  ) : (
                    <span className="block leading-tight">{labelOf(r).replace(/ \(.*\)/, '')}</span>
                  )}
                  {isCustomRole(r) ? (
                    <span className="mt-1 flex items-center justify-center gap-2">
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => {
                          setRenamingId(r);
                          setRenameValue(labelOf(r));
                        }}
                        className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-700 hover:text-emerald-900 cursor-pointer"
                      >
                        Renommer
                      </button>
                      <button type="button" disabled={!canEdit} onClick={() => deletePoste(r)} className="inline-flex items-center gap-1 text-[10px] font-bold text-rose-600 hover:text-rose-800 cursor-pointer">
                        Supprimer
                      </button>
                    </span>
                  ) : overrides[r] && (
                    <button type="button" disabled={!canEdit} onClick={() => reset(r)} className="mt-1 inline-flex items-center gap-1 text-[10px] font-bold text-slate-500 hover:text-slate-800 cursor-pointer">
                      <RotateCcw className="w-3 h-3" /> par défaut
                    </button>
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            <tr className="bg-emerald-50/50">
              <td className="py-2 px-4 font-extrabold text-emerald-900 sticky left-0 bg-emerald-50 z-10 whitespace-nowrap">
                ✏️ Peut modifier
                <span className="block text-[10px] font-semibold text-emerald-700">élèves, photos, fiches (pas les encaissements)</span>
              </td>
              {columns.map((r) => (
                <td key={r} className="py-2 px-2 text-center">
                  {isCustomRole(r) ? (
                    <span className="text-slate-300" title="Un poste créé reste en consultation seule">—</span>
                  ) : (
                    <input
                      type="checkbox"
                      checked={roleCanWrite(r, overrides)}
                      disabled={!canEdit || ['directeur', 'comptable'].includes(r)}
                      onChange={(e) => toggleWrite(r, e.target.checked)}
                      className="w-4 h-4 accent-emerald-600 cursor-pointer disabled:cursor-not-allowed"
                      aria-label={`Peut modifier — ${labelOf(r)}`}
                    />
                  )}
                </td>
              ))}
            </tr>
            {pages.map((p) => {
              const locked = FOUNDER_ONLY_PAGES.includes(p);
              return (
                <tr key={p} className="hover:bg-slate-50/60">
                  <td className="py-2 px-4 font-semibold text-slate-800 sticky left-0 bg-white z-10 whitespace-nowrap">
                    {PAGE_LABELS[p] || p}
                    {locked && (
                      <span className="ml-2 inline-flex items-center gap-1 text-[10px] font-bold text-slate-400">
                        <Lock className="w-3 h-3" /> Fondateur / DGA
                      </span>
                    )}
                  </td>
                  {columns.map((r) => {
                    const on = effectivePages(r, overrides).includes(p);
                    const custom = isCustomRole(r);
                    const changed = !custom && on !== allowedPages(r).includes(p);
                    const notForCustom = custom && !CUSTOM_ROLE_PAGES.includes(p);
                    return (
                      <td key={r} className={`py-2 px-2 text-center ${changed ? 'bg-amber-50' : ''}`}>
                        {locked || notForCustom ? (
                          <span className="text-slate-300">—</span>
                        ) : (
                          <input
                            type="checkbox"
                            checked={on}
                            disabled={!canEdit}
                            onChange={(e) => toggle(r, p, e.target.checked)}
                            className="w-4 h-4 accent-emerald-600 cursor-pointer disabled:cursor-not-allowed"
                            aria-label={`${PAGE_LABELS[p] || p} — ${labelOf(r)}`}
                          />
                        )}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="text-[11px] text-slate-500 space-y-1">
        <p>Les cases sur fond jaune sont celles que vous avez modifiées par rapport aux droits par défaut. « Par défaut » rétablit les droits d’origine du poste.</p>
        <p>Ouvrir une page donne accès à l’écran. Les données financières restent protégées : un poste sans droit sur les finances voit la page mais pas les chiffres.</p>
      </div>
    </div>
  );
}
