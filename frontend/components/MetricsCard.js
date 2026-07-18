/**
 * MetricsCard — Claude Theme
 * Clean, bordered card with top accent line, elegant typography.
 */
export default function MetricsCard({ title, value, unit, color, subtitle }) {
  // Map our old colors to new theme accents
  const colorClass = color || 'primary';
  
  return (
    <div className={`metric-card ${colorClass} animate-in`}>
      <p className="metric-label">{title}</p>
      <p className="metric-value">
        {value}
        {unit && <span className="metric-unit">{unit}</span>}
      </p>
      {subtitle && (
        <p style={{ fontSize: '0.75rem', color: 'var(--text-muted)', marginTop: '4px' }}>
          {subtitle}
        </p>
      )}
    </div>
  );
}
