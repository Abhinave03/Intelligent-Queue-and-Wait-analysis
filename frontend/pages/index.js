import { useState, useEffect, useRef, useCallback } from 'react';
import Head from 'next/head';
import VideoPlayer from '../components/VideoPlayer';
import MetricsCard from '../components/MetricsCard';
import QueueGraph from '../components/QueueGraph';
import AlertFeed from '../components/AlertFeed';
import Heatmap from '../components/Heatmap';
import PersonTable from '../components/PersonTable';
import ServiceLog from '../components/ServiceLog';
import { FallingPattern } from '../components/ui/falling-pattern';
import FileUpload05 from '@/components/ui/file-upload-1';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:8000';

/**
 * FlowSight Dashboard — Main Page
 * Claude Theme: Elegant, minimalist, no emojis.
 */
export default function Dashboard() {
  const [videoUrl, setVideoUrl] = useState('');
  const [sessionId, setSessionId] = useState('');
  const [tracks, setTracks] = useState([]);
  const [queues, setQueues] = useState([]);
  const [metrics, setMetrics] = useState({});
  const [alerts, setAlerts] = useState([]);
  const [graphData, setGraphData] = useState([]);
  const [heatmapData, setHeatmapData] = useState(null);
  const [serviceEvents, setServiceEvents] = useState([]);
  const [status, setStatus] = useState('idle');
  const [statusMessage, setStatusMessage] = useState('');
  const [calibrationStatus, setCalibrationStatus] = useState('');
  const [progress, setProgress] = useState(0);
  const [isDragging, setIsDragging] = useState(false);
  const [loadingStep, setLoadingStep] = useState(0);

  // Synced states for playback
  const [fps, setFps] = useState(30);
  const [activeTracks, setActiveTracks] = useState([]);
  const [activeQueues, setActiveQueues] = useState([]);
  const [activeMetrics, setActiveMetrics] = useState({});

  // Dynamic calibration parameters
  const [eps, setEps] = useState(0.08);
  const [minSamples, setMinSamples] = useState(3);
  const [velocityThreshold, setVelocityThreshold] = useState(0.015);
  const [showSettings, setShowSettings] = useState(false);

  const canvasRef = useRef(null);
  const wsRef = useRef(null);
  const fileInputRef = useRef(null);
  const frameCacheRef = useRef({});

  const loadingSteps = [
    'Uploading asset...',
    'Initializing AI Inference Engine...',
    'Loading YOLO11x + BoT-SORT...',
    'Calibrating Queue Trajectory Clusters...',
    'Starting real-time analysis...',
  ];

  const handleUpload = useCallback(async (file) => {
    if (!file) return;

    setStatus('uploading');
    setLoadingStep(0);
    setStatusMessage('Uploading asset...');

    // Reset all tracking states & cache
    frameCacheRef.current = {};
    setTracks([]);
    setQueues([]);
    setMetrics({});
    setActiveTracks([]);
    setActiveQueues([]);
    setActiveMetrics({});
    setAlerts([]);
    setGraphData([]);
    setHeatmapData(null);
    setServiceEvents([]);

    const stepInterval = setInterval(() => {
      setLoadingStep(prev => {
        if (prev < loadingSteps.length - 1) return prev + 1;
        clearInterval(stepInterval);
        return prev;
      });
    }, 1500);

    const formData = new FormData();
    formData.append('file', file);

    try {
      const res = await fetch(`${API_URL}/api/ingest`, {
        method: 'POST',
        body: formData,
      });

      if (!res.ok) {
        const err = await res.json();
        throw new Error(err.error || 'Upload failed');
      }

      const data = await res.json();
      setVideoUrl(`${API_URL}${data.video_url}`);
      setSessionId(data.session_id);
      setStatus('processing');
      setStatusMessage('Processing...');
      connectWebSocket(data.session_id);
    } catch (err) {
      console.error('Upload error:', err);
      setStatus('idle');
      setStatusMessage('');
      clearInterval(stepInterval);
      alert(`Upload failed: ${err.message}`);
    }
  }, []);

  const connectWebSocket = useCallback((sid) => {
    if (wsRef.current) wsRef.current.close();
    const ws = new WebSocket(`${API_URL.replace('http', 'ws')}/ws/${sid}`);
    wsRef.current = ws;

    ws.onmessage = (event) => {
      try {
        const data = JSON.parse(event.data);
        if (data.status) {
          setStatus(data.status);
          setStatusMessage(data.status_message || '');
          setCalibrationStatus(data.calibration_status || '');
        }
        if (data.progress !== undefined) setProgress(data.progress);
        if (data.fps !== undefined) setFps(data.fps);

        // Cache frame-specific data
        if (data.frame !== undefined) {
          frameCacheRef.current[data.frame] = {
            tracks: data.tracks || [],
            queues: data.queues || [],
            metrics: data.metrics || {},
          };
        }

        if (data.tracks) setTracks(data.tracks);
        if (data.queues) setQueues(data.queues);
        if (data.metrics) setMetrics(data.metrics);
        if (data.new_alerts && data.new_alerts.length > 0) setAlerts(prev => [...prev, ...data.new_alerts]);
        if (data.history && data.history.length > 0) setGraphData(data.history);
        if (data.heatmap) setHeatmapData(data.heatmap);
        if (data.service_events) setServiceEvents(data.service_events);
      } catch (err) {
        console.error('WebSocket parse error:', err);
      }
    };
  }, []);

  useEffect(() => {
    return () => { if (wsRef.current) wsRef.current.close(); };
  }, []);

  const handleDragOver = (e) => { e.preventDefault(); setIsDragging(true); };
  const handleDragLeave = () => { setIsDragging(false); };
  const handleDrop = (e) => {
    e.preventDefault(); setIsDragging(false);
    const file = e.dataTransfer.files[0];
    if (file) handleUpload(file);
  };
  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (file) handleUpload(file);
  };

  const getStatusBadge = () => {
    switch (status) {
      case 'live':
        return <div className="status-badge live"><span className="pulse-dot"></span>LIVE</div>;
      case 'calibrating':
        return <div className="status-badge calibrating"><span className="pulse-dot"></span>CALIBRATING</div>;
      case 'processing':
      case 'uploading':
      case 'loading':
        return <div className="status-badge processing"><span className="pulse-dot"></span>{status.toUpperCase()}</div>;
      case 'completed':
        return <div className="status-badge live">COMPLETE</div>;
      default:
        return <div className="status-badge idle">READY</div>;
    }
  };

  const handleForceRecalibrate = async () => {
    if (!sessionId) return;
    try {
      await fetch(`${API_URL}/api/recalibrate/${sessionId}`, { 
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          eps: parseFloat(eps),
          min_samples: parseInt(minSamples),
          velocity_threshold: parseFloat(velocityThreshold),
        }),
      });

      // Clear frame cache on recalibration
      frameCacheRef.current = {};
      setActiveTracks([]);
      setActiveQueues([]);
      setActiveMetrics({});
    } catch (e) {
      console.error(e);
    }
  };

  const handleSimulateAlert = async () => {
    if (!sessionId) return;
    try {
      await fetch(`${API_URL}/api/simulate-alert/${sessionId}`, { method: 'POST' });
    } catch (e) {
      console.error(e);
    }
  };

  const handleExportCSV = () => {
    if (graphData.length === 0) {
      alert("No data to export yet.");
      return;
    }
    const headers = ['Timestamp', 'Queue Length', 'Avg Wait Time (s)', 'Service Rate (per min)', 'Health Score'];
    const rows = graphData.map(d => [
      new Date(d.timestamp * 1000).toISOString(),
      d.queue_length,
      d.avg_wait_time,
      d.service_rate,
      d.health_score
    ]);
    const csvContent = "data:text/csv;charset=utf-8," + headers.join(',') + "\n" + rows.map(e => e.join(",")).join("\n");
    const encodedUri = encodeURI(csvContent);
    const link = document.createElement("a");
    link.setAttribute("href", encodedUri);
    link.setAttribute("download", `queuex_analytics.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const formatWaitTime = (seconds) => {
    if (!seconds || seconds <= 0) return '0s';
    const min = Math.floor(seconds / 60);
    const sec = Math.floor(seconds % 60);
    if (min > 0) return `${min}m ${sec}s`;
    return `${sec}s`;
  };

  const handleFrameChange = useCallback((frameData) => {
    if (frameData.tracks) setActiveTracks(frameData.tracks);
    if (frameData.queues) setActiveQueues(frameData.queues);
    if (frameData.metrics) setActiveMetrics(frameData.metrics);
  }, []);

  // Use active (synced) state when playing back, fallback to websocket state if playing head has no data yet
  const displayMetrics = Object.keys(activeMetrics).length > 0 ? activeMetrics : metrics;
  const displayQueues = activeQueues.length > 0 ? activeQueues : queues;
  const displayTracks = activeTracks.length > 0 ? activeTracks : tracks;

  return (
    <>
      <Head>
        <title>QueueX — AI Queue Monitoring</title>
        <meta name="description" content="Real-time AI-powered queue monitoring and wait time analytics" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
      </Head>

      {/* Background Falling Pattern with steady speed */}
      <div style={{
        position: 'fixed',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 0,
        pointerEvents: 'none',
        opacity: 0.25,
      }}>
        <FallingPattern duration={120} density={1.2} color="rgba(255, 255, 255, 0.35)" backgroundColor="transparent" blurIntensity="0px" />
      </div>

      <header className="app-header">
        <div className="app-logo">
          <div>
            <h1>QueueX</h1>
            <p className="app-subtitle">AI-Powered Queue Intelligence</p>
          </div>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
          {calibrationStatus && status !== 'idle' && (
            <span style={{ fontSize: '0.75rem', color: 'var(--text-muted)' }}>
              {calibrationStatus}
            </span>
          )}
          {getStatusBadge()}
          <input ref={fileInputRef} type="file" accept="video/*" onChange={handleFileChange} style={{ display: 'none' }} />
          <button className="btn-primary" onClick={() => fileInputRef.current?.click()} disabled={status === 'uploading' || status === 'processing'}>
            {status === 'idle' || status === 'completed' ? 'Upload Video' : 'Processing...'}
          </button>
        </div>
      </header>
      <main style={{ position: 'relative', zIndex: 10 }}>
        {status === 'idle' && !videoUrl && (
          <div className="glass-card" style={{ maxWidth: '600px', margin: '60px auto', padding: '20px' }}>
            <FileUpload05 onUpload={handleUpload} status={status} />
          </div>
        )}

        {(status === 'uploading' || status === 'loading') && !videoUrl && (
          <div className="loading-sequence glass-card" style={{ margin: '80px auto', maxWidth: '500px' }}>
            <div className="loading-spinner"></div>
            <h3 style={{ fontSize: '1.25rem' }}>Initializing QueueX</h3>
            <ul className="loading-steps">
              {loadingSteps.map((step, i) => (
                <li key={i} className={`loading-step ${i < loadingStep ? 'done' : i === loadingStep ? 'active' : ''}`}>
                  {step}
                </li>
              ))}
            </ul>
          </div>
        )}

        {videoUrl && (
          <>
            <div className="dashboard-grid main">
              <div className="glass-card" style={{ padding: '20px' }}>
                <div className="section-header">
                  <h2>Live Queue Monitoring</h2>
                  {progress > 0 && progress < 100 && (
                    <span style={{ marginLeft: 'auto', fontSize: '0.875rem', color: 'var(--text-muted)' }}>
                      {progress.toFixed(0)}%
                    </span>
                  )}
                </div>
                <VideoPlayer 
                  videoUrl={videoUrl} 
                  tracks={tracks} 
                  queues={queues} 
                  canvasRef={canvasRef} 
                  frameCache={frameCacheRef.current} 
                  fps={fps} 
                  onFrameChange={handleFrameChange} 
                />
                {displayQueues.length > 0 && (
                  <div style={{ display: 'flex', gap: '12px', marginTop: '16px', flexWrap: 'wrap' }}>
                    {displayQueues.map((q, i) => (
                      <div key={i} style={{
                        padding: '6px 14px', borderRadius: '100px',
                        background: 'var(--bg-secondary)', border: '1px solid var(--border-subtle)',
                        fontSize: '0.75rem', color: 'var(--text-primary)', display: 'flex', alignItems: 'center', gap: '8px',
                      }}>
                        <span style={{ width: '6px', height: '6px', borderRadius: '50%', background: 'var(--accent-primary)', display: 'inline-block' }}></span>
                        Queue {i + 1}: {q.person_count} people · {q.movement_status || 'Tracking'}
                      </div>
                    ))}
                  </div>
                )}
                
                {/* Calibration & Controls Panel */}
                <div style={{
                  marginTop: '24px',
                  padding: '16px',
                  borderRadius: 'var(--radius-md)',
                  background: 'var(--bg-primary)',
                  border: '1px solid var(--border-subtle)',
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '12px' }}>
                    <h3 style={{ fontSize: '1rem', fontWeight: 500 }}>AI Calibration & Controls</h3>
                    <button 
                      onClick={() => setShowSettings(!showSettings)}
                      style={{
                        background: 'none', border: 'none', color: 'var(--accent-primary)',
                        cursor: 'pointer', fontSize: '0.75rem', fontWeight: 500
                      }}
                    >
                      {showSettings ? 'Hide Settings ▲' : 'Show Calibration Sliders ▼'}
                    </button>
                  </div>

                  {showSettings && (
                    <div style={{ 
                      display: 'grid', 
                      gridTemplateColumns: '1fr 1fr 1fr', 
                      gap: '16px', 
                      marginBottom: '16px',
                      paddingBottom: '16px',
                      borderBottom: '1px solid var(--border-subtle)'
                    }}>
                      <div>
                        <label style={{ fontSize: '0.75rem', display: 'block', marginBottom: '4px', fontWeight: 500 }}>
                          Cluster Proximity (Eps: {eps})
                        </label>
                        <input 
                          type="range" min="0.03" max="0.20" step="0.01" value={eps} 
                          onChange={(e) => setEps(parseFloat(e.target.value))}
                          style={{ width: '100%' }}
                        />
                        <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)' }}>Smaller = tighter queues</span>
                      </div>
                      <div>
                        <label style={{ fontSize: '0.75rem', display: 'block', marginBottom: '4px', fontWeight: 500 }}>
                          Min Cluster Size: {minSamples} people
                        </label>
                        <input 
                          type="range" min="2" max="8" step="1" value={minSamples} 
                          onChange={(e) => setMinSamples(parseInt(e.target.value))}
                          style={{ width: '100%' }}
                        />
                        <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)' }}>Min group to form a queue</span>
                      </div>
                      <div>
                        <label style={{ fontSize: '0.75rem', display: 'block', marginBottom: '4px', fontWeight: 500 }}>
                          Stationary Limit: {velocityThreshold}
                        </label>
                        <input 
                          type="range" min="0.005" max="0.040" step="0.005" value={velocityThreshold} 
                          onChange={(e) => setVelocityThreshold(parseFloat(e.target.value))}
                          style={{ width: '100%' }}
                        />
                        <span style={{ fontSize: '0.65rem', color: 'var(--text-muted)' }}>Lower = stricter filter</span>
                      </div>
                    </div>
                  )}

                  <div style={{ display: 'flex', gap: '12px', flexWrap: 'wrap' }}>
                    <button 
                      onClick={handleForceRecalibrate}
                      style={{
                        padding: '6px 12px', fontSize: '0.75rem', fontWeight: 500,
                        background: 'var(--text-primary)', border: '1px solid transparent',
                        borderRadius: 'var(--radius-sm)', cursor: 'pointer', color: '#fff'
                      }}
                    >
                      ⟳ Recalibrate AI Parameters
                    </button>
                    <button 
                      onClick={handleSimulateAlert}
                      style={{
                        padding: '6px 12px', fontSize: '0.75rem', fontWeight: 500,
                        background: 'var(--bg-card)', border: '1px solid var(--border-focus)',
                        borderRadius: 'var(--radius-sm)', cursor: 'pointer', color: 'var(--accent-danger)'
                      }}
                    >
                      ⚠ Simulate Rush Hour
                    </button>
                    <button 
                      onClick={handleExportCSV}
                      style={{
                        padding: '6px 12px', fontSize: '0.75rem', fontWeight: 500,
                        background: 'var(--bg-card)', border: '1px solid var(--border-focus)',
                        borderRadius: 'var(--radius-sm)', cursor: 'pointer', color: 'var(--accent-info)'
                      }}
                    >
                      ↓ Export Analytics (CSV)
                    </button>
                  </div>
                </div>
              </div>

              <div className="metrics-grid stagger">
                <MetricsCard title="Queue Length" value={displayMetrics.queue_length || 0} unit="people" color="primary" subtitle={displayQueues.length > 1 ? `${displayQueues.length} queues detected` : undefined} />
                <MetricsCard title="Avg Wait Time" value={formatWaitTime(displayMetrics.avg_wait_time)} color="warning" subtitle={displayMetrics.is_calibrated ? "Predictive (Little's Law)" : "Calibrating..."} />
                <MetricsCard title="Longest Wait" value={formatWaitTime(displayMetrics.max_wait_time)} color={displayMetrics.max_wait_time > 600 ? 'danger' : 'warning'} />
                <MetricsCard title="Service Rate" value={displayMetrics.service_rate_per_min || '—'} unit="/min" color="secondary" subtitle={displayMetrics.avg_service_time > 0 ? `${formatWaitTime(displayMetrics.avg_service_time)} per customer` : undefined} />
                <MetricsCard title="Customers Served" value={displayMetrics.total_served || 0} color="info" />
                <MetricsCard 
                  title="Queue Speed" 
                  value={displayMetrics.queue_speed_label || 'Measuring...'} 
                  color="secondary" 
                  subtitle={
                    displayQueues.length > 0 
                      ? `${displayQueues.reduce((sum, q) => sum + (q.moving_count || 0), 0)} moving · ${displayQueues.reduce((sum, q) => sum + (q.stationary_count || 0), 0)} stationary`
                      : undefined
                  } 
                />

                <div className="metric-card info animate-in">
                  <p className="metric-label">Queue Health</p>
                  <p className="metric-value">
                    {displayMetrics.health_score?.toFixed(0) || '—'}
                    <span className="metric-unit">/100</span>
                  </p>
                  <div style={{ marginTop: '12px' }}>
                    <div className="health-gauge">
                      <div className="health-fill" style={{ width: `${displayMetrics.health_score || 0}%`, background: 'var(--accent-info)' }} />
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginTop: '8px', fontSize: '0.75rem' }}>
                      <span style={{ color: 'var(--text-primary)', fontWeight: 500 }}>{displayMetrics.status || 'Analyzing'}</span>
                      <span style={{ color: 'var(--text-muted)' }}>{displayTracks.length} tracked</span>
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* Person Tracking Table */}
            {displayTracks.some(t => t.in_queue) && (
              <div className="dashboard-grid bottom" style={{ gridTemplateColumns: '1fr' }}>
                <div className="glass-card" style={{ padding: '20px' }}>
                  <div className="section-header">
                    <h2>Person Tracking</h2>
                    <span style={{
                      marginLeft: 'auto', padding: '2px 8px', borderRadius: '100px',
                      background: 'var(--bg-secondary)', border: '1px solid var(--border-subtle)',
                      fontSize: '0.75rem', fontWeight: 500, color: 'var(--text-primary)',
                    }}>
                      {displayTracks.filter(t => t.in_queue).length} in queue
                    </span>
                  </div>
                  <PersonTable tracks={displayTracks} formatWaitTime={formatWaitTime} />
                </div>
              </div>
            )}

            <div className="dashboard-grid bottom">
              <div className="glass-card" style={{ padding: '20px' }}>
                <div className="section-header"><h2>Queue Length Over Time</h2></div>
                {graphData.length > 2 ? (
                  <QueueGraph data={graphData} dataKey="queue_length" label="people" color="var(--accent-primary)" warningThreshold={10} />
                ) : (
                  <div className="empty-state">
                    <p style={{ fontSize: '0.875rem' }}>Graph will appear as data accumulates...</p>
                  </div>
                )}
              </div>

              <div className="glass-card" style={{ padding: '20px' }}>
                <div className="section-header">
                  <h2>Smart Alerts</h2>
                  {alerts.length > 0 && (
                    <span style={{
                      marginLeft: 'auto', padding: '2px 8px', borderRadius: '100px',
                      background: 'var(--accent-danger-light)', color: 'var(--accent-danger)',
                      fontSize: '0.75rem', fontWeight: 500,
                    }}>
                      {alerts.length}
                    </span>
                  )}
                </div>
                <AlertFeed alerts={alerts} />
              </div>
            </div>

            <div className="dashboard-grid bottom">
              <div className="glass-card" style={{ padding: '20px' }}>
                <div className="section-header"><h2>Average Wait Time</h2></div>
                {graphData.length > 2 ? (
                  <QueueGraph data={graphData} dataKey="avg_wait_time" label="seconds" color="var(--accent-warning)" warningThreshold={300} />
                ) : (
                  <div className="empty-state">
                    <p style={{ fontSize: '0.875rem' }}>Wait time trends will appear after calibration...</p>
                  </div>
                )}
              </div>

              <div className="glass-card" style={{ padding: '20px' }}>
                <div className="section-header"><h2>Crowd Heatmap</h2></div>
                <Heatmap data={heatmapData} />
              </div>
            </div>

            {/* Row 4: Service Rate Graph + Service Event Log */}
            <div className="dashboard-grid bottom">
              <div className="glass-card" style={{ padding: '20px' }}>
                <div className="section-header"><h2>Service Rate Over Time</h2></div>
                {graphData.length > 2 ? (
                  <QueueGraph data={graphData} dataKey="service_rate" label="per min" color="var(--accent-info)" />
                ) : (
                  <div className="empty-state">
                    <p style={{ fontSize: '0.875rem' }}>Service rate trends will appear after calibration...</p>
                  </div>
                )}
              </div>

              <div className="glass-card" style={{ padding: '20px' }}>
                <div className="section-header">
                  <h2>Counter Crossings</h2>
                  {serviceEvents.length > 0 && (
                    <span style={{
                      marginLeft: 'auto', padding: '2px 8px', borderRadius: '100px',
                      background: 'rgba(81, 123, 91, 0.1)', color: 'rgba(81, 123, 91, 1)',
                      fontSize: '0.75rem', fontWeight: 500,
                    }}>
                      {displayMetrics.total_served || serviceEvents.length} served
                    </span>
                  )}
                </div>
                <ServiceLog serviceEvents={serviceEvents} />
              </div>
            </div>
          </>
        )}
      </main>
    </>
  );
}
