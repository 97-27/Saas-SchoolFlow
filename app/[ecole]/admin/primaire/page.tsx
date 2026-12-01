import React from 'react';
import { PrimaryNotesView } from '@/components/grades/primary-notes-view';

export default async function PrimairePage({
  params,
}: {
  params: Promise<{ ecole: string }>;
}) {
  const { ecole } = await params;
  return <PrimaryNotesView schoolSlug={ecole} />;
}
