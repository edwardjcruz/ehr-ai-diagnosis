'use client';

import dynamic from 'next/dynamic';
import { DemoBanner } from '@/ui/DemoBanner';

// The screens depend on the address after "#", which only the browser knows.
const App = dynamic(() => import('@/ui/App').then((module) => module.App), {
  ssr: false,
  loading: () => <DemoBanner />,
});

export default function Page() {
  return <App />;
}
