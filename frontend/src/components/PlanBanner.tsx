import { useQuery } from 'convex/react';
import { api } from '../../convex/_generated/api';
import { useAuth } from '../context/AuthContext';
import { useNavigate } from '../context/NavigationContext';
import { PLANS, isPlanId } from '../../convex/plans';

const DAY = 86_400_000;

/**
 * Tells a lab's PI / admins about their subscription when something needs doing:
 * a trial or renewal coming up within 7 days, a payment due, an ended subscription, or a plan limit nearly used up.
 */
export default function PlanBanner() {
  const { token, user } = useAuth();
  const navigate = useNavigate();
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
  else if (sub.status === 'past_due') {
    const grace = sub.graceEnds;
    text = grace && grace < Date.now()
      ? `Payment for your ${plan.name} plan is overdue, so your hubs are locked until it is paid.`
      : `Payment for your ${plan.name} plan ($${plan.price}/month) is due${grace ? `. Your hubs stay open until ${new Date(grace).toLocaleDateString()}` : ''}. Contact LabOS to keep access.`;
    bad = true;
  }
  else if (sub.trialEnded) { text = `Your trial has ended and your lab is on Basic. Ask for a plan to get your hubs back.`; bad = true; }
  else if (daysLeft !== null && daysLeft <= 7) {
    text = sub.status === 'trialing'
      ? `Your ${plan.name} trial ${daysLeft <= 0 ? 'has ended' : `ends in ${daysLeft} day${daysLeft === 1 ? '' : 's'} (${date})`}.`
      : `Your ${plan.name} plan renews ${daysLeft <= 0 ? 'today' : `in ${daysLeft} day${daysLeft === 1 ? '' : 's'} (${date})`}.`;
  } else {
    // A limit at 80% or more.
    const near = (Object.entries(sub.usage) as [string, { used: number; limit: number | null }][])
      .filter(([, u]) => u.limit !== null && u.limit > 0 && u.used >= u.limit * 0.8)
      .map(([k, u]) => {
        const name = ({ aiCredits: 'AI requests this month', storageGb: 'GB of file storage' } as Record<string, string>)[k] ?? k;
        return u.used >= (u.limit as number) ? `all ${u.limit} ${name} used` : `${u.used} of ${u.limit} ${name} used`;
      });
    if (near.length) { text = `You're close to your ${plan.name} plan limit: ${near.join(', ')}.`; bad = near.some(n => n.startsWith('all')); }
  }
  if (!text) return null;
  return (
    <div role={bad ? 'alert' : 'status'} style={{
      margin: '0 0 16px', padding: '10px 14px', borderRadius: 'var(--r-lg)', fontSize: 13, fontWeight: 600, display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap',
      background: bad ? 'var(--bad-bg)' : 'var(--warn-bg)', color: bad ? 'var(--bad-text)' : 'var(--warn-text)',
    }}>
      <span>{text}</span>
      <button className="btn btn-sm btn-secondary" style={{ marginLeft: 'auto' }} onClick={() => navigate('your-plan')}>Your plan</button>
    </div>
  );
}
