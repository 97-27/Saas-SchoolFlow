import React from 'react';
import { DeletedStudentsView } from '@/components/students/deleted-students-view';

export default async function ElevesSupprimesPage({
  params,
}: {
  params: Promise<{ ecole: string }>;
}) {
  const resolvedParams = await params;
  return <DeletedStudentsView schoolSlug={resolvedParams.ecole} />;
}
