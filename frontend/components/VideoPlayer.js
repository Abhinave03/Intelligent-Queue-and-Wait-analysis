import { useEffect, useRef } from 'react';

/**
 * VideoPlayer — HLS/MP4 video with Canvas overlay
 * Claude Theme: Earthy, muted colors. No emojis.
 */
export default function VideoPlayer({ videoUrl, tracks, queues, canvasRef, frameCache, fps = 30, onFrameChange }) {
  const videoRef = useRef(null);
  const animFrameRef = useRef(null);

  // ─── Video Loader Effect (runs only on videoUrl change) ───
  useEffect(() => {
    const video = videoRef.current;
    if (!video || !videoUrl) return;

    video.src = videoUrl;
    video.load();
    video.play().catch((err) => {
      console.warn("Video autoplay blocked or failed:", err);
    }); 
  }, [videoUrl]);

  // ─── Drawing & Overlay Effect (runs on overlay/metadata updates) ───
  useEffect(() => {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const draw = () => {
      if (!video.paused && !video.ended && ctx) {
        const rect = video.getBoundingClientRect();
        const w = rect.width;
        const h = rect.height;
        const targetW = Math.round(w) + 'px';
        const targetH = Math.round(h) + 'px';

        if (canvas.style.width !== targetW || canvas.style.height !== targetH) {
          canvas.width = w * window.devicePixelRatio;
          canvas.height = h * window.devicePixelRatio;
          canvas.style.width = targetW;
          canvas.style.height = targetH;
        }

        ctx.resetTransform();
        ctx.scale(window.devicePixelRatio, window.devicePixelRatio);
        ctx.clearRect(0, 0, w, h);

        // ─── Retrieve frame data matching currentTime ────
        let activeTracks = tracks;
        let activeQueues = queues;

        if (frameCache && Object.keys(frameCache).length > 0) {
          const currentFrame = Math.round(video.currentTime * fps);
          if (frameCache[currentFrame] && frameCache[currentFrame].tracks?.length > 0) {
            activeTracks = frameCache[currentFrame].tracks;
            activeQueues = frameCache[currentFrame].queues || activeQueues;
          } else {
            // Find the closest cached frame
            const frames = Object.keys(frameCache).map(Number).sort((a, b) => a - b);
            let bestFrame = null;
            let bestDist = Infinity;

            for (let i = frames.length - 1; i >= 0; i--) {
              const dist = Math.abs(frames[i] - currentFrame);
              if (dist < bestDist) {
                bestDist = dist;
                bestFrame = frames[i];
              }
              if (frames[i] < currentFrame && dist > bestDist) break;
            }

            if (bestFrame !== null && frameCache[bestFrame]) {
              const cTracks = frameCache[bestFrame].tracks;
              const cQueues = frameCache[bestFrame].queues;
              if (cTracks && cTracks.length > 0) activeTracks = cTracks;
              if (cQueues && cQueues.length > 0) activeQueues = cQueues;
            }
          }
        }

        // Fallback to WebSocket tracks if activeTracks is empty
        if ((!activeTracks || activeTracks.length === 0) && tracks && tracks.length > 0) {
          activeTracks = tracks;
        }
        if ((!activeQueues || activeQueues.length === 0) && queues && queues.length > 0) {
          activeQueues = queues;
        }

        // ─── Draw Queue Polygons ─────────────────────────
        if (activeQueues && activeQueues.length > 0) {
          // Claude Theme colors: Terracotta, Sage, Ochre, Muted Blue
          const queueColors = [
            'rgba(217, 119, 87, 0.8)',   // Terracotta
            'rgba(81, 123, 91, 0.8)',    // Sage
            'rgba(216, 160, 91, 0.8)',   // Ochre
            'rgba(91, 123, 216, 0.8)',   // Muted Blue
          ];
          const queueFills = [
            'rgba(217, 119, 87, 0.1)',
            'rgba(81, 123, 91, 0.1)',
            'rgba(216, 160, 91, 0.1)',
            'rgba(91, 123, 216, 0.1)',
          ];

          activeQueues.forEach((queue, qi) => {
            const polygon = queue.polygon;
            if (!polygon || polygon.length < 3) return;

            const color = queueColors[qi % queueColors.length];
            const fill = queueFills[qi % queueFills.length];

            // Draw filled polygon
            ctx.beginPath();
            ctx.moveTo(polygon[0][0] * w, polygon[0][1] * h);
            for (let i = 1; i < polygon.length; i++) {
              ctx.lineTo(polygon[i][0] * w, polygon[i][1] * h);
            }
            ctx.closePath();
            ctx.fillStyle = fill;
            ctx.fill();
            ctx.strokeStyle = color;
            ctx.lineWidth = 1.5;
            ctx.setLineDash([4, 4]);
            ctx.stroke();
            ctx.setLineDash([]);

            // Queue label
            const cx = queue.center[0] * w;
            const cy = queue.center[1] * h;
            const label = `Queue ${qi + 1} · ${queue.person_count}`;
            
            ctx.font = '500 11px Inter, sans-serif';
            const textWidth = ctx.measureText(label).width;
            
            ctx.fillStyle = 'rgba(255, 255, 255, 0.9)';
            ctx.beginPath();
            ctx.roundRect(cx - textWidth / 2 - 8, cy - 18, textWidth + 16, 22, 4);
            ctx.fill();
            ctx.strokeStyle = 'rgba(0,0,0,0.1)';
            ctx.stroke();
            
            ctx.fillStyle = color.replace('0.8', '1');
            ctx.textAlign = 'center';
            ctx.fillText(label, cx, cy - 3);
          });

          // Draw service line
          if (activeQueues[0]?.polygon?.length > 0) {
            const poly = activeQueues[0].polygon;
            const bottomY = Math.max(...poly.map(p => p[1])) * h;

            ctx.strokeStyle = 'rgba(81, 123, 91, 0.6)'; // Sage
            ctx.lineWidth = 1.5;
            ctx.setLineDash([4, 4]);
            ctx.beginPath();
            ctx.moveTo(0, bottomY);
            ctx.lineTo(w, bottomY);
            ctx.stroke();
            ctx.setLineDash([]);

            ctx.font = '500 10px Inter, sans-serif';
            ctx.fillStyle = 'rgba(81, 123, 91, 0.9)';
            ctx.textAlign = 'right';
            ctx.fillText('SERVICE LINE', w - 10, bottomY - 5);
          }
        }

        // ─── Draw Bounding Boxes & Labels (overhead-optimized) ─
        if (activeTracks && activeTracks.length > 0) {
          // Sort by display ID for consistent rendering order
          const sortedTracks = [...activeTracks].sort((a, b) => a.id - b.id);

          sortedTracks.forEach(track => {
            const [x1, y1, x2, y2] = track.bbox;
            const bx = x1 * w;
            const by = y1 * h;
            const bw = (x2 - x1) * w;
            const bh = (y2 - y1) * h;

            // Centroid (center of bbox — aligns with head from overhead)
            const cx = bx + bw / 2;
            const cy = by + bh / 2;

            const color = track.in_queue ? 'rgba(217, 119, 87, 0.9)' : 'rgba(148, 163, 184, 0.5)';
            const inQueue = track.in_queue;
            const waitTime = track.wait_time?.elapsed || 0;
            const predictedWait = track.wait_time?.predicted_remaining || 0;

            // Bounding box (thinner for overhead — less visual clutter)
            ctx.strokeStyle = color;
            ctx.lineWidth = inQueue ? 1.5 : 0.8;
            ctx.strokeRect(bx, by, bw, bh);

            // Corner accents (minimalist)
            if (inQueue) {
              const cornerLen = Math.min(8, bw * 0.2, bh * 0.2);
              ctx.strokeStyle = color.replace('0.9', '1');
              ctx.lineWidth = 2;

              ctx.beginPath(); ctx.moveTo(bx, by + cornerLen); ctx.lineTo(bx, by); ctx.lineTo(bx + cornerLen, by); ctx.stroke();
              ctx.beginPath(); ctx.moveTo(bx + bw - cornerLen, by); ctx.lineTo(bx + bw, by); ctx.lineTo(bx + bw, by + cornerLen); ctx.stroke();
              ctx.beginPath(); ctx.moveTo(bx, by + bh - cornerLen); ctx.lineTo(bx, by + bh); ctx.lineTo(bx + cornerLen, by + bh); ctx.stroke();
              ctx.beginPath(); ctx.moveTo(bx + bw - cornerLen, by + bh); ctx.lineTo(bx + bw, by + bh); ctx.lineTo(bx + bw, by + bh - cornerLen); ctx.stroke();
            }

            // ── Centroid dot (ideal for overhead views) ──
            ctx.beginPath();
            ctx.arc(cx, cy, inQueue ? 4 : 3, 0, Math.PI * 2);
            ctx.fillStyle = color.replace('0.9', '1').replace('0.5', '0.8');
            ctx.fill();
            ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
            ctx.lineWidth = 1.2;
            ctx.stroke();

            // ── ID Label (positioned near centroid for overhead cam) ──
            const idLabel = `#${track.id}`;
            ctx.font = '600 10px Inter, sans-serif';
            const idWidth = ctx.measureText(idLabel).width;

            // Place label to the upper-right of centroid
            const labelX = cx + 6;
            const labelY = cy - 6;

            ctx.fillStyle = inQueue ? 'rgba(255, 255, 255, 0.95)' : 'rgba(240, 240, 240, 0.8)';
            ctx.beginPath();
            ctx.roundRect(labelX - 2, labelY - 13, idWidth + 8, 16, 3);
            ctx.fill();
            ctx.strokeStyle = 'rgba(0,0,0,0.08)';
            ctx.stroke();

            ctx.fillStyle = inQueue ? 'rgba(217, 119, 87, 1)' : 'rgba(100, 100, 100, 1)';
            ctx.textAlign = 'left';
            ctx.fillText(idLabel, labelX + 2, labelY);

            // ── Queue position badge (small circle with position number) ──
            if (inQueue && track.wait_time?.position > 0) {
              const pos = track.wait_time.position;
              const badgeR = 8;
              const badgeX = bx + bw + 2;
              const badgeY = by - 2;

              ctx.beginPath();
              ctx.arc(badgeX, badgeY, badgeR, 0, Math.PI * 2);
              ctx.fillStyle = 'rgba(81, 123, 91, 0.95)';
              ctx.fill();
              ctx.strokeStyle = 'rgba(255, 255, 255, 0.9)';
              ctx.lineWidth = 1;
              ctx.stroke();

              ctx.fillStyle = '#fff';
              ctx.font = '700 8px Inter, sans-serif';
              ctx.textAlign = 'center';
              ctx.textBaseline = 'middle';
              ctx.fillText(String(pos), badgeX, badgeY);
              ctx.textBaseline = 'alphabetic';
            }

            // Wait time label — show actual elapsed waiting time
            if (waitTime > 0) {
              const waitMin = Math.floor(waitTime / 60);
              const waitSec = Math.floor(waitTime % 60);
              const waitLabel = waitMin > 0 ? `${waitMin}m ${waitSec}s` : `${waitSec}s`;

              const fullLabel = `WAITING: ${waitLabel}`;
              ctx.font = '600 9px Inter, sans-serif';
              const wWidth = ctx.measureText(fullLabel).width;

              // Background pill
              ctx.fillStyle = 'rgba(255, 255, 255, 0.95)';
              ctx.beginPath();
              ctx.roundRect(bx, by + bh + 4, wWidth + 12, 17, 4);
              ctx.fill();
              ctx.strokeStyle = 'rgba(81, 123, 91, 0.3)';
              ctx.lineWidth = 1;
              ctx.stroke();

              // Color code: green < 2min, amber 2-5min, red > 5min
              if (waitTime > 300) {
                ctx.fillStyle = 'rgba(220, 53, 69, 1)'; // Red
              } else if (waitTime > 120) {
                ctx.fillStyle = 'rgba(216, 160, 91, 1)'; // Amber
              } else {
                ctx.fillStyle = 'rgba(81, 123, 91, 1)'; // Sage green
              }
              ctx.textAlign = 'left';
              ctx.fillText(fullLabel, bx + 6, by + bh + 16);
            }
          });
        }

        // ─── Queue Count Badge (prominent) ──────────────
        if (activeTracks && activeTracks.length > 0) {
          const queueCount = activeTracks.filter(t => t.in_queue).length;
          const totalCount = activeTracks.length;
          const badgeLine1 = `PEOPLE IN QUEUE: ${queueCount}`;
          const badgeLine2 = `Total Detected: ${totalCount}`;

          ctx.font = '700 12px Inter, sans-serif';
          const line1W = ctx.measureText(badgeLine1).width;
          ctx.font = '500 10px Inter, sans-serif';
          const line2W = ctx.measureText(badgeLine2).width;
          const badgeW = Math.max(line1W, line2W);

          // Badge background
          ctx.fillStyle = 'rgba(0, 0, 0, 0.75)';
          ctx.beginPath();
          ctx.roundRect(8, 8, badgeW + 24, 42, 6);
          ctx.fill();
          ctx.strokeStyle = 'rgba(217, 119, 87, 0.6)';
          ctx.lineWidth = 1.5;
          ctx.stroke();

          // Line 1: People in Queue
          ctx.font = '700 12px Inter, sans-serif';
          ctx.fillStyle = 'rgba(255, 255, 255, 1)';
          ctx.textAlign = 'left';
          ctx.fillText(badgeLine1, 20, 26);

          // Line 2: Total detected
          ctx.font = '500 10px Inter, sans-serif';
          ctx.fillStyle = 'rgba(200, 200, 200, 0.8)';
          ctx.fillText(badgeLine2, 20, 42);
        }
      }

      animFrameRef.current = requestAnimationFrame(draw);
    };

    video.addEventListener('play', draw);
    if (!video.paused) draw();

    return () => {
      cancelAnimationFrame(animFrameRef.current);
      video.removeEventListener('play', draw);
    };
  }, [tracks, queues, frameCache, fps]);

  const handleTimeUpdate = () => {
    const video = videoRef.current;
    if (!video || !onFrameChange || !frameCache || Object.keys(frameCache).length === 0) return;

    const currentFrame = Math.round(video.currentTime * fps);
    let frameData = frameCache[currentFrame];
    if (!frameData || !frameData.tracks || frameData.tracks.length === 0) {
      const frames = Object.keys(frameCache).map(Number).sort((a, b) => a - b);
      const closestFrame = frames.slice().reverse().find(f => f <= currentFrame && frameCache[f]?.tracks?.length > 0);
      if (closestFrame) {
        frameData = frameCache[closestFrame];
      }
    }

    if (frameData && frameData.tracks && frameData.tracks.length > 0) {
      onFrameChange(frameData);
    }
  };

  return (
    <div className="video-container">
      <video
        ref={videoRef}
        controls
        muted
        playsInline
        onTimeUpdate={handleTimeUpdate}
        style={{ width: '100%', display: 'block' }}
      />
      <canvas
        ref={canvasRef}
        style={{
          position: 'absolute',
          top: 0,
          left: 0,
          width: '100%',
          height: '100%',
          pointerEvents: 'none',
        }}
      />
    </div>
  );
}
