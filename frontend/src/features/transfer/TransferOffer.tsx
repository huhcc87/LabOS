import { Suspense, lazy, useState } from 'react';
import { useQuery } from 'convex/react';
import { api } from '../../../convex/_generated/api';
import { useAuth } from '../../context/AuthContext';

const TransferWizard = lazy(() => import('./TransferWizard'));

/** Shown once, to a manager or PI of a lab that is still nearly empty: choose the app you are coming from, or "Not now". */
export default function TransferOffer() {
  const { token, user } = useAuth();
  const key = `labos_transfer_offer_${user?.id ?? user?._id ?? ''}`;
  const [closed, setClosed] = useState(() => !!localStorage.getItem(key));
  const offer = useQuery(api.dataTransfer.shouldOffer, token && !closed ? { token } : 'skip');
  const [open, setOpen] = useState(false);
  if (offer && !open && !closed) setOpen(true); // stays open while importing, even though the lab is no longer empty
  if (!open || closed) return null;
  return <Suspense fallback={null}><TransferWizard isOffer onClose={() => { localStorage.setItem(key, '1'); setClosed(true); }} /></Suspense>;
}
