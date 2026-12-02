import React from 'react';
import type { Metadata } from 'next';
import { PrivacyPolicyBody } from '@/components/legal/privacy-policy';

export const metadata: Metadata = { title: 'Politique de confidentialité — SchoolFlow Africa' };

export default function ConfidentialitePage() {
  return (
    <main className="min-h-screen bg-slate-50 py-8 px-4">
      <div className="max-w-2xl mx-auto bg-white rounded-3xl border border-slate-200 shadow-sm p-6 sm:p-8 space-y-4">
        <h1 className="text-2xl font-black text-slate-900 font-heading">Politique de confidentialité</h1>
        <p className="text-sm font-semibold text-emerald-700">SchoolFlow Africa</p>
        <PrivacyPolicyBody />
      </div>
    </main>
  );
}
