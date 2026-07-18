/**
 * AlertFeed — Smart alert notifications with severity levels
 * Shows timestamps, messages, and recommended actions
 */
export default function AlertFeed({ alerts }) {
  const formatTime = (timestamp) => {
    if (!timestamp) return '';
    return new Date(timestamp * 1000).toLocaleTimeString('en-US', {
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    });
  };

  if (!alerts || alerts.length === 0) {
    return (
      <div className="empty-state">
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ opacity: 0.3, marginBottom: '8px' }}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M9 12l2 2 4-4m6 2a9 9 0 11-18 0 9 9 0 0118 0z" />
        </svg>
        <p style={{ fontSize: '0.875rem' }}>No alerts</p>
        <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
          Queue is running smoothly
        </p>
      </div>
    );
  }

  return (
    <div style={{ maxHeight: '280px', overflowY: 'auto', paddingRight: '4px' }}>
      {[...alerts].reverse().map((alert, idx) => (
        <div key={idx} className={`alert-item ${alert.severity || 'info'}`}>
          <div style={{ display: 'flex', alignItems: 'flex-start', gap: '10px' }}>
            <div style={{ flex: 1, minWidth: 0 }}>
              <p style={{
                fontWeight: 600,
                fontSize: '0.8rem',
                color: 'var(--text-primary)',
                marginBottom: '3px',
              }}>
                {alert.message}
              </p>
              <div style={{
                display: 'flex',
                justifyContent: 'space-between',
                alignItems: 'center',
                gap: '8px',
              }}>
                <p style={{
                  fontSize: '0.7rem',
                  color: 'var(--text-muted)',
                }}>
                  {formatTime(alert.timestamp)}
                </p>
                {alert.action && (
                  <p style={{
                    fontSize: '0.7rem',
                    color: alert.severity === 'critical' ? 'var(--accent-danger)' : 'var(--accent-warning)',
                    fontWeight: 500,
                  }}>
                    → {alert.action}
                  </p>
                )}
              </div>
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}
