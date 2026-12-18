'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ImagePlus, LayoutDashboard, Settings2, Trash2 } from 'lucide-react';
import { DATA_UPDATED_EVENT, getLiveStaffUsers, getLiveStudents } from '@/lib/data/live-store';
import type { School } from '@/lib/data/types';

/**
 * ÉCRAN D'ACCUEIL (fil « Administration ») : recouvre le tableau de bord pour que les chiffres ne
 * restent pas visibles. Photos et vidéo de l'école, personnalisables par la Direction.
 */
type Cover = { photos: string[]; video: string; about: string };

const coverKey = (slug: string) => `schoolflow_cover_v1_${slug === 'college-excellence' ? 'epc-manoi' : slug}`;
const DEFAULT_PHOTOS = ['/images/african_teachers_classroom.jpg', '/images/african_school_director.jpg', '/images/african_school_secretary.jpg'];

const read = (slug: string): Cover => {
  try {
    const p = JSON.parse(localStorage.getItem(coverKey(slug)) || '{}');
    return { photos: Array.isArray(p.photos) ? p.photos.filter((x: unknown) => typeof x === 'string') : [], video: String(p.video || ''), about: String(p.about || '') };
  } catch {
    return { photos: [], video: '', about: '' };
  }
};

/** Lien YouTube ou fichier vidéo en ligne (https). */
const youtubeId = (url: string) => url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|embed\/))([\w-]{11})/)?.[1] || '';

type Card = { title: string; lines: string[] };

/** Fiches de présentation de l'école : seules les informations réellement renseignées sont affichées. */
function schoolCards(school: School, about: string): Card[] {
  const clean = (l: (string | false | undefined | null)[]) => l.filter((x): x is string => !!x && !!String(x).trim());
  const cards: Card[] = [
    { title: school.shortName ? `${school.shortName} — ${school.name}` : school.name, lines: clean([school.motto && `Devise : ${school.motto}`, school.slogan]) },
    { title: 'À propos de notre école', lines: clean(about.split('\n')) },
    {
      title: 'Notre enseignement',
      lines: clean([
        school.hasMaternelle && 'Maternelle',
        school.hasPrimaire && 'Primaire (CP1 au CM2)',
        (school.hasSecondaire || school.hasCollege || school.hasLycee) && 'Secondaire',
        school.hasCanteen && 'Cantine scolaire',
        school.hasTransport && 'Transport scolaire',
        school.hasBoarding && 'Internat',
      ]),
    },
    {
      title: 'Nous trouver',
      lines: clean([school.address, [school.district, school.city, school.country].filter(Boolean).join(', '), school.postalBox && `BP : ${school.postalBox}`]),
    },
    {
      title: 'Nous contacter',
      lines: clean([
        [school.phone, school.phone2, school.phone3].filter(Boolean).join(' • '),
        school.whatsappPhone && `WhatsApp : ${school.whatsappPhone}`,
        school.email,
        school.website,
      ]),
    },
    {
      title: 'L’établissement',
      lines: clean([
        school.approvalNumber && `Agrément : ${school.approvalNumber}`,
        (school.menaCode || school.ministryCode) && `Code ministère : ${school.menaCode || school.ministryCode}`,
        school.openingDate && `Rentrée : ${school.openingDate}`,
        school.currentTerm && `Période en cours : ${school.currentTerm}`,
      ]),
    },
    {
      title: 'SchoolFlow Africa',
      lines: [
        'La plateforme de gestion scolaire pensée pour les écoles d’Afrique.',
        'Inscriptions, scolarité et reçus en FCFA.',
        'Notes, moyennes, rangs et bulletins de la maternelle au secondaire.',
        'Présences, cartes scolaires, arrivées et sorties des élèves.',
        'Messages aux parents, sur ordinateur et sur téléphone.',
      ],
    },
  ];
  return cards.filter((c) => c.lines.length > 0);
}

const QUALITIES: [string, string][] = [
  ['Simple', 'Sur ordinateur, tablette et téléphone, sans formation compliquée.'],
  ['En FCFA', 'Inscriptions, scolarité, versements et reçus clairs.'],
  ['Bulletins', 'Notes, moyennes et rangs calculés automatiquement.'],
  ['Protégé', 'Chaque poste a son code et ne voit que ce qui le concerne.'],
  ['Suivi', 'Arrivées, sorties et présences des élèves.'],
  ['Proche des parents', 'Messages et informations envoyés rapidement.'],
];

