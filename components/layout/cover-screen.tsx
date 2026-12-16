'use client';

import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { ImagePlus, LayoutDashboard, Settings2, Trash2 } from 'lucide-react';
import { DATA_UPDATED_EVENT } from '@/lib/data/live-store';
import type { School } from '@/lib/data/types';

/**
 * ÉCRAN D'ACCUEIL (fil « Administration ») : recouvre le tableau de bord pour que les chiffres ne
 * restent pas visibles. Photos et vidéo de l'école, personnalisables par la Direction.
 */
type Cover = { photos: string[]; video: string };

const coverKey = (slug: string) => `schoolflow_cover_v1_${slug === 'college-excellence' ? 'epc-manoi' : slug}`;
const DEFAULT_PHOTOS = ['/images/african_teachers_classroom.jpg', '/images/african_school_director.jpg', '/images/african_school_secretary.jpg'];

const read = (slug: string): Cover => {
  try {
    const p = JSON.parse(localStorage.getItem(coverKey(slug)) || '{}');
    return { photos: Array.isArray(p.photos) ? p.photos.filter((x: unknown) => typeof x === 'string') : [], video: String(p.video || '') };
  } catch {
    return { photos: [], video: '' };
  }
};

/** Lien YouTube ou fichier vidéo en ligne (https). */
const youtubeId = (url: string) => url.match(/(?:youtu\.be\/|youtube\.com\/(?:watch\?v=|shorts\/|embed\/))([\w-]{11})/)?.[1] || '';

export function CoverScreen({ schoolSlug, school, roleId, onClose }: { schoolSlug: string; school: School; roleId: string; onClose: () => void }) {
  const [cover, setCover] = useState<Cover>(() => read(schoolSlug));
  const [index, setIndex] = useState(0);
  const [editing, setEditing] = useState(false);
  const [msg, setMsg] = useState('');
  const canEdit = ['fondateur', 'fondateur_adjoint', 'directeur'].includes(roleId);
  const photos = cover.photos.length ? cover.photos : DEFAULT_PHOTOS;
  const yt = youtubeId(cover.video);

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

  const addPhotos = async (files: FileList | null) => {
    const added: string[] = [];
    for (const file of Array.from(files || [])) {
      setMsg('Envoi de la photo…');
      const form = new FormData();
      form.append('file', file);
      const json = await fetch('/api/upload', { method: 'POST', body: form }).then((r) => r.json()).catch(() => null);
      if (json?.url) added.push(json.url);
      else return setMsg(json?.error || 'Envoi impossible. Vérifiez la connexion.');
    }
    save({ ...read(schoolSlug), photos: [...read(schoolSlug).photos, ...added].slice(-12) });
    setMsg('✓ Photos enregistrées.');
  };

  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="fixed inset-0 z-[500] overflow-y-auto bg-emerald-950 text-white print:hidden" role="dialog" aria-modal="true" aria-label="Écran d’accueil">
      <div className="min-h-full max-w-5xl mx-auto p-4 sm:p-8 flex flex-col gap-5">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-lg sm:text-3xl font-black font-heading leading-tight">{school.name}</p>
            <p className="text-xs sm:text-sm text-emerald-300 font-bold">Année scolaire {school.academicYear}</p>
          </div>
          {canEdit && (
            <button type="button" onClick={() => setEditing((v) => !v)} aria-label="Personnaliser" className="shrink-0 p-2.5 rounded-xl bg-white/10 hover:bg-white/20 cursor-pointer">
              <Settings2 className="w-5 h-5" />
            </button>
          )}
        </div>

        <div className="relative rounded-3xl overflow-hidden bg-black aspect-video">
          {yt ? (
            <iframe className="w-full h-full" src={`https://www.youtube-nocookie.com/embed/${yt}?autoplay=1&mute=1&loop=1&playlist=${yt}`} title="Vidéo de l’école" allow="autoplay; encrypted-media" allowFullScreen />
          ) : cover.video ? (
            <video className="w-full h-full object-cover" src={cover.video} autoPlay muted loop playsInline />
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={photos[index % photos.length]} alt={`Élèves de ${school.name}`} className="w-full h-full object-cover" />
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
                <button key={p} type="button" onClick={() => save({ ...cover, photos: cover.photos.filter((x) => x !== p) })} className="relative cursor-pointer" aria-label="Retirer cette photo">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={p} alt="" className="w-20 h-14 object-cover rounded-lg" />
                  <Trash2 className="absolute top-1 right-1 w-4 h-4 p-0.5 rounded bg-rose-600 text-white" />
                </button>
              ))}
            </div>
            <label className="block space-y-1 font-bold">
              Vidéo (lien YouTube ou adresse https d’un fichier .mp4)
              <input type="url" value={cover.video} onChange={(e) => save({ ...cover, video: e.target.value.trim() })} placeholder="https://…" className="w-full px-3 py-2 rounded-xl border border-slate-300 font-medium" />
            </label>
            {msg && <p className="font-bold text-emerald-800">{msg}</p>}
          </div>
        )}

        <div className="text-center space-y-2">
          <p className="text-xl sm:text-3xl font-black font-heading">SchoolFlow Africa</p>
          <p className="text-sm sm:text-base text-emerald-200 font-bold">La plateforme de gestion scolaire pensée pour les écoles d’Afrique</p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 text-left text-xs">
            {[
              ['Scolarité et reçus', 'Paiements en FCFA, reçus instantanés, rappels aux parents.'],
              ['Notes et bulletins', 'De la maternelle au secondaire, moyennes et rangs calculés.'],
              ['Sécurité des élèves', 'Cartes scolaires, arrivées et sorties suivies chaque jour.'],
            ].map(([t, d]) => (
              <div key={t} className="rounded-2xl bg-white/10 p-3">
                <p className="font-extrabold text-amber-300">{t}</p>
                <p className="text-emerald-50">{d}</p>
              </div>
            ))}
          </div>
        </div>

        <button type="button" onClick={onClose} className="mt-auto self-center inline-flex items-center gap-2 px-6 py-3 rounded-2xl bg-white text-emerald-900 font-black cursor-pointer">
          <LayoutDashboard className="w-5 h-5" /> Tableau de bord
        </button>
      </div>
    </div>,
    document.body
  );
}
