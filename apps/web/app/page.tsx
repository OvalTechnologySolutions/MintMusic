import { Suspense } from 'react';
import { AlphaApp } from '@/components/mint/alpha/AlphaApp';

import { MintApp } from '@/components/mint/MintApp';

export default function Home() {
  return process.env.MINT_ALPHA_UI === 'true' ? <Suspense fallback={<p>Connecting…</p>}><AlphaApp /></Suspense> : <MintApp />;
}
