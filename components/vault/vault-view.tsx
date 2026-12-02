'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Download, ExternalLink, File as FileIcon, FileImage, FileText, Loader2, Lock, Search, ShieldCheck, Trash2, Upload, X } from 'lucide-react';
import { askConfirm } from '@/components/ui/confirm-dialog';

type Item = { id: string; path: string; name: string; size: number; type: string; category: string; note: string; by: string; at: string };
type Info = {
  items: Item[];
  total: number;
  limits: { maxBytes: number; maxFiles: number; maxTotal: number };
  categories: string[];
  types: string[];
  canDelete: boolean;
};
type Job = { key: string; name: string; state: 'wait' | 'send' | 'ok' | 'err'; text?: string };

const mb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1).replace('.', ',')} Mo` : `${Math.max(1, Math.round(n / 1024))} Ko`);
const day = (iso: string) => new Date(iso).toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit', year: 'numeric' }) + ' ' + new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });

async function api(body: any): Promise<any> {
  const res = await fetch('/api/vault', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const json = await res.json().catch(() => null);
  if (!res.ok || !json?.success) throw new Error(json?.error || 'Opération impossible pour le moment.');
  return json;
}

/**
 * COFFRE-FORT : documents importants de l'établissement. Aucun lien public : chaque ouverture passe par un
 * lien signé de 60 secondes. Réservé au Fondateur, au DGA et au Directeur.
 */
export function VaultView({ schoolSlug }: { schoolSlug: string }) {
  void schoolSlug;
  const [info, setInfo] = useState<Info | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [jobs, setJobs] = useState<Job[]>([]);
  const [category, setCategory] = useState('Administratif & agréments');
  const [note, setNote] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [busyId, setBusyId] = useState('');
  const [drag, setDrag] = useState(false);
  const fileRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/vault', { cache: 'no-store' });
      const json = await res.json().catch(() => null);
      if (!res.ok || !json?.success) {
        setError(json?.error || 'Chargement impossible pour le moment.');
        return;
      }
      setInfo(json);
      setError('');
    } catch {
      setError('Connexion impossible. Vérifiez votre réseau puis actualisez.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const upload = async (files: File[]) => {
    if (!info || files.length === 0) return;
    const list: Job[] = files.map((f, i) => ({ key: `${Date.now()}-${i}`, name: f.name, state: 'wait' }));
    setJobs((j) => [...list, ...j].slice(0, 12));
    const setJob = (key: string, patch: Partial<Job>) => setJobs((j) => j.map((x) => (x.key === key ? { ...x, ...patch } : x)));
    // Un fichier après l'autre : plus fiable sur téléphone et sur réseau lent.
    for (let i = 0; i < files.length; i++) {
      const f = files[i];
      const key = list[i].key;
      try {
        if (f.size > info.limits.maxBytes) throw new Error(`Trop lourd (${mb(info.limits.maxBytes)} maximum).`);
        setJob(key, { state: 'send' });
        const init = await api({ action: 'init', name: f.name, size: f.size, type: f.type });
        const mod = await import('@supabase/supabase-js');
        const url = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://ztraizfnpmxibsxlnlpz.supabase.co';
        const anon = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY || 'sb_publishable_wasAtS8ITrbdcLvY2L3D7g_mF6XAuRu';
        const client = mod.createClient(url, anon, { auth: { persistSession: false, autoRefreshToken: false } });
        const { error: upErr } = await client.storage.from('sf-vault').uploadToSignedUrl(init.path, init.token, f, { contentType: f.type || undefined });
        if (upErr) throw new Error('Envoi interrompu. Réessayez.');
        await api({ action: 'commit', id: init.id, path: init.path, name: f.name, size: f.size, category, note });
        setJob(key, { state: 'ok' });
      } catch (e: any) {
        setJob(key, { state: 'err', text: e?.message || 'Échec de l’envoi.' });
      }
    }
    setNote('');
    await load();
  };

  const open = async (it: Item, download: boolean) => {
    setBusyId(it.id);
    try {
      const r = await api({ action: 'open', id: it.id, download });
      window.open(r.url, '_blank', 'noopener');
    } catch (e: any) {
      setError(e?.message || 'Ouverture impossible.');
    }
    setBusyId('');
  };

  const remove = async (it: Item) => {
    if (!(await askConfirm(`Supprimer définitivement « ${it.name} » du coffre-fort ?`, { confirmLabel: 'Supprimer' }))) return;
    setBusyId(it.id);
    try {
      await api({ action: 'delete', id: it.id });
      await load();
    } catch (e: any) {
      setError(e?.message || 'Suppression impossible.');
    }
    setBusyId('');
  };

  const shown = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (info?.items || []).filter((i) => (filter === 'all' || i.category === filter) && (!q || `${i.name} ${i.note} ${i.by}`.toLowerCase().includes(q)));
  }, [info, query, filter]);

  const pct = info ? Math.min(100, Math.round((info.total / info.limits.maxTotal) * 100)) : 0;
  const iconFor = (t: string) => (t.startsWith('image/') ? FileImage : t === 'application/pdf' ? FileText : FileIcon);

  return (
    <div className="space-y-5 pb-12">
      <div className="flex items-start gap-3">
        <div className="w-11 h-11 rounded-2xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
          <Lock className="w-5 h-5" />
        </div>
        <div>
          <h1 className="text-xl sm:text-2xl font-extrabold text-slate-900 tracking-tight font-heading">Coffre-fort de l’établissement</h1>
          <p className="text-xs text-slate-500 leading-relaxed">Agréments, titres, contrats, procès-verbaux, pièces du personnel… Stockés de façon privée et chiffrée, visibles seulement par la Direction.</p>
        </div>
      </div>

      <div className="flex items-start gap-2.5 p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900">
        <ShieldCheck className="w-4 h-4 mt-0.5 shrink-0 text-emerald-700" />
        <p className="leading-relaxed">
          Aucun lien public n’existe : chaque ouverture crée un lien qui ne vit que <b>60 secondes</b>. Accès : Fondateur, DGA et Directeur. Suppression : Fondateur et DGA. Chaque document porte le nom de la personne qui l’a ajouté.
        </p>
      </div>

      {error && (
        <div className="flex items-start gap-2 p-3 rounded-2xl bg-rose-50 border border-rose-200 text-xs font-semibold text-rose-800">
          <span className="flex-1">{error}</span>
          <button type="button" onClick={() => setError('')} aria-label="Fermer" className="cursor-pointer"><X className="w-4 h-4" /></button>
        </div>
      )}

      {loading ? (
        <p className="p-8 text-center text-sm text-slate-500 flex items-center justify-center gap-2"><Loader2 className="w-4 h-4 animate-spin" /> Chargement du coffre…</p>
      ) : !info ? (
        <button type="button" onClick={() => { setLoading(true); void load(); }} className="px-4 py-2 rounded-xl text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer">Réessayer</button>
      ) : (
        <>
          {/* Ajout */}
          <div className="bg-white rounded-3xl border border-slate-200 p-4 sm:p-5 space-y-3">
            <div className="grid sm:grid-cols-2 gap-3">
              <label className="space-y-1 block">
                <span className="text-xs font-bold text-slate-700">Catégorie</span>
                <select value={category} onChange={(e) => setCategory(e.target.value)} className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-bold bg-white">
                  {info.categories.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label className="space-y-1 block">
                <span className="text-xs font-bold text-slate-700">Note (facultatif)</span>
                <input value={note} onChange={(e) => setNote(e.target.value)} maxLength={300} placeholder="Ex : Agrément ministère 2026" className="w-full px-3 py-2 rounded-xl border border-slate-300 text-xs font-semibold" />
              </label>
            </div>
            <div
              onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
              onDragLeave={() => setDrag(false)}
              onDrop={(e) => { e.preventDefault(); setDrag(false); void upload(Array.from(e.dataTransfer.files)); }}
              onClick={() => fileRef.current?.click()}
              className={`rounded-2xl border-2 border-dashed p-6 text-center cursor-pointer transition-colors ${drag ? 'border-emerald-500 bg-emerald-50' : 'border-slate-300 hover:border-emerald-400 hover:bg-slate-50'}`}
            >
              <Upload className="w-6 h-6 mx-auto text-emerald-600" />
              <p className="mt-1.5 text-sm font-extrabold text-slate-900">Ajouter des documents</p>
              <p className="text-[11px] text-slate-500">Touchez ici ou glissez vos fichiers • PDF, images, Word, Excel, PowerPoint, TXT, CSV • {mb(info.limits.maxBytes)} maximum chacun</p>
              <input
                ref={fileRef}
                type="file"
                multiple
                className="hidden"
                accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv"
                onChange={(e) => {
                  const f = Array.from(e.target.files || []);
                  e.target.value = '';
                  void upload(f);
                }}
              />
            </div>
            {jobs.length > 0 && (
              <ul className="space-y-1.5">
                {jobs.map((j) => (
                  <li key={j.key} className={`flex items-center gap-2 px-3 py-2 rounded-xl text-xs font-semibold border ${j.state === 'err' ? 'bg-rose-50 border-rose-200 text-rose-800' : j.state === 'ok' ? 'bg-emerald-50 border-emerald-200 text-emerald-800' : 'bg-slate-50 border-slate-200 text-slate-700'}`}>
                    {j.state === 'send' || j.state === 'wait' ? <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" /> : null}
                    <span className="truncate flex-1">{j.name}</span>
                    <span className="shrink-0">{j.state === 'wait' ? 'En attente' : j.state === 'send' ? 'Envoi…' : j.state === 'ok' ? '✓ Enregistré' : j.text}</span>
                  </li>
                ))}
              </ul>
            )}
          </div>

          {/* Espace */}
          <div className="bg-white rounded-2xl border border-slate-200 px-4 py-3">
            <div className="flex items-center justify-between text-[11px] font-bold text-slate-600">
              <span>{info.items.length} document{info.items.length > 1 ? 's' : ''}</span>
              <span>{mb(info.total)} / {mb(info.limits.maxTotal)}</span>
            </div>
            <div className="mt-1.5 h-1.5 rounded-full bg-slate-100 overflow-hidden"><div className={`h-full ${pct > 85 ? 'bg-rose-500' : 'bg-emerald-500'}`} style={{ width: `${pct}%` }} /></div>
          </div>

          {/* Liste */}
          <div className="bg-white rounded-3xl border border-slate-200 overflow-hidden">
            <div className="p-3 flex flex-col sm:flex-row gap-2 border-b border-slate-100">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Rechercher un document…" className="w-full pl-9 pr-3 py-2 text-xs rounded-xl border border-slate-200" />
              </div>
              <select value={filter} onChange={(e) => setFilter(e.target.value)} className="px-3 py-2 text-xs font-bold rounded-xl border border-slate-200 bg-white">
                <option value="all">Toutes les catégories</option>
                {info.categories.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </div>
            {shown.length === 0 ? (
              <p className="p-8 text-center text-sm text-slate-500">{info.items.length === 0 ? 'Le coffre est vide. Ajoutez votre premier document.' : 'Aucun document pour cette recherche.'}</p>
            ) : (
              <ul className="divide-y divide-slate-100">
                {shown.map((it) => {
                  const Icon = iconFor(it.type);
                  return (
                    <li key={it.id} className="p-3 sm:p-4 flex flex-col sm:flex-row sm:items-center gap-3">
                      <div className="flex items-center gap-3 flex-1 min-w-0">
                        <div className="w-10 h-10 rounded-xl bg-slate-100 text-slate-600 flex items-center justify-center shrink-0"><Icon className="w-5 h-5" /></div>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-slate-900 truncate">{it.name}</p>
                          <p className="text-[11px] text-slate-500 truncate">{it.category} • {mb(it.size)} • {it.by || '—'} • {day(it.at)}</p>
                          {it.note && <p className="text-[11px] text-slate-600 italic truncate">{it.note}</p>}
                        </div>
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button type="button" disabled={busyId === it.id} onClick={() => open(it, false)} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-white bg-sky-600 hover:bg-sky-700 disabled:opacity-50 cursor-pointer">
                          {busyId === it.id ? <Loader2 className="w-3 h-3 animate-spin" /> : <ExternalLink className="w-3 h-3" />} Ouvrir
                        </button>
                        <button type="button" disabled={busyId === it.id} onClick={() => open(it, true)} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-bold text-slate-700 bg-slate-100 hover:bg-slate-200 disabled:opacity-50 cursor-pointer">
                          <Download className="w-3 h-3" /> Télécharger
                        </button>
                        {info.canDelete && (
                          <button type="button" disabled={busyId === it.id} onClick={() => remove(it)} aria-label="Supprimer" className="p-1.5 rounded-lg text-rose-600 bg-rose-50 hover:bg-rose-100 disabled:opacity-50 cursor-pointer">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </>
      )}
    </div>
  );
}
