'use client';

import React, { useEffect, useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { DATA_UPDATED_EVENT } from '@/lib/data/live-store';
import { getTeacherScope, teacherPageHidden, teachesPrimary } from '@/lib/data/teacher-scope';

/** Un enseignant n'ouvre que les pages de notes qui correspondent à ses classes. */
export function TeacherPageGuard({ schoolSlug, children }: { schoolSlug: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const [blocked, setBlocked] = useState(false);

  useEffect(() => {
    const check = () => {
      const page = pathname.split('/')[3] || '';
      const scope = getTeacherScope(schoolSlug);
      const hidden = teacherPageHidden(scope, page);
      setBlocked(hidden);
      if (hidden) router.replace(`/${schoolSlug}/admin/${teachesPrimary(scope) ? 'primaire' : 'notes'}`);
    };
    check();
    window.addEventListener(DATA_UPDATED_EVENT, check);
    return () => window.removeEventListener(DATA_UPDATED_EVENT, check);
  }, [pathname, router, schoolSlug]);

  return blocked ? null : <>{children}</>;
}
