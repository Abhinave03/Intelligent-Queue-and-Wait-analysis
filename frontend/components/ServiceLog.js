/**
 * ServiceLog — Counter Crossing / Service Event Feed
 * Shows a feed of people who have been served (left the queue),
 * with their wait duration and timestamp.
 */
export default function ServiceLog({ serviceEvents }) {
  const formatTime = (timestamp) => {
    if (!timestamp) return '';
    return new Date(timestamp * 1000).toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  };

  const formatDuration = (seconds) => {
    if (!seconds || seconds <= 0) return '0s';
    const min = Math.floor(seconds / 60);
    const sec = Math.floor(seconds % 60);
    if (min > 0) return `${min}m ${sec}s`;
    return `${sec}s`;
  };

  if (!serviceEvents || serviceEvents.length === 0) {
    return (
      <div className="empty-state" style={{ padding: '20px' }}>
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ opacity: 0.3, marginBottom: '6px' }}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-6 9l2 2 4-4" />
        </svg>
        <p style={{ fontSize: '0.8rem' }}>No service events yet</p>
        <p style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
          Events appear when people cross the service line
        </p>
      </div>
    );
  }

  return (
    <div style={{ maxHeight: '280px', overflowY: 'auto', paddingRight: '4px' }}>
      {[...serviceEvents].reverse().map((event, idx) => (
        <div key={idx} style={{
          display: 'flex',
          alignItems: 'center',
          gap: '10px',
          padding: '8px 12px',
          borderBottom: '1px solid var(--border-subtle)',
          transition: 'background 0.15s ease',
        }}
        onMouseEnter={(e) => e.currentTarget.style.background = 'var(--bg-secondary)'}
        onMouseLeave={(e) => e.currentTarget.style.background = 'transparent'}
        >
          {/* Checkmark icon */}
          <div style={{
            width: '26px', height: '26px', borderRadius: '50%',
            background: 'rgba(81, 123, 91, 0.12)',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            flexShrink: 0,
          }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="rgba(81, 123, 91, 1)" strokeWidth="2.5">
              <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
            </svg>
          </div>

          {/* Info */}
          <div style={{ flex: 1, minWidth: 0 }}>
            <p style={{
              fontWeight: 600, fontSize: '0.8rem',
              color: 'var(--text-primary)',
              marginBottom: '2px',
            }}>
              Person #{event.person_id} served
            </p>
            <p style={{ fontSize: '0.7rem', color: 'var(--text-muted)' }}>
              Waited {formatDuration(event.wait_duration)}
            </p>
          </div>

          {/* Timestamp */}
          <span style={{
            fontSize: '0.65rem', color: 'var(--text-muted)',
            flexShrink: 0, fontVariantNumeric: 'tabular-nums',
          }}>
            {formatTime(event.timestamp)}
          </span>
        </div>
      ))}
    </div>
  );
}
