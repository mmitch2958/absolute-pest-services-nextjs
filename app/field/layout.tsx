import type { ReactNode } from 'react';
import FieldServiceWorker from '@/components/field/FieldServiceWorker';

/**
 * Field screens keep their own full-screen layouts. This layout adds no markup;
 * it only mounts the service-worker registration that caches the field shell
 * for reloads and fresh opens without a connection (STE-561).
 */
export default function FieldLayout({ children }: { children: ReactNode }) {
  return (
    <>
      {children}
      <FieldServiceWorker />
    </>
  );
}
