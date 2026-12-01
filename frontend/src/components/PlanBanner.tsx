import { useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { useAuth } from '../context/AuthContext';
import { PLANS, isPlanId } from '../../convex/plans';

const DAY = 86_400_000;

/**
 * Tells a lab's PI / admins about their subscription when something needs doing:
 * a trial or renewal coming up within 7 days, a payment due, or an ended subscription.
 */
export default function PlanBanner() {
  const { token, user } = useAuth();
  const leader = !!user && ['pi', 'admin'].includes(user.role);
  const sub = useQuery(api.subscriptions.mine, token && leader ? { token } : 'skip');
  if (!sub?.plan || !isPlanId(sub.plan)) return null;
  const plan = PLANS[sub.plan];
  const end = sub.current_period_end;
  const daysLeft = end ? Math.ceil((end - Date.now()) / DAY) : null;
  const date = end ? new Date(end).toLocaleDateString() : '';

  let text: string | null = null;
  let bad = false;
  if (sub.status === 'canceled') { text = `Your ${plan.name} subscription has ended, so the hubs are locked. Contact LabOS to renew.`; bad = true; }
  else if (sub.status === 'past_due') { text = `Payment for your ${plan.name} plan ($${plan.price}/month) is due${date ? ` since ${date}` : ''}. Contact LabOS to keep access.`; bad = true; }
  else if (daysLeft !== null && daysLeft <= 7) {
    text = sub.status === 'trialing'
      ? `Your ${plan.name} trial ${daysLeft <= 0 ? 'has ended' : `ends in ${daysLeft} day${daysLeft === 1 ? '' : 's'} (${date})`}.`
      : `Your ${plan.name} plan renews ${daysLeft <= 0 ? 'today' : `in ${daysLeft} day${daysLeft === 1 ? '' : 's'} (${date})`}.`;
  }
  if (!text) return null;
  return (
    <div role={bad ? 'alert' : 'status'} style={{
      margin: '0 0 16px', padding: '10px 14px', borderRadius: 10, fontSize: 13, fontWeight: 600,
      background: bad ? 'var(--bad-bg)' : 'var(--warn-bg)', color: bad ? 'var(--bad-text)' : 'var(--warn-text)',
    }}>{text}</div>
  );
}
