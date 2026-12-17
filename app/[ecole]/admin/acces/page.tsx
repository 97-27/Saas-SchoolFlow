import { redirect } from 'next/navigation';

/** « Accès par poste » est remplacé par les cases de la fiche de chaque membre. */
export default async function AccesPage({ params }: { params: Promise<{ ecole: string }> }) {
  const { ecole } = await params;
  redirect(`/${ecole}/admin/administration`);
}
