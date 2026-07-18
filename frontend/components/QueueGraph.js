import {
  AreaChart, Area, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, ReferenceLine
} from 'recharts';

/**
 * QueueGraph — Real-time line chart for queue length & wait time
 * Uses Recharts with Claude theme styling (light mode, earthy colors).
 */
export default function QueueGraph({ data, dataKey, label, color, warningThreshold }) {
  const chartColor = color || 'var(--accent-primary)';

  const CustomTooltip = ({ active, payload }) => {
    if (!active || !payload || !payload.length) return null;
    const d = payload[0].payload;
    return (
      <div style={{
        background: '#FFFFFF',
        border: '1px solid var(--border-subtle)',
        borderRadius: '6px',
        padding: '10px 14px',
        fontSize: '0.8rem',
        color: 'var(--text-primary)',
        boxShadow: 'var(--shadow-card)',
      }}>
        <p style={{ color: 'var(--text-muted)', marginBottom: '4px', fontSize: '0.7rem' }}>
          {d.timestamp ? new Date(d.timestamp * 1000).toLocaleTimeString() : ''}
        </p>
        <p style={{ fontWeight: 600, color: chartColor }}>
          {payload[0].value} {label || ''}
        </p>
      </div>
    );
  };

  return (
    <div style={{ width: '100%', height: 200 }}>
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data || []}>
          <defs>
            <linearGradient id={`gradient-${dataKey}`} x1="0" y1="0" x2="0" y2="1">
              <stop offset="5%" stopColor={chartColor} stopOpacity={0.15} />
              <stop offset="95%" stopColor={chartColor} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid
            strokeDasharray="3 3"
            stroke="var(--border-subtle)"
            vertical={false}
          />
          <XAxis
            dataKey="timestamp"
            type="number"
            domain={['dataMin', 'dataMax']}
            tickFormatter={(val) =>
              val ? new Date(val * 1000).toLocaleTimeString('en-US', {
                minute: '2-digit',
                second: '2-digit',
              }) : ''
            }
            stroke="var(--text-muted)"
            tick={{ fontSize: 10, fill: 'var(--text-muted)' }}
            axisLine={{ stroke: 'var(--border-subtle)' }}
          />
          <YAxis
            dataKey={dataKey || 'queue_length'}
            stroke="var(--text-muted)"
            tick={{ fontSize: 10, fill: 'var(--text-muted)' }}
            axisLine={{ stroke: 'var(--border-subtle)' }}
            domain={[0, 'auto']}
            width={35}
          />
          <Tooltip content={<CustomTooltip />} />
          {warningThreshold && (
            <ReferenceLine
              y={warningThreshold}
              stroke="var(--accent-warning)"
              strokeDasharray="5 5"
              strokeWidth={1}
            />
          )}
          <Area
            type="monotone"
            dataKey={dataKey || 'queue_length'}
            stroke={chartColor}
            strokeWidth={2}
            fill={`url(#gradient-${dataKey})`}
            dot={false}
            activeDot={{
              r: 4,
              fill: chartColor,
              stroke: '#FFF',
              strokeWidth: 2,
            }}
          />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
