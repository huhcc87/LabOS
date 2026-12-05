import { useEffect, useState } from 'react';
import { applyViewMode, getViewMode, type ViewMode } from '../lib/viewMode';

/**
 * Always-visible way back when the layout is forced. Shows only in Mobile or Desktop view,
 * on every screen size, so nobody gets stuck in a layout that hides the normal switch.
 */
export default function ViewModeBar() {
  const [mode, setMode] = useState<ViewMode>(getViewMode);
  useEffect(() => {
    const sync = () => setMode(getViewMode());
    window.addEventListener('labos-view', sync);
    return () => window.removeEventListener('labos-view', sync);
  }, []);
  if (mode === 'auto') return null;
  const btn: React.CSSProperties = { padding: '6px 12px', borderRadius: 999, border: 0, fontWeight: 700, fontSize: 13, cursor: 'pointer', minHeight: 36 };
  return (
    <div role="region" aria-label="Screen layout" style={{
      position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: 'calc(84px + env(safe-area-inset-bottom, 0px))', zIndex: 9999,
      display: 'flex', gap: 8, alignItems: 'center', padding: '6px 8px 6px 14px', borderRadius: 999, maxWidth: 'calc(100vw - 16px)',
      background: '#0f172a', color: '#fff', boxShadow: '0 4px 20px rgba(0,0,0,0.35)', fontSize: 13,
    }}>
      <span>{mode === 'mobile' ? 'Phone view' : 'Desktop view'}</span>
      {mode === 'mobile' && <button type="button" style={{ ...btn, background: '#334155', color: '#fff' }} onClick={() => applyViewMode('desktop')}>Desktop</button>}
      <button type="button" style={{ ...btn, background: '#22c55e', color: '#052e16' }} onClick={() => applyViewMode('auto')}>Back to normal</button>
    </div>
  );
}