/** Colonne « SchoolFlow Africa » : occupe l'espace libre à côté du contenu (grands écrans seulement). */
function Side({ items, delay }: { items: [string, string][]; delay: number }) {
  return (
    <aside className="hidden xl:flex w-60 shrink-0 flex-col justify-center gap-3 py-6">
      <p className="text-[11px] font-black uppercase tracking-widest text-amber-300">SchoolFlow Africa</p>
      {items.map(([title, text], i) => (
        <div key={title} data-sf-move className="rounded-2xl bg-white/10 p-3.5 text-left" style={{ animation: `sfRise .6s ease-out ${delay + i * 0.2}s both` }}>
          <p className="text-sm font-black font-heading">✓ {title}</p>
          <p className="text-xs text-emerald-100 mt-0.5">{text}</p>
        </div>
      ))}
    </aside>
  );
}

export function CoverScreen({ schoolSlug, school, roleId, closeLabel, onClose }: { schoolSlug: string; school: School; roleId: string; closeLabel: string; onClose: () => void }) {
  const [cover, setCover] = useState<Cover>(() => read(schoolSlug));
  const [index, setIndex] = useState(0);
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState('');
  const canEdit = ['fondateur', 'fondateur_adjoint', 'directeur'].includes(roleId);
  const photos = cover.photos.length ? cover.photos : DEFAULT_PHOTOS;
  const yt = youtubeId(cover.video);
  const students = getLiveStudents([], schoolSlug).filter((x) => x.status !== 'transferred');
  const girls = students.filter((x) => String(x.gender || '').toUpperCase().startsWith('F')).length;
  const classCount = new Set(students.map((x) => x.grade).filter(Boolean)).size;
  const teachers = getLiveStaffUsers(schoolSlug).filter((x) => x.roleId === 'enseignant').length;
  const figures = [
    { n: students.length, label: 'Élèves' },
    { n: girls, label: 'Filles' },
    { n: students.length - girls, label: 'Garçons' },
    { n: classCount, label: 'Classes' },
    { n: teachers, label: 'Enseignants' },
  ].filter((f) => f.n > 0);
  const cards = schoolCards(school, cover.about);
  const ticker = [
    new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
    ...figures.map((f) => `${f.n} ${f.label.toLowerCase()}`),
    ...cards.filter((c) => c.title !== 'SchoolFlow Africa').flatMap((c) => c.lines),
    'SchoolFlow Africa',
  ].join('   ✦   ');
  const [card, setCard] = useState(0);
  const touchX = React.useRef<number | null>(null);
  const slide = (d: number) => setCard((c) => (c + d + cards.length) % cards.length);
  useEffect(() => {
    const t = window.setTimeout(() => setCard((c) => (c + 1) % cards.length), 4500);
    return () => window.clearTimeout(t);
  }, [card, cards.length]);

  useEffect(() => {
    const load = () => setCover(read(schoolSlug));
    window.addEventListener(DATA_UPDATED_EVENT, load);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, load);
  }, [schoolSlug]);
  useEffect(() => {
    const t = window.setInterval(() => setIndex((i) => i + 1), 5000);
    return () => window.clearInterval(t);
  }, []);

  const save = (next: Cover) => {
    setCover(next);
    localStorage.setItem(coverKey(schoolSlug), JSON.stringify(next));
  };

  /** Réduit une photo de téléphone (souvent > 5 Mo) à 1600 px de large : elle passe alors toujours à l'envoi. */
  const shrink = async (file: File): Promise<File> => {
    try {
      if (!/^image\/(jpeg|png|webp)$/.test(file.type)) return file;
      const bmp = await createImageBitmap(file);
      const ratio = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(bmp.width * ratio);
      canvas.height = Math.round(bmp.height * ratio);
      canvas.getContext('2d')?.drawImage(bmp, 0, 0, canvas.width, canvas.height);
      const blob: Blob | null = await new Promise((r) => canvas.toBlob(r, 'image/jpeg', 0.82));
      return blob && blob.size < file.size ? new File([blob], 'photo.jpg', { type: 'image/jpeg' }) : file;
    } catch {
      return file;
    }
  };

  // Chaque photo envoyée est enregistrée aussitôt : un échec sur l'une n'annule pas les autres.
  const addPhotos = async (files: FileList | null) => {
    const list = Array.from(files || []);
    let ok = 0;
    let lastError = '';
    for (let i = 0; i < list.length; i++) {
      setMsg(`Envoi de la photo ${i + 1} sur ${list.length}…`);
      const form = new FormData();
      form.append('file', await shrink(list[i]));
      const json = await fetch('/api/upload', { method: 'POST', body: form }).then((r) => r.json()).catch(() => null);
      if (json?.url) {
        const cur = read(schoolSlug);
        save({ ...cur, photos: [...cur.photos, json.url].slice(-12) });
        ok++;
      } else {
        lastError = json?.error || 'Envoi impossible. Vérifiez la connexion.';
      }
    }
    setMsg(lastError ? `${ok} photo(s) enregistrée(s). ${list.length - ok} refusée(s) : ${lastError}` : `✓ ${ok} photo(s) enregistrée(s) pour tous les appareils.`);
  };
  // La vidéo s'enregistre à la fin de la saisie (et non à chaque lettre) : un lien incomplet n'efface plus rien.
  const [videoDraft, setVideoDraft] = useState('');
  useEffect(() => setVideoDraft(cover.video), [cover.video]);
  const saveVideo = () => {
    const v = videoDraft.trim();
    if (v === cover.video) return;
    if (v && !/^https:\/\//i.test(v)) return setMsg('Le lien de la vidéo doit commencer par https://');
    save({ ...read(schoolSlug), video: v });
    setMsg(v ? '✓ Vidéo enregistrée.' : '✓ Vidéo retirée.');
  };

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="fixed inset-0 z-[500] overflow-y-auto bg-emerald-950 text-white print:hidden" role="dialog" aria-modal="true" aria-label="Écran d’accueil">
      <style>{`
        @keyframes sfTicker { from { transform: translateX(0); } to { transform: translateX(-50%); } }
        @keyframes sfRise { from { opacity: 0; transform: translateY(14px); } to { opacity: 1; transform: none; } }
        @keyframes sfZoom { from { transform: scale(1); } to { transform: scale(1.08); } }
        @media (prefers-reduced-motion: reduce) { [data-sf-move] { animation: none !important; } }
      `}</style>
      <div className="min-h-full flex justify-center gap-6 xl:px-6">
      <Side items={QUALITIES.slice(0, 3)} delay={0.1} />
      <div className="w-full max-w-3xl p-4 sm:p-6 flex flex-col justify-center gap-4 text-center">
        <div className="relative">
          <div className={canEdit ? 'px-11' : ''}>
            <p className="text-lg sm:text-3xl font-black font-heading leading-tight">{school.name}</p>
            <p className="text-xs sm:text-sm text-emerald-300 font-bold">Année scolaire {school.academicYear}</p>
          </div>
          {canEdit && (
            <button type="button" onClick={() => setEditing((v) => !v)} aria-label="Personnaliser" className="absolute right-0 top-0 p-2.5 rounded-xl bg-white/10 hover:bg-white/20 cursor-pointer">
              <Settings2 className="w-5 h-5" />
            </button>
          )}
        </div>

        <div className="overflow-hidden rounded-full bg-amber-300 text-emerald-950 py-1.5" aria-hidden="true">
          <div data-sf-move className="flex w-max whitespace-nowrap text-xs font-black" style={{ animation: `sfTicker ${Math.max(20, Math.round(ticker.length / 6))}s linear infinite` }}>
            <span className="px-4">{ticker} ✦</span>
            <span className="px-4">{ticker} ✦</span>
          </div>
        </div>

        <div className="relative w-full rounded-3xl overflow-hidden bg-black aspect-video">
          {yt ? (
            <iframe className="w-full h-full" src={`https://www.youtube-nocookie.com/embed/${yt}?autoplay=1&mute=1&loop=1&playlist=${yt}`} title="Vidéo de l’école" allow="autoplay; encrypted-media" allowFullScreen />
          ) : cover.video ? (
            <video className="w-full h-full object-cover" src={cover.video} autoPlay muted loop playsInline />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img key={index} data-sf-move src={photos[index % photos.length]} alt={`Élèves de ${school.name}`} className="w-full h-full object-cover object-center" style={{ animation: 'sfZoom 5.5s ease-out both' }} />
          )}
        </div>
        {(yt || cover.video) && cover.photos.length > 0 && (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={photos[index % photos.length]} alt="" className="w-full max-h-72 object-cover rounded-3xl" />
        )}

        {editing && canEdit && (
          <div className="rounded-2xl bg-white text-slate-900 p-4 space-y-3 text-xs">
            <label className="inline-flex items-center gap-2 px-3 py-2 rounded-xl bg-emerald-600 text-white font-bold cursor-pointer">
              <ImagePlus className="w-4 h-4" /> Ajouter des photos
              <input type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={(e) => void addPhotos(e.target.files)} />
            </label>
            <div className="flex flex-wrap gap-2">
              {cover.photos.map((p) => (
                <button key={p} type="button" onClick={() => save({ ...read(schoolSlug), photos: read(schoolSlug).photos.filter((x) => x !== p) })} className="relative cursor-pointer" aria-label="Retirer cette photo">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p} alt="" className="w-20 h-14 object-cover rounded-lg" />
                  <Trash2 className="absolute top-1 right-1 w-4 h-4 p-0.5 rounded bg-rose-600 text-white" />
                </button>
              ))}
            </div>
            <label className="block space-y-1 font-bold">
              Vidéo (lien YouTube ou adresse https d’un fichier .mp4)
              <input type="url" value={videoDraft} onChange={(e) => setVideoDraft(e.target.value)} onBlur={saveVideo} onKeyDown={(e) => e.key === 'Enter' && saveVideo()} placeholder="https://…" className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium" />
            </label>
            <label className="block space-y-1 font-bold">
              Présentation de l’école (une information par ligne)
              <textarea value={cover.about} onChange={(e) => save({ ...read(schoolSlug), about: e.target.value })} rows={4} placeholder="Notre histoire, nos valeurs, nos résultats, nos horaires…" className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium" />
            </label>
            <p className="text-slate-500">La devise, le sigle, l’adresse et les téléphones viennent de la page Paramètres.</p>
            {msg && <p className="font-bold text-emerald-800">{msg}</p>}
          </div>
        )}

        {figures.length > 0 && (
          <div className="flex flex-wrap justify-center gap-2">
            {figures.map((f, i) => (
              <div key={f.label} data-sf-move className="min-w-[5.5rem] flex-1 rounded-2xl bg-white/10 px-3 py-2.5" style={{ animation: `sfRise .6s ease-out ${i * 0.12}s both` }}>
                <p className="text-2xl sm:text-3xl font-black font-heading text-amber-300">{f.n}</p>
                <p className="text-[11px] font-bold text-emerald-100">{f.label}</p>
              </div>
            ))}
          </div>
        )}

        <div
          className="w-full overflow-hidden rounded-3xl bg-white/10 touch-pan-y"
          onTouchStart={(e) => (touchX.current = e.touches[0].clientX)}
          onTouchEnd={(e) => {
            const d = e.changedTouches[0].clientX - (touchX.current ?? e.changedTouches[0].clientX);
            if (Math.abs(d) > 40) slide(d < 0 ? 1 : -1);
          }}
        >
          <div className="flex transition-transform duration-500 ease-out" style={{ transform: `translateX(-${(card % cards.length) * 100}%)` }}>
            {cards.map((c) => (
              <div key={c.title} className="w-full shrink-0 min-h-[9rem] p-5 sm:p-7 flex flex-col items-center justify-center text-center gap-1.5">
                <p className="text-base sm:text-xl font-black font-heading text-amber-300">{c.title}</p>
                {c.lines.map((l, n) => (
                  <p
                    key={`${l}-${cards[card % cards.length]?.title === c.title}`}
                    data-sf-move
                    className="max-w-full text-sm sm:text-base text-emerald-50 break-words"
                    style={{ animation: `sfRise .5s ease-out ${0.15 + n * 0.18}s both` }}
                  >
                    {l}
                  </p>
                ))}
              </div>
            ))}
          </div>
          <div className="flex items-center justify-center gap-1 pb-3">
            <button type="button" onClick={() => slide(-1)} aria-label="Information précédente" className="px-3 py-1 text-xl cursor-pointer">‹</button>
            {cards.map((c, i) => (
              <button key={c.title} type="button" onClick={() => setCard(i)} aria-label={c.title} className={`h-2 rounded-full transition-all cursor-pointer ${i === card % cards.length ? 'w-5 bg-amber-300' : 'w-2 bg-white/40'}`} />
            ))}
            <button type="button" onClick={() => slide(1)} aria-label="Information suivante" className="px-3 py-1 text-xl cursor-pointer">›</button>
          </div>
        </div>

        <button type="button" onClick={onClose} className="self-center inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-white text-emerald-900 font-black cursor-pointer">
          <LayoutDashboard className="w-5 h-5" /> {closeLabel}
        </button>
      </div>
      <Side items={QUALITIES.slice(3)} delay={0.7} />
      </div>
    </div>,
    document.body
  );
}
