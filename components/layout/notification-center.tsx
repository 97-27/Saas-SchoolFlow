'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  Bell,
  Clock,
  Wallet,
  CheckCheck,
  ChevronDown,
  ExternalLink,
  KeyRound,
  Loader2,
  MessageCircle,
  MessageSquare,
  Send,
  Smartphone,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { DATA_UPDATED_EVENT, broadcastLiveUpdate } from '@/lib/data/live-store';
import { canAccessPage } from '@/lib/auth/roles';
import { readBulletinEvents, type BulletinEvent } from '@/lib/data/bulletin-publish';
import { readInbox, INBOX_EVENT, type InboxItem } from '@/lib/client/inbox';
import { POINTAGE_VIEW_ALL_ROLES, POINTAGE_MANAGER_ROLES, PAYMENT_ALERT_ROLES } from '@/lib/auth/roles';

/**
 * CLOCHE DE NOTIFICATIONS DU PERSONNEL
 *  - Direction (Fondateur, DGA, Directeur) : messages des parents + demandes des enseignants
 *    (code d'absence, réouverture d'appel) avec réponse / remise du code depuis la cloche ;
 *  - Secrétaire, Comptable, Informaticien : messages des parents (page Messagerie) ;
 *  - Enseignants et autres : uniquement ce qui vient de la Direction (leur code, l'état de leurs
 *    demandes). Jamais les messages des parents.
 * Chaque notification peut être effacée (croix / corbeille). La pastille affiche le nombre de
 * messages ou un simple point rouge, au choix de la personne.
 */

type ParentMsg = {
  id: string;
  parentName: string;
  studentName?: string;
  studentGrade?: string;
  parentPhone?: string;
  subject?: string;
  message?: string;
  category?: string;
  timestamp?: string;
  status?: 'new' | 'in_progress' | 'resolved';
  unread?: boolean;
  directorReply?: string;
  directorReplyAt?: string;
  seenByDirectorAt?: string;
};

type Notif = {
  id: string;
  kind: 'parent' | 'absence_request' | 'absence_code' | 'unlock_request' | 'unlock_code' | 'info' | 'payment' | 'pointage';
  title: string;
  subtitle?: string;
  body?: string;
  at: string;
  unread: boolean;
  code?: string;
  msg?: ParentMsg;
  staffId?: string; // demande de code d'absence (Direction)
  requestId?: string; // demande de réouverture d'appel
  granted?: boolean;
};

const PARENT_KEY_BASE = 'schoolflow_parent_messages_v1';
const BADGE_KEY = 'sf_notif_badge_mode_v1';

function readSession(): { roleId: string; fullName: string; staffId: string } {
  try {
    const s = JSON.parse(localStorage.getItem('schoolflow_active_session_v2') || '{}');
    return { roleId: String(s.roleId || ''), fullName: String(s.fullName || ''), staffId: String(s.staffId || s.id || '') };
  } catch {
    return { roleId: '', fullName: '', staffId: '' };
  }
}

const frTime = (iso: string) => {
  const t = Date.parse(iso);
  if (!Number.isFinite(t)) return '';
  const d = new Date(t);
  const today = new Date();
  const same = d.toDateString() === today.toDateString();
  return same
    ? d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })
    : d.toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) + ' ' + d.toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' });
};

