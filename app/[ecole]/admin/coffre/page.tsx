import React from 'react';
import { VaultView } from '@/components/vault/vault-view';

export default async function CoffrePage({ params }: { params: Promise<{ ecole: string }> }) {
  const { ecole } = await params;
  return <VaultView schoolSlug={ecole} />;
}
