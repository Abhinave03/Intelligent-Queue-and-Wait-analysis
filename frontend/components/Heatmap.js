import { useEffect, useRef } from 'react';

/**
 * Heatmap — Canvas-based crowd density visualization
 * Muted earthy tones for Claude Theme.
 */
export default function Heatmap({ data }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!data || data.length === 0) return;

    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');

    const rows = data.length;
    const cols = data[0]?.length || 0;
    if (cols === 0) return;

    const cellW = canvas.width / cols;
    const cellH = canvas.height / rows;

    ctx.clearRect(0, 0, canvas.width, canvas.height);

    for (let r = 0; r < rows; r++) {
      for (let c = 0; c < cols; c++) {
        const val = data[r][c] || 0;
        
        // Claude Theme Map: Cream -> Sage -> Ochre -> Terracotta
        let r_val, g_val, b_val;
        
        if (val < 0.33) {
          // Cream (#F3F1EB) to Sage (#517B5B)
          const t = val / 0.33;
          r_val = 243 - (243 - 81) * t;
          g_val = 241 - (241 - 123) * t;
          b_val = 235 - (235 - 91) * t;
        } else if (val < 0.66) {
          // Sage (#517B5B) to Ochre (#D8A05B)
          const t = (val - 0.33) / 0.33;
          r_val = 81 + (216 - 81) * t;
          g_val = 123 + (160 - 123) * t;
          b_val = 91 + (91 - 91) * t; // Both are 91
        } else {
          // Ochre (#D8A05B) to Terracotta (#D97757)
          const t = (val - 0.66) / 0.34;
          r_val = 216 + (217 - 216) * t;
          g_val = 160 - (160 - 119) * t;
          b_val = 91 - (91 - 87) * t;
        }

        const alpha = Math.min(0.9, val * 1.5 + 0.1);
        ctx.fillStyle = `rgba(${Math.floor(r_val)}, ${Math.floor(g_val)}, ${Math.floor(b_val)}, ${alpha})`;
        ctx.fillRect(c * cellW, r * cellH, cellW + 1, cellH + 1);
      }
    }
  }, [data]);

  if (!data || data.length === 0) {
    return (
      <div className="empty-state" style={{ padding: '30px 20px' }}>
        <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" style={{ opacity: 0.3, marginBottom: '8px' }}>
          <path strokeLinecap="round" strokeLinejoin="round" d="M4 6h16M4 12h16m-7 6h7" />
        </svg>
        <p style={{ fontSize: '0.8rem' }}>Heatmap will appear after tracking data accumulates</p>
      </div>
    );
  }

  return (
    <canvas
      ref={canvasRef}
      width={600}
      height={400}
      style={{
        width: '100%',
        height: '200px',
        borderRadius: 'var(--radius-md)',
        objectFit: 'cover',
      }}
    />
  );
}