export function NotificationCenter({ schoolSlug }: { schoolSlug: string }) {
  const isPilot = !schoolSlug || schoolSlug === 'epc-manoi';
  const parentKey = isPilot ? PARENT_KEY_BASE : `${PARENT_KEY_BASE}_${schoolSlug}`;

  const [session, setSession] = useState({ roleId: '', fullName: '', staffId: '' });
  const [open, setOpen] = useState(false);
  const [parentMsgs, setParentMsgs] = useState<ParentMsg[]>([]);
  const [absence, setAbsence] = useState<{ mine: any | null; list: any[] }>({ mine: null, list: [] });
  const [unlock, setUnlock] = useState<any[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [bEvents, setBEvents] = useState<BulletinEvent[]>([]);
  const [inbox, setInbox] = useState<InboxItem[]>([]);
  const [punches, setPunches] = useState<Record<string, any>>({});
  const [readSet, setReadSet] = useState<Set<string>>(new Set());
  useEffect(() => {
    const load = () => setInbox(readInbox(schoolSlug));
    load();
    window.addEventListener(INBOX_EVENT, load);
    return () => window.removeEventListener(INBOX_EVENT, load);
  }, [schoolSlug]);
  useEffect(() => {
    const load = () => setBEvents(readBulletinEvents(schoolSlug));
    load();
    window.addEventListener(DATA_UPDATED_EVENT, load);
    const t = window.setInterval(load, 30000);
    return () => {
      window.removeEventListener(DATA_UPDATED_EVENT, load);
      window.clearInterval(t);
    };
  }, [schoolSlug]);
  const [badgeMode, setBadgeMode] = useState<'count' | 'dot'>('count');
  const [expanded, setExpanded] = useState<string | null>(null);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState<string | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  const role = session.roleId;
  const isManager = POINTAGE_MANAGER_ROLES.includes(role);
  const seesParents = !!role && canAccessPage(role, 'communication');
  const dismissKey = `sf_notif_dismissed_v1_${schoolSlug}_${role}_${session.staffId || session.fullName}`;
  const readKey = `sf_notif_read_v1_${schoolSlug}_${role}_${session.staffId || session.fullName}`;
  const seesPointage = !!role && POINTAGE_VIEW_ALL_ROLES.includes(role);
  useEffect(() => {
    if (!role) return;
    try {
      setReadSet(new Set(JSON.parse(localStorage.getItem(readKey) || '[]')));
    } catch {}
  }, [readKey, role]);
  const markRead = (ids: string[]) => {
    setReadSet((cur) => {
      const next = new Set([...Array.from(cur), ...ids]);
      try {
        localStorage.setItem(readKey, JSON.stringify(Array.from(next).slice(-400)));
      } catch {}
      return next;
    });
  };

  useEffect(() => {
    setSession(readSession());
    try {
      const b = localStorage.getItem(BADGE_KEY);
      if (b === 'dot' || b === 'count') setBadgeMode(b);
    } catch {}
  }, []);

  useEffect(() => {
    if (!role) return;
    try {
      setDismissed(new Set(JSON.parse(localStorage.getItem(dismissKey) || '[]')));
    } catch {}
  }, [dismissKey, role]);

  const persistDismissed = (next: Set<string>) => {
    setDismissed(next);
    try {
      // On garde au plus 300 identifiants récents.
      localStorage.setItem(dismissKey, JSON.stringify(Array.from(next).slice(-300)));
    } catch {}
  };

  // ───────── Chargement ─────────
  const loadLocalParents = useCallback(() => {
    if (!seesParents) return setParentMsgs([]);
    try {
      const all: ParentMsg[] = JSON.parse(localStorage.getItem(parentKey) || '[]');
      setParentMsgs(Array.isArray(all) ? all.filter((m) => m && m.id) : []);
    } catch {
      setParentMsgs([]);
    }
  }, [parentKey, seesParents]);

  const pullAll = useCallback(async () => {
    if (!role) return;
    // Messages des parents (cloud) — Direction, Secrétariat, Comptabilité, Informatique.
    if (seesParents) {
      try {
        const res = await fetch(`/api/sync?slug=${encodeURIComponent(schoolSlug)}&t=${Date.now()}`, { cache: 'no-store' });
        const json = await res.json();
        const cloud: ParentMsg[] = Array.isArray(json?.data?.parentMessages) ? json.data.parentMessages : [];
        if (cloud.length) {
          const local: ParentMsg[] = JSON.parse(localStorage.getItem(parentKey) || '[]');
          const byId = new Map<string, ParentMsg>();
          local.forEach((m) => byId.set(m.id, m));
          // Le cloud fait foi, sauf si la copie locale est déjà plus avancée (réponse / vu).
          cloud.forEach((m) => {
            const cur = byId.get(m.id);
            byId.set(m.id, cur && cur.directorReply && !m.directorReply ? cur : { ...cur, ...m });
          });
          localStorage.setItem(parentKey, JSON.stringify(Array.from(byId.values())));
        }
      } catch {}
      loadLocalParents();
    }
    // Code d'absence (pointage) : la Direction voit les demandes, la personne voit son code.
    try {
      const res = await fetch(`/api/pointage?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        const j = await res.json();
        setAbsence({ mine: j?.myRequest || null, list: Array.isArray(j?.requests) ? j.requests : [] });
        if (j?.canViewAll && j?.date === j?.today) setPunches(j.records || {});
      }
    } catch {}
    // Réouverture d'appel (présences).
    try {
      const res = await fetch(`/api/unlock-requests?t=${Date.now()}`, { cache: 'no-store' });
      if (res.ok) {
        const j = await res.json();
        setUnlock(Array.isArray(j?.items) ? j.items : []);
      }
    } catch {}
  }, [role, seesParents, schoolSlug, parentKey, loadLocalParents]);

  useEffect(() => {
    if (!role) return;
    loadLocalParents();
    void pullAll();
    const iv = window.setInterval(() => {
      if (document.visibilityState === 'visible') void pullAll();
    }, 30000);
    const onData = () => loadLocalParents();
    window.addEventListener(DATA_UPDATED_EVENT, onData);
    return () => {
      window.clearInterval(iv);
      window.removeEventListener(DATA_UPDATED_EVENT, onData);
    };
  }, [role, pullAll, loadLocalParents]);

  // Fermeture au clic extérieur.
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', h);
    return () => document.removeEventListener('mousedown', h);
  }, [open]);

  // ───────── Construction de la liste ─────────
  const notifs: Notif[] = useMemo(() => {
    const out: Notif[] = [];
    if (seesParents) {
      for (const m of parentMsgs) {
        if ((m as any).hideDirection) continue;
        const st = m.directorReply ? 'resolved' : m.status === 'resolved' ? 'resolved' : m.seenByDirectorAt || m.status === 'in_progress' ? 'in_progress' : 'new';
        out.push({
          id: `pm-${m.id}-${st}`,
          kind: 'parent',
          title: m.parentName || 'Parent d’élève',
          subtitle: `${m.studentName ? `Parent de ${m.studentName}${m.studentGrade ? ` (${m.studentGrade})` : ''}` : 'Parent d’élève'}`,
          body: `${m.subject ? m.subject + ' — ' : ''}${m.message || ''}`,
          at: m.timestamp || '',
          unread: st === 'new',
          msg: m,
        });
      }
    }
    if (isManager) {
      for (const r of absence.list) {
        if (r.status === 'used') continue;
        out.push({
          id: `ab-${r.id}-${r.at}-${r.status}`,
          kind: 'absence_request',
          title: `${r.fullName} demande un code d’absence`,
          subtitle: r.status === 'granted' ? 'Code remis' : 'En attente de votre code',
          body: r.note ? `« ${r.note} »` : undefined,
          at: r.at,
          unread: r.status === 'pending',
          code: r.status === 'granted' ? r.code : undefined,
          staffId: r.id,
          granted: r.status === 'granted',
        });
      }
      for (const r of unlock) {
        out.push({
          id: `ur-${r.id}-${r.status}`,
          kind: 'unlock_request',
          title: `${r.name} demande à rouvrir un appel`,
          subtitle: r.label,
          body: `Motif : ${r.reason}`,
          at: r.at,
          unread: r.status === 'pending',
          code: r.status === 'granted' ? r.code : undefined,
          requestId: r.id,
          granted: r.status === 'granted',
        });
      }
    } else {
      // Personnel non-Direction : seulement ce qui vient de la Direction.
      // Validation / publication des bulletins par le Fondateur, le DGA ou le Directeur.
      const monthAgo = Date.now() - 30 * 24 * 3600 * 1000;
      for (const e of bEvents) {
        if (Date.parse(e.at) < monthAgo) continue;
        out.push({
          id: `be-${e.id}`,
          kind: 'info',
          title:
            e.kind === 'validated'
              ? `${e.roleLabel} a validé les bulletins`
              : e.kind === 'published'
                ? `${e.roleLabel} a publié les bulletins aux parents`
                : `${e.roleLabel} a retiré les bulletins des parents`,
          subtitle: `${e.cls} — ${e.term}`,
          body:
            e.kind === 'validated'
              ? 'Les moyennes et le rang de la classe sont arrêtés. La Direction peut maintenant les publier aux parents.'
              : e.kind === 'published'
                ? 'Chaque parent voit désormais le bulletin de ses enfants dans son espace.'
                : undefined,
          at: e.at,
          unread: true,
        });
      }
      const m = absence.mine;
      if (m) {
        out.push({
          id: `abm-${m.at}-${m.status}`,
          kind: 'absence_code',
          title: m.status === 'granted' ? 'Votre code d’absence est arrivé' : m.status === 'used' ? 'Absence enregistrée' : m.status === 'locked' ? 'Code bloqué' : 'Demande de code envoyée',
          subtitle: m.status === 'granted' ? `Remis par ${String(m.grantedBy || 'la Direction').split('|')[0].replace(/_/g, ' ')}` : m.status === 'pending' ? 'En attente de la Direction' : undefined,
          body:
            m.status === 'granted'
              ? 'Saisissez ce code dans la page Pointage, avec le motif de votre absence.'
              : m.status === 'used'
                ? 'Le code a servi : votre motif est enregistré.'
                : m.status === 'locked'
                  ? 'Trop d’essais. Refaites une demande à la Direction.'
                  : 'Vous recevrez ici le code dès que la Direction vous le remettra.',
          at: m.at,
          unread: m.status === 'granted',
          code: m.status === 'granted' ? m.code : undefined,
        });
      }
      for (const r of unlock) {
        if (r.status === 'used') continue;
        out.push({
          id: `ur-${r.id}-${r.status}`,
          kind: 'unlock_code',
          title:
            r.status === 'granted'
              ? 'Code de réouverture d’appel reçu'
              : r.status === 'locked'
                ? 'Demande bloquée (trop d’essais)'
                : 'Demande de réouverture envoyée',
          subtitle: r.label,
          body:
            r.status === 'granted'
              ? 'Saisissez ce code dans la page Présences pour rouvrir l’appel (usage unique).'
              : r.status === 'locked'
                ? 'Refaites une demande à la Direction.'
                : 'En attente du code de la Direction.',
          at: r.at,
          unread: r.status === 'granted',
          code: r.status === 'granted' ? r.code : undefined,
        });
      }
    }
    // Versements et alertes reçus en direct sur cet appareil (plus de fenêtre plein écran).
    // La boîte est propre à l'appareil : sur un téléphone partagé, les versements reçus par la
    // Direction ne doivent pas apparaître à la personne suivante.
    const seesPayments = PAYMENT_ALERT_ROLES.includes(role);
    for (const it of inbox) {
      if (!seesPayments && (it.kind === 'payment' || /reçu|paiement|versement/i.test(it.title))) continue;
      out.push({ id: `ib-${it.id}`, kind: it.kind, title: it.title, subtitle: it.sub, body: it.body, at: it.at, unread: true });
    }
    // Pointages du personnel (arrivée / départ / absence) : Direction et postes autorisés.
    if (seesPointage) {
      for (const rec of Object.values(punches) as any[]) {
        if (!rec || rec.staffId === session.staffId) continue;
        const nm = rec.fullName || 'Un membre du personnel';
        if (rec.arrival?.at) out.push({ id: `pt-${rec.staffId}-a-${rec.arrival.at}`, kind: 'pointage', title: `${nm} a pointé son arrivée`, subtitle: `à ${rec.arrival.time}`, at: rec.arrival.at, unread: true });
        if (rec.departure?.at) out.push({ id: `pt-${rec.staffId}-d-${rec.departure.at}`, kind: 'pointage', title: `${nm} a pointé son départ`, subtitle: `à ${rec.departure.time}`, at: rec.departure.at, unread: true });
        if (rec.absence?.at) out.push({ id: `pt-${rec.staffId}-x-${rec.absence.at}`, kind: 'pointage', title: `${nm} a déclaré une absence`, body: rec.absence.reason ? `Motif : ${rec.absence.reason}` : undefined, at: rec.absence.at, unread: true });
      }
    }
    return out.filter((n) => !dismissed.has(n.id)).sort((a, b) => (a.at < b.at ? 1 : -1));
  }, [parentMsgs, absence, unlock, dismissed, isManager, seesParents, bEvents, inbox, punches, seesPointage, session.staffId, role]);

  // « Non lu » : jusqu'à ce que la personne l'ouvre ; les messages de parents se lisent via leur statut.
  const isUnread = (n: Notif) => n.unread && (n.kind === 'parent' || !readSet.has(n.id));
  const unread = notifs.filter(isUnread).length;

  // ───────── Actions ─────────
  const flash = (t: string) => {
    setToast(t);
    window.setTimeout(() => setToast(null), 3500);
  };

  const dismiss = (id: string) => persistDismissed(new Set([...Array.from(dismissed), id]));
  const clearAll = () => persistDismissed(new Set([...Array.from(dismissed), ...notifs.map((n) => n.id)]));

  const persistParentMsgs = (updated: ParentMsg[], touched: ParentMsg) => {
    try {
      localStorage.setItem(parentKey, JSON.stringify(updated));
    } catch {}
    setParentMsgs(updated);
    fetch(`/api/sync?slug=${encodeURIComponent(schoolSlug)}&t=${Date.now()}`, { cache: 'no-store' })
      .then((r) => r.json())
      .then((result) => {
        const cloudAll: ParentMsg[] = Array.isArray(result?.data?.parentMessages) ? result.data.parentMessages : [];
        const byId = new Map<string, ParentMsg>();
        cloudAll.forEach((m) => byId.set(m.id, m));
        byId.set(touched.id, touched);
        return fetch('/api/sync', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ slug: schoolSlug, parentMessages: Array.from(byId.values()) }),
        });
      })
      .then(() => broadcastLiveUpdate({ action: 'parent_messages_read', schoolSlug }))
      .catch(() => {});
  };

  const openParent = (n: Notif) => {
    const m = n.msg!;
    setExpanded((cur) => (cur === n.id ? null : n.id));
    // Ouvrir le message = « Vu » ; sans réponse il passe « En cours ».
    if (!m.seenByDirectorAt && !m.directorReply) {
      const touched: ParentMsg = { ...m, seenByDirectorAt: new Date().toISOString(), status: m.status === 'resolved' ? 'resolved' : 'in_progress', unread: false };
      persistParentMsgs(parentMsgs.map((x) => (x.id === m.id ? touched : x)), touched);
    }
  };

  const sendReply = (n: Notif) => {
    const m = n.msg!;
    const text = (drafts[n.id] || '').trim();
    if (text.length < 2) return flash('Écrivez votre réponse avant d’envoyer.');
    const touched: ParentMsg = {
      ...m,
      directorReply: text,
      directorReplyAt: new Date().toISOString(),
      status: 'resolved',
      seenByDirectorAt: m.seenByDirectorAt || new Date().toISOString(),
      unread: false,
    };
    persistParentMsgs(parentMsgs.map((x) => (x.id === m.id ? touched : x)), touched);
    setDrafts((d) => ({ ...d, [n.id]: '' }));
    flash('✓ Réponse envoyée : la demande est marquée « Traitée ».');
  };

  const channelLink = (m: ParentMsg, kind: 'wa' | 'sms') => {
    const phone = (m.parentPhone || '').replace(/\D/g, '');
    const text = `Bonjour ${m.parentName}, la Direction vous répond au sujet de « ${m.subject || 'votre message'} » : ${m.directorReply || (drafts[`pm-${m.id}`] || '')}`.trim();
    return kind === 'wa' ? `https://wa.me/${phone}?text=${encodeURIComponent(text)}` : `sms:${phone}?body=${encodeURIComponent(text)}`;
  };

  const grantAbsence = async (n: Notif) => {
    setBusy(n.id);
    try {
      const res = await fetch('/api/pointage', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'grant_code', staffId: n.staffId }),
      });
      const j = await res.json();
      if (!res.ok || !j?.success) flash(j?.error || 'Impossible de remettre le code.');
      else {
        flash('✓ Code remis : il apparaît dans la cloche de la personne.');
        await pullAll();
      }
    } catch {
      flash('Connexion impossible. Réessayez.');
    }
    setBusy(null);
  };

  const grantUnlock = async (n: Notif) => {
    setBusy(n.id);
    try {
      const res = await fetch('/api/unlock-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'grant', id: n.requestId, by: session.fullName }),
      });
      const j = await res.json();
      if (!res.ok || !j?.success) flash(j?.error || 'Impossible de remettre le code.');
      else {
        flash('✓ Code remis : il apparaît dans la cloche de l’enseignant.');
        await pullAll();
      }
    } catch {
      flash('Connexion impossible. Réessayez.');
    }
    setBusy(null);
  };

  const toggleBadge = () => {
    const next = badgeMode === 'count' ? 'dot' : 'count';
    setBadgeMode(next);
    try {
      localStorage.setItem(BADGE_KEY, next);
    } catch {}
  };

  if (!role) return null;

  return (
    <div className="relative" ref={wrapRef}>
      <button
        type="button"
        aria-label="Notifications"
        onClick={() => setOpen((v) => !v)}
        className={`relative p-2 rounded-xl transition-all cursor-pointer ${open ? 'bg-emerald-50 text-emerald-700' : 'text-slate-500 hover:text-slate-900 hover:bg-slate-100'}`}
      >
        <Bell className="w-5 h-5" />
        {unread > 0 &&
          (badgeMode === 'count' ? (
            <span className="absolute -top-0.5 -right-0.5 min-w-[18px] h-[18px] px-1 rounded-full bg-rose-500 text-white text-[10px] font-extrabold leading-[18px] text-center ring-2 ring-white">
              {unread > 99 ? '99+' : unread}
            </span>
          ) : (
            <span className="absolute top-1.5 right-1.5 flex h-2.5 w-2.5">
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-rose-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-rose-500 ring-2 ring-white" />
            </span>
          ))}
      </button>

      {open && (
        <div className="fixed left-3 right-3 top-[4.25rem] sm:absolute sm:left-auto sm:right-0 sm:top-full sm:mt-2 sm:w-[26rem] bg-white rounded-3xl border border-slate-200 shadow-2xl z-50 overflow-hidden flex flex-col max-h-[78vh]">
          <div className="p-4 bg-gradient-to-r from-emerald-700 to-emerald-600 text-white flex items-center gap-3">
            <div className="w-10 h-10 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
              <MessageSquare className="w-5 h-5" />
            </div>
            <div className="flex-1 min-w-0">
              <h4 className="text-sm font-extrabold font-heading leading-tight">Notifications & messages</h4>
              <p className="text-[11px] text-emerald-100">
                {unread > 0 ? `${unread} nouvelle${unread > 1 ? 's' : ''} • ${notifs.length} au total` : notifs.length ? `${notifs.length} message${notifs.length > 1 ? 's' : ''} • tout est lu` : 'Tout est à jour'}
              </p>
            </div>
            <button type="button" onClick={() => setOpen(false)} aria-label="Fermer" className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer">
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="px-3 py-2 flex items-center justify-between gap-2 bg-slate-50 border-b border-slate-100 text-[11px]">
            <button type="button" onClick={toggleBadge} className="font-bold text-slate-600 hover:text-emerald-700 cursor-pointer">
              Pastille : {badgeMode === 'count' ? 'nombre' : 'point rouge'} <span className="text-slate-400">(changer)</span>
            </button>
            {unread > 0 && (
              <button type="button" onClick={() => markRead(notifs.map((n) => n.id))} className="inline-flex items-center gap-1 font-bold text-emerald-700 hover:text-emerald-900 cursor-pointer">
                <CheckCheck className="w-3 h-3" /> Tout marquer lu
              </button>
            )}
            {notifs.length > 0 && (
              <button type="button" onClick={clearAll} className="inline-flex items-center gap-1 font-bold text-rose-600 hover:text-rose-800 cursor-pointer">
                <Trash2 className="w-3 h-3" /> Tout effacer
              </button>
            )}
          </div>

          <div className="overflow-y-auto divide-y divide-slate-100 flex-1">
            {notifs.length === 0 ? (
              <div className="p-8 text-center space-y-2">
                <div className="w-12 h-12 rounded-2xl bg-emerald-50 text-emerald-600 flex items-center justify-center mx-auto">
                  <CheckCheck className="w-6 h-6" />
                </div>
                <p className="text-sm font-bold text-slate-800">Aucune notification</p>
                <p className="text-[11px] text-slate-400 leading-relaxed">
                  {seesParents ? 'Les messages des parents et les demandes du personnel apparaîtront ici en direct.' : 'Votre code d’absence et les réponses de la Direction apparaîtront ici.'}
                </p>
              </div>
            ) : (
              notifs.map((n) => {
                const isOpen = expanded === n.id;
                const isParent = n.kind === 'parent';
                const m = n.msg;
                const st = m ? (m.directorReply || m.status === 'resolved' ? 'resolved' : m.seenByDirectorAt || m.status === 'in_progress' ? 'in_progress' : 'new') : '';
                const Icon = isParent ? MessageCircle : n.kind === 'payment' ? Wallet : n.kind === 'pointage' ? Clock : n.kind === 'absence_request' || n.kind === 'absence_code' ? KeyRound : n.kind === 'info' ? Bell : Unlock;
                const tone = isParent ? 'bg-blue-50 text-blue-600' : n.kind === 'payment' ? 'bg-emerald-50 text-emerald-600' : n.kind === 'pointage' ? 'bg-sky-50 text-sky-600' : n.kind.startsWith('absence') ? 'bg-amber-50 text-amber-600' : n.kind === 'info' ? 'bg-slate-100 text-slate-600' : 'bg-violet-50 text-violet-600';
                return (
                  <div key={n.id} className={`p-3.5 ${isUnread(n) ? 'bg-emerald-50/40' : ''}`}>
                    <div className="flex gap-3">
                      <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${tone}`}>
                        <Icon className="w-4.5 h-4.5" />
                      </div>
                      <button
                        type="button"
                        onClick={() => {
                          if (isParent) openParent(n);
                          else {
                            setExpanded(isOpen ? null : n.id);
                            markRead([n.id]);
                          }
                        }}
                        className="flex-1 min-w-0 text-left cursor-pointer"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[13px] font-extrabold text-slate-900 truncate">{n.title}</span>
                          <span className="text-[10px] text-slate-400 shrink-0">{frTime(n.at)}</span>
                        </div>
                        {n.subtitle && <span className="text-[11px] font-semibold text-slate-500 block truncate">{n.subtitle}</span>}
                        {isUnread(n) && !isParent && <span className="inline-block w-1.5 h-1.5 rounded-full bg-rose-500 align-middle mr-1" />}
                        {n.body && <p className={`text-xs text-slate-700 leading-snug mt-0.5 ${isOpen ? '' : 'line-clamp-2'}`}>{n.body}</p>}
                        {isParent && (
                          <span
                            className={`inline-flex mt-1.5 px-2 py-0.5 rounded-full text-[10px] font-bold border ${
                              st === 'resolved' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' : st === 'in_progress' ? 'bg-sky-50 text-sky-700 border-sky-200' : 'bg-amber-50 text-amber-700 border-amber-200'
                            }`}
                          >
                            {st === 'resolved' ? 'Traité' : st === 'in_progress' ? 'Vu — en cours' : 'Nouveau'}
                          </span>
                        )}
                      </button>
                      <div className="flex flex-col items-center gap-1 shrink-0">
                        <button type="button" onClick={() => dismiss(n.id)} aria-label="Effacer cette notification" title="Effacer" className="p-1.5 rounded-lg text-slate-300 hover:text-rose-600 hover:bg-rose-50 cursor-pointer">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                        {isParent && <ChevronDown className={`w-4 h-4 text-slate-300 transition-transform ${isOpen ? 'rotate-180' : ''}`} />}
                      </div>
                    </div>

                    {n.code && (
                      <div className="mt-2.5 ml-12 p-3 rounded-2xl bg-slate-900 text-center">
                        <div className="text-[10px] font-bold uppercase tracking-wider text-emerald-300">
                          {n.kind === 'absence_request' || n.kind === 'unlock_request' ? 'Code remis' : 'Votre code'}
                        </div>
                        <div className="text-2xl font-black font-mono tracking-[0.35em] text-white">{n.code}</div>
                      </div>
                    )}

                    {/* Direction : remettre le code sans quitter la cloche */}
                    {isManager && (n.kind === 'absence_request' || n.kind === 'unlock_request') && !n.granted && (
                      <div className="mt-2.5 ml-12">
                        <button
                          type="button"
                          disabled={busy === n.id}
                          onClick={() => (n.kind === 'absence_request' ? grantAbsence(n) : grantUnlock(n))}
                          className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold disabled:opacity-60 cursor-pointer"
                        >
                          {busy === n.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <KeyRound className="w-3.5 h-3.5" />}
                          Remettre le code
                        </button>
                      </div>
                    )}

                    {/* Message de parent : réponse directe */}
                    {isParent && isOpen && m && (
                      <div className="mt-3 ml-12 space-y-2.5">
                        {m.directorReply && (
                          <div className="p-2.5 rounded-xl bg-emerald-50 border border-emerald-200">
                            <p className="text-[10px] font-black text-emerald-800 uppercase">Votre réponse</p>
                            <p className="text-xs text-emerald-900 leading-snug">{m.directorReply}</p>
                          </div>
                        )}
                        <textarea
                          value={drafts[n.id] || ''}
                          onChange={(e) => setDrafts((d) => ({ ...d, [n.id]: e.target.value }))}
                          rows={3}
                          placeholder={m.directorReply ? 'Envoyer un nouveau complément…' : 'Votre réponse au parent…'}
                          className="sf-compact-input w-full px-3 py-2 text-xs rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-emerald-500/20 focus:border-emerald-500 resize-none"
                        />
                        <div className="flex flex-wrap gap-1.5">
                          <button type="button" onClick={() => sendReply(n)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold cursor-pointer">
                            <Send className="w-3.5 h-3.5" /> Répondre (appli)
                          </button>
                          <a
                            href={channelLink({ ...m, directorReply: drafts[n.id] || m.directorReply }, 'wa')}
                            target="_blank"
                            rel="noreferrer"
                            onClick={() => (drafts[n.id] || '').trim().length > 1 && sendReply(n)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-green-600 hover:bg-green-700 text-white text-xs font-bold"
                          >
                            <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                          </a>
                          <a
                            href={channelLink({ ...m, directorReply: drafts[n.id] || m.directorReply }, 'sms')}
                            onClick={() => (drafts[n.id] || '').trim().length > 1 && sendReply(n)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-slate-700 hover:bg-slate-800 text-white text-xs font-bold"
                          >
                            <Smartphone className="w-3.5 h-3.5" /> SMS
                          </a>
                          <Link
                            href={`/${schoolSlug}/admin/communication`}
                            onClick={() => setOpen(false)}
                            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-50 text-slate-700 text-xs font-bold"
                          >
                            <ExternalLink className="w-3.5 h-3.5" /> Messagerie
                          </Link>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>

          {seesParents && (
            <div className="p-3 bg-slate-50 border-t border-slate-100">
              <Link
                href={`/${schoolSlug}/admin/communication`}
                onClick={() => setOpen(false)}
                className="w-full inline-flex items-center justify-center gap-1.5 py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shadow-xs"
              >
                Ouvrir la Messagerie & diffusion
              </Link>
            </div>
          )}

          {toast && <div className="absolute bottom-3 left-3 right-3 px-3 py-2 rounded-xl bg-slate-900 text-white text-xs font-bold text-center shadow-xl">{toast}</div>}
        </div>
      )}
    </div>
  );
}
