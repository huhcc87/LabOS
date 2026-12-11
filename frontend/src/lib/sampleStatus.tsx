/** One look for sample statuses, shared by the Samples page and the label scanner. */
const STYLE: Record<string, { bg: string; text: string }> = {
  'not collected': { bg: 'rgba(148,163,184,0.18)', text: '#94a3b8' },
  collected: { bg: 'rgba(6,182,212,0.15)', text: '#22d3ee' },
  processing: { bg: 'rgba(234,179,8,0.15)', text: '#fbbf24' },
  stored: { bg: 'rgba(34,197,94,0.15)', text: '#4ade80' },
  'checked out': { bg: 'rgba(249,115,22,0.15)', text: '#fb923c' },
  shipped: { bg: 'rgba(59,130,246,0.15)', text: '#60a5fa' },
  quarantine: { bg: 'rgba(239,68,68,0.15)', text: '#f87171' },
  consumed: { bg: 'rgba(168,85,247,0.15)', text: '#c084fc' },
  disposed: { bg: 'rgba(107,114,128,0.15)', text: '#9ca3af' },
};
const NEUTRAL = { bg: 'rgba(107,114,128,0.15)', text: '#6b7280' };

/** A mark next to the status so it reads without relying on colour alone. */
export const STATUS_MARK: Record<string, string> = { 'not collected': '○', collected: '◔', processing: '◑', stored: '●', 'checked out': '↗', shipped: '➜', quarantine: '!', consumed: '◌', disposed: '✕' };

export const statusStyle = (status: string) => STYLE[status.toLowerCase()] ?? NEUTRAL;

export function StatusChip({ status }: { status: string }) {
  const c = statusStyle(status);
  return (
    <span style={{ padding: '4px 10px', borderRadius: 'var(--r-xl)', fontSize: 11, fontWeight: 600, background: c.bg, color: c.text, border: status.toLowerCase() === 'not collected' ? '1px dashed currentColor' : undefined, whiteSpace: 'nowrap' }}>
      <span aria-hidden="true">{STATUS_MARK[status.toLowerCase()] ?? '•'}</span> {status.charAt(0).toUpperCase() + status.slice(1)}
    </span>
  );
}
