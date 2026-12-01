'use client';

import React, { useEffect, useState } from 'react';
import { Bell, Download, Share, Smartphone, X, CheckCircle2 } from 'lucide-react';
import { pushSupported, registerServiceWorker, subscribeToPush } from '@/lib/client/push';

/**
 * FENÊTRE AU MILIEU DE L'ÉCRAN, À CHAQUE CONNEXION : installer l'application et activer les
 * notifications (parents comme personnel). Elle revient à chaque ouverture tant que l'appareil
 * n'est pas installé / abonné ; « Plus tard » ne la cache que pour la page en cours.
 *  - Android / ordinateur : bouton d'installation natif + bouton « Activer les notifications » ;
 *  - iPhone / iPad : les notifications n'existent que si l'application est installée sur l'écran
 *    d'accueil → marche à suivre (Partager → Sur l'écran d'accueil), puis activation.
 */
export function EngagementPrompt() {
  const [ready, setReady] = useState(false);
  const [hidden, setHidden] = useState(false);
  const [isIos, setIsIos] = useState(false);
  const [standalone, setStandalone] = useState(true);
  const [perm, setPerm] = useState<NotificationPermission | 'unsupported'>('granted');
  const [installEvent, setInstallEvent] = useState<any>(null);
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState('');

  useEffect(() => {
    registerServiceWorker();
    const ua = navigator.userAgent;
    setIsIos(/iPhone|iPad|iPod/i.test(ua) && !(window as any).MSStream);
    setStandalone(window.matchMedia('(display-mode: standalone)').matches || (navigator as any).standalone === true);
    setPerm('Notification' in window ? Notification.permission : 'unsupported');
    const onPrompt = (e: Event) => {
      e.preventDefault();
      setInstallEvent(e);
    };
    const onInstalled = () => setStandalone(true);
    window.addEventListener('beforeinstallprompt', onPrompt);
    window.addEventListener('appinstalled', onInstalled);
    // Court délai : la page et la connexion se posent avant l'apparition de la fenêtre.
    const t = window.setTimeout(() => setReady(true), 1800);
    return () => {
      window.clearTimeout(t);
      window.removeEventListener('beforeinstallprompt', onPrompt);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  // iPhone : sans installation, le navigateur ne propose pas les notifications du tout.
  const iosNeedsInstall = isIos && !standalone;
  const needInstall = !standalone;
  const needNotif = !iosNeedsInstall && perm !== 'granted' && perm !== 'unsupported';
  const show = ready && !hidden && (needInstall || needNotif);
  if (!show) return null;

  const activate = async () => {
    setBusy(true);
    setNote('');
    try {
      let p: NotificationPermission = Notification.permission;
      if (p === 'default') p = await Notification.requestPermission();
      setPerm(p);
      if (p === 'granted') {
        const ok = pushSupported() ? await subscribeToPush() : false;
        setNote(ok ? '✓ Notifications activées sur cet appareil.' : 'Notifications autorisées. Si rien ne s’affiche à la réception, rechargez la page.');
        window.setTimeout(() => setHidden(true), 1800);
      } else if (p === 'denied') {
        setNote('Les notifications sont bloquées. Autorisez-les dans les réglages du navigateur (cadenas à côté de l’adresse), puis rechargez.');
      }
    } catch {
      setNote('Activation impossible pour le moment.');
    }
    setBusy(false);
  };

  const install = async () => {
    if (installEvent) {
      try {
        installEvent.prompt();
        const choice = await installEvent.userChoice;
        if (choice?.outcome === 'accepted') setStandalone(true);
      } catch {}
      setInstallEvent(null);
    }
  };

  return (
    <div className="fixed inset-0 z-[2000] bg-slate-900/65 backdrop-blur-sm flex items-center justify-center p-4 print:hidden" role="dialog" aria-modal="true" aria-label="Installer et activer les notifications">
      <div className="w-full max-w-sm bg-white rounded-3xl shadow-2xl overflow-hidden">
        <div className="bg-gradient-to-br from-emerald-700 to-emerald-500 text-white px-5 py-4 flex items-start gap-3">
          <div className="w-11 h-11 rounded-2xl bg-white/15 flex items-center justify-center shrink-0">
            <Bell className="w-6 h-6" />
          </div>
          <div className="flex-1 min-w-0">
            <p className="text-base font-extrabold font-heading leading-tight">Restez informé en direct</p>
            <p className="text-[12px] text-emerald-50 leading-snug mt-0.5">
              Installez SchoolFlow et activez les notifications pour recevoir tout de suite les messages et réponses de l’école.
            </p>
          </div>
          <button type="button" onClick={() => setHidden(true)} aria-label="Plus tard" className="p-1.5 rounded-lg hover:bg-white/15 cursor-pointer">
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-3">
          {needInstall && (
            <div className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                <Smartphone className="w-4 h-4 text-emerald-600" /> 1. Installer l’application
              </div>
              {isIos ? (
                <ol className="text-xs text-slate-700 space-y-1.5 list-decimal pl-4">
                  <li>
                    Touchez <span className="inline-flex items-center gap-1 font-bold text-slate-900"><Share className="w-3.5 h-3.5" /> Partager</span> en bas de Safari.
                  </li>
                  <li>
                    Choisissez <b className="text-slate-900">« Sur l’écran d’accueil »</b>, puis <b className="text-slate-900">Ajouter</b>.
                  </li>
                  <li>Ouvrez SchoolFlow depuis l’icône créée : les notifications pourront alors être activées.</li>
                </ol>
              ) : installEvent ? (
                <button type="button" onClick={install} className="w-full inline-flex items-center justify-center gap-2 py-3 rounded-xl text-sm font-extrabold text-white bg-emerald-600 hover:bg-emerald-700 cursor-pointer">
                  <Download className="w-4 h-4" /> Installer SchoolFlow
                </button>
              ) : (
                <p className="text-xs text-slate-700 leading-relaxed">
                  Ouvrez le menu du navigateur (<b>⋮</b>) puis <b>« Installer l’application »</b> ou <b>« Ajouter à l’écran d’accueil »</b>.
                </p>
              )}
            </div>
          )}

          {needNotif && (
            <div className="p-3.5 rounded-2xl border border-emerald-200 bg-emerald-50/60 space-y-2.5">
              <div className="flex items-center gap-2 text-sm font-extrabold text-slate-900">
                <Bell className="w-4 h-4 text-emerald-600" /> {needInstall ? '2. ' : ''}Activer les notifications
              </div>
              <p className="text-xs text-slate-700 leading-relaxed">Une alerte s’affichera sur cet appareil dès qu’un message de l’école est publié ou qu’une réponse arrive, même application fermée.</p>
              {perm === 'denied' ? (
                <p className="text-xs font-semibold text-rose-700">Notifications bloquées : autorisez-les dans les réglages du navigateur (cadenas près de l’adresse), puis rechargez la page.</p>
              ) : (
                <button type="button" disabled={busy} onClick={activate} className="w-full py-3 rounded-xl text-sm font-extrabold text-white bg-emerald-600 hover:bg-emerald-700 disabled:opacity-60 cursor-pointer">
                  {busy ? 'Activation…' : 'Activer les notifications'}
                </button>
              )}
            </div>
          )}

          {note && (
            <p className="text-xs font-bold text-emerald-800 flex items-start gap-1.5">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-px" /> {note}
            </p>
          )}

          <button type="button" onClick={() => setHidden(true)} className="w-full py-2 text-xs font-bold text-slate-500 hover:text-slate-800 cursor-pointer">
            Plus tard
          </button>
        </div>
      </div>
    </div>
  );
}
