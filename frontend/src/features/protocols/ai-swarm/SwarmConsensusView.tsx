import EmojiIcon from '../../../components/EmojiIcon';
// ═══════════════════════════════════════════════════════════════════════════
// SWARM CONSENSUS VIEW — Visualizes multi-agent agreement & scoring
// ═══════════════════════════════════════════════════════════════════════════

import React from 'react'
import type { SwarmConsensus } from './swarmTypes'

interface Props {
  consensus: SwarmConsensus
}

export default function SwarmConsensusView({ consensus }: Props) {
  const riskColors: Record<string, { bg: string; text: string; border: string }> = {
    low: { bg: '#10b98115', text: '#10b981', border: '#10b98140' },
    medium: { bg: '#f59e0b15', text: '#f59e0b', border: '#f59e0b40' },
    high: { bg: '#f9731615', text: '#f97316', border: '#f9731640' },
    critical: { bg: '#ef444415', text: '#ef4444', border: '#ef444440' },
  }
  const risk = riskColors[consensus.riskLevel] || riskColors.medium

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      {/* Overall Score Card */}
      <div style={{
        background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-xl)',
        padding: 24, textAlign: 'center',
      }}>
        <div style={{ fontSize: 48, fontWeight: 800, color: 'var(--text)', marginBottom: 4 }}>
          {consensus.overallScore ?? 0}%
        </div>
        <div style={{ fontSize: 14, color: 'var(--text)', fontWeight: 600 }}>Details given</div>
        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
          How much of the form you filled in. This is not a quality score: a person must review the protocol.
        </div>

        {/* Risk Badge */}
        <div style={{
          display: 'inline-block', marginTop: 12, padding: '6px 16px',
          background: risk.bg, border: `1px solid ${risk.border}`,
          borderRadius: 20, fontSize: 12, fontWeight: 600, color: risk.text,
          textTransform: 'uppercase',
        }}>
          Risk level from biosafety level: {consensus.riskLevel}
        </div>
      </div>

      {/* Top Recommendations */}
      {consensus.topRecommendations.length > 0 && (
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 'var(--r-xl)', padding: 20 }}>
          <h4 style={{ margin: '0 0 12px', fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>
            <EmojiIcon glyph="💡" /> Top Recommendations (Consensus)
          </h4>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            {consensus.topRecommendations.map((rec, i) => (
              <div key={i} style={{
                display: 'flex', gap: 10, padding: '10px 14px', background: 'var(--surface2)',
                borderRadius: 'var(--r-md)', alignItems: 'flex-start',
              }}>
                <span style={{
                  width: 22, height: 22, display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: 'var(--accent-fill)', color: '#fff', borderRadius: '50%',
                  fontSize: 11, fontWeight: 700, flexShrink: 0,
                }}>{i + 1}</span>
                <span style={{ fontSize: 13, color: 'var(--text)', lineHeight: 1.5 }}>{rec}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Conflicts */}
      {consensus.conflicts.length > 0 && (
        <div style={{ background: 'var(--surface)', border: '1px solid #f59e0b40', borderRadius: 'var(--r-xl)', padding: 20 }}>
          <h4 style={{ margin: '0 0 12px', fontSize: 14, fontWeight: 600, color: 'var(--warn-text)' }}>
            <EmojiIcon glyph="⚠️" /> Agent Conflicts & Resolutions
          </h4>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {consensus.conflicts.map((conflict, i) => (
              <div key={i} style={{ padding: '12px 14px', background: '#f59e0b08', borderRadius: 'var(--r-md)', border: '1px solid #f59e0b20' }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)', marginBottom: 4 }}>
                  Agents: {conflict.agents.join(', ')}
                </div>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 6 }}>
                  <strong>Issue:</strong> {conflict.issue}
                </div>
                <div style={{ fontSize: 12, color: 'var(--ok-text)' }}>
                  <strong>Resolution:</strong> {conflict.resolution}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  )
}

function scoreColor(value: number): string {
  if (value >= 85) return '#10b981'
  if (value >= 70) return '#f59e0b'
  if (value >= 50) return '#f97316'
  return '#ef4444'
}
