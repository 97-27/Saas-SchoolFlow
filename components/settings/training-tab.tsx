'use client';

import React, { useState } from 'react';
import { PlayCircle, GraduationCap, Clock, CheckCircle2 } from 'lucide-react';

/**
 * Formation SchoolFlow Africa : vidéos de prise en main pour la Direction.
 * Pour publier une vidéo, renseignez son lien dans `url` (YouTube, Vimeo ou fichier .mp4 hébergé) :
 * le lecteur s'affiche alors tout seul. Tant que `url` est vide, la rubrique indique « bientôt disponible ».
 */
type Lesson = { id: string; title: string; duration: string; summary: string; url: string };

const LESSONS: Lesson[] = [
  { id: 'prise-en-main', title: 'Prendre en main SchoolFlow Africa', duration: '—', summary: 'Découvrir le tableau de bord, le menu et les premiers réglages de votre école.', url: '' },
  { id: 'inscriptions', title: 'Inscrire un élève et encaisser la scolarité', duration: '—', summary: 'Créer un dossier élève, saisir les versements, imprimer et envoyer le reçu.', url: '' },
  { id: 'personnel', title: 'Créer le personnel et donner les accès', duration: '—', summary: 'Ajouter enseignants et secrétaires, choisir leurs classes, cocher leurs pages dans leur fiche.', url: '' },
  { id: 'services', title: 'Internat, cantine et transport', duration: '—', summary: 'Suivre les mois payés, relancer les parents et éditer les reçus de service.', url: '' },
  { id: 'pointage', title: 'Pointage du personnel et assiduité', duration: '—', summary: 'Activer le pointage, suivre absences et départs non pointés.', url: '' },
  { id: 'bulletins', title: 'Notes, bulletins et cartes scolaires', duration: '—', summary: 'Saisir les notes, générer les bulletins et imprimer les cartes.', url: '' },
];

function embedUrl(url: string): { kind: 'iframe' | 'video'; src: string } {
  const u = url.trim();
  const yt = u.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|embed\/|shorts\/))([\w-]{6,})/);
  if (yt) return { kind: 'iframe', src: `https://www.youtube.com/embed/${yt[1]}?rel=0` };
  const vm = u.match(/vimeo\.com\/(\d+)/);
  if (vm) return { kind: 'iframe', src: `https://player.vimeo.com/video/${vm[1]}` };
  return { kind: 'video', src: u };
}

export function TrainingTab() {
  const [openId, setOpenId] = useState<string>(LESSONS[0].id);
  const current = LESSONS.find((l) => l.id === openId) || LESSONS[0];
  const ready = LESSONS.filter((l) => l.url).length;

  return (
    <div className="p-4 sm:p-6 space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div className="flex items-center gap-3">
          <span className="w-11 h-11 rounded-2xl bg-emerald-600 text-white flex items-center justify-center shadow-md shrink-0">
            <GraduationCap className="w-6 h-6" />
          </span>
          <div>
            <h3 className="text-base sm:text-lg font-extrabold text-slate-900 font-heading">Formation SchoolFlow Africa</h3>
            <p className="text-xs text-slate-500">Apprenez à utiliser chaque module, pas à pas, en vidéo.</p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-50 border border-emerald-200 text-[11px] font-bold text-emerald-800 self-start sm:self-auto">
          <CheckCircle2 className="w-3.5 h-3.5" /> {ready} / {LESSONS.length} vidéo(s) disponible(s)
        </span>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-4">
        <div className="lg:col-span-3 space-y-3">
          <div className="relative w-full aspect-video rounded-2xl overflow-hidden bg-slate-900 border border-slate-200 shadow-md">
            {current.url ? (
              (() => {
                const e = embedUrl(current.url);
                return e.kind === 'iframe' ? (
                  <iframe src={e.src} title={current.title} className="absolute inset-0 w-full h-full" allow="accelerometer; autoplay; clipboard-write; encrypted-media; picture-in-picture" allowFullScreen />
                ) : (
                  <video src={e.src} controls playsInline className="absolute inset-0 w-full h-full" />
                );
              })()
            ) : (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 text-center px-6 bg-gradient-to-br from-slate-900 via-emerald-950 to-slate-900">
                <PlayCircle className="w-14 h-14 text-emerald-400 animate-pulse" />
                <p className="text-sm font-extrabold text-white">Vidéo bientôt disponible</p>
                <p className="text-[11px] text-slate-300">Cette formation est en cours de tournage.</p>
              </div>
            )}
          </div>
          <div>
            <h4 className="text-sm font-extrabold text-slate-900">{current.title}</h4>
            <p className="text-xs text-slate-600 mt-0.5">{current.summary}</p>
          </div>
        </div>

        <ul className="lg:col-span-2 space-y-2">
          {LESSONS.map((l, i) => {
            const active = l.id === current.id;
            return (
              <li key={l.id}>
                <button
                  type="button"
                  onClick={() => setOpenId(l.id)}
                  className={`w-full flex items-center gap-3 text-left p-3 rounded-2xl border transition-all cursor-pointer ${
                    active ? 'bg-emerald-50 border-emerald-300 shadow-xs' : 'bg-white border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  <span className={`w-8 h-8 rounded-xl flex items-center justify-center text-xs font-extrabold shrink-0 ${active ? 'bg-emerald-600 text-white' : 'bg-slate-100 text-slate-600'}`}>{i + 1}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-xs font-bold text-slate-900 leading-snug">{l.title}</span>
                    <span className="flex items-center gap-1 text-[10px] text-slate-500 mt-0.5">
                      <Clock className="w-3 h-3" /> {l.url ? l.duration : 'Bientôt disponible'}
                    </span>
                  </span>
                  <PlayCircle className={`w-5 h-5 shrink-0 ${active ? 'text-emerald-600' : 'text-slate-300'}`} />
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
