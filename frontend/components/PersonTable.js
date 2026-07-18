/**
 * PersonTable — Per-person wait time table
 * Shows each person in the queue with their ID, wait time, position, and queue number.
 * Sorted by queue position. Color-coded by wait duration.
 */
export default function PersonTable({ tracks, formatWaitTime }) {
  // Filter to only people in a queue, sort by queue index then position
  const queuedPeople = (tracks || [])
    .filter(t => t.in_queue && t.wait_time?.elapsed > 0)
    .sort((a, b) => {
      if (a.queue_index !== b.queue_index) return a.queue_index - b.queue_index;
      return (a.wait_time?.position || 99) - (b.wait_time?.position || 99);
    });

  const getWaitColor = (seconds) => {
    if (seconds > 600) return 'var(--accent-danger)';      // > 10 min
    if (seconds > 300) return 'var(--accent-warning)';      // > 5 min
    if (seconds > 60)  return 'var(--accent-primary)';      // > 1 min
    return 'var(--text-muted)';
  };

  const fmt = (seconds) => {
    if (formatWaitTime) return formatWaitTime(seconds);
    if (!seconds || seconds <= 0) return '0s';
    const min = Math.floor(seconds / 60);
    const sec = Math.floor(seconds % 60);
    if (min > 0) return `${min}m ${sec}s`;
    return `${sec}s`;
  };

  if (queuedPeople.length === 0) {
    return (
      <div className="empty-state" style={{ padding: '20px' }}>
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ opacity: 0.3, marginBottom: '6px' }}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
        </svg>
        <p style={{ fontSize: '0.8rem' }}>No one in queue yet</p>
      </div>
    );
  }

  return (
    <div style={{ maxHeight: '280px', overflowY: 'auto' }}>
      <table style={{
        width: '100%',
        borderCollapse: 'collapse',
        fontSize: '0.8rem',
      }}>
        <thead>
          <tr style={{
            borderBottom: '1px solid var(--border-subtle)',
            position: 'sticky',
            top: 0,
            background: 'var(--bg-card)',
            zIndex: 1,
          }}>
            <th style={{ padding: '8px 10px', textAlign: 'left', fontWeight: 600, color: 'var(--text-muted)', fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Person</th>
            <th style={{ padding: '8px 10px', textAlign: 'center', fontWeight: 600, color: 'var(--text-muted)', fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Pos</th>
            <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 600, color: 'var(--text-muted)', fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Wait Time</th>
            <th style={{ padding: '8px 10px', textAlign: 'right', fontWeight: 600, color: 'var(--text-muted)', fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>ETA</th>
            <th style={{ padding: '8px 10px', textAlign: 'center', fontWeight: 600, color: 'var(--text-muted)', fontSize: '0.7rem', textTransform: 'uppercase', letterSpacing: '0.05em' }}>Queue</th>
          </tr>
        </thead>
        <tbody>
          {queuedPeople.map((track) => {
            const elapsed = track.wait_time?.elapsed || 0;
            const remaining = track.wait_time?.predicted_remaining || 0;
            const position = track.wait_time?.position || '—';
            const queueIdx = track.queue_index >= 0 ? track.queue_index + 1 : '—';

            return (
              <tr key={track.id} style={{
                borderBottom: '1px solid var(--border-subtle)',
                transition: 'background 0.15s ease',
              }}
              onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-secondary)'}
              onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
              >
                <td style={{ padding: '8px 10px' }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
                    <span style={{
                      width: '24px', height: '24px', borderRadius: '50%',
                      background: track.color || 'var(--accent-primary)',
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                      fontSize: '0.65rem', fontWeight: 700, color: '#fff',
                      flexShrink: 0,
                    }}>
                      {track.id}
                    </span>
                    <span style={{ fontWeight: 500, color: 'var(--text-primary)' }}>
                      Person #{track.id}
                    </span>
                  </div>
                </td>
                <td style={{ padding: '8px 10px', textAlign: 'center', fontWeight: 600, color: 'var(--text-primary)' }}>
                  {position}
                </td>
                <td style={{
                  padding: '8px 10px', textAlign: 'right',
                  fontWeight: 600, color: getWaitColor(elapsed),
                  fontVariantNumeric: 'tabular-nums',
                }}>
                  {fmt(elapsed)}
                </td>
                <td style={{
                  padding: '8px 10px', textAlign: 'right',
                  fontSize: '0.75rem', color: 'var(--text-muted)',
                  fontVariantNumeric: 'tabular-nums',
                }}>
                  {remaining > 0 ? `~${fmt(remaining)}` : '—'}
                </td>
                <td style={{ padding: '8px 10px', textAlign: 'center' }}>
                  <span style={{
                    padding: '2px 8px', borderRadius: '100px',
                    background: 'var(--bg-secondary)',
                    border: '1px solid var(--border-subtle)',
                    fontSize: '0.7rem', fontWeight: 500,
                    color: 'var(--text-primary)',
                  }}>
                    Q{queueIdx}
                  </span>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
