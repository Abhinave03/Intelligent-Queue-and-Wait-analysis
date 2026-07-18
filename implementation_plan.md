# QueueX — Implementation Plan

## Goal
Build a complete, working **AI-powered queue monitoring system** that processes judge-provided videos in real-time, detects queues autonomously, predicts wait times, and displays everything on a premium dashboard. Must hit all 20 judging criteria.

## Key Design Decisions

> [!IMPORTANT]
> **Simplified Architecture for Hackathon Reliability**
> - **No Redis** — WebSocket directly from FastAPI (fewer services = fewer failures during demo)
> - **No HLS conversion** — Serve raw video via `<video>` tag + static files (simpler, works everywhere)
> - **No TimescaleDB** — In-memory data for real-time + JSON export for historical views
> - **Ultralytics built-in tracking** — `model.track()` gives us ByteTrack/BoT-SORT out of the box (no separate `bot-sort` package needed)

> [!IMPORTANT]
> **"Training from Video" = Adaptive Calibration**
> The system doesn't need ML training. Instead it **learns from the judge's video in real-time**:
> 1. First ~15 seconds: tracks all people, runs DBSCAN → discovers queue location
> 2. Observes service events → calculates service rate (λ)
> 3. Uses Little's Law to predict wait times for new arrivals
> This is more impressive than pre-training because it adapts to ANY video on the spot.

---

## Proposed Changes

### Backend — AI Pipeline

#### [NEW] [requirements.txt](file:///c:/Users/ABHINAVE/OneDrive/Desktop/Hackzen/backend/requirements.txt)
Python dependencies: fastapi, uvicorn, ultralytics, opencv-python, scikit-learn, scipy, numpy, python-multipart, websockets

#### [NEW] [main.py](file:///c:/Users/ABHINAVE/OneDrive/Desktop/Hackzen/backend/main.py)
FastAPI server with:
- `POST /api/ingest` — accepts video upload, saves to `static/`, starts AI pipeline in background thread
- `GET /api/status/{session_id}` — returns current processing status
- `WebSocket /ws/{session_id}` — streams real-time tracking JSON to frontend
- Static file serving for uploaded videos
- CORS middleware for frontend communication

#### [NEW] [queue_processor.py](file:///c:/Users/ABHINAVE/OneDrive/Desktop/Hackzen/backend/ai_pipeline/queue_processor.py)
Main AI pipeline class:
- Reads video frame-by-frame using OpenCV
- Runs YOLOv11 with built-in BoT-SORT tracking (`model.track()`)
- Normalizes all bounding box coordinates to 0-1 range
- Updates trajectory history for each tracked ID
- Calls queue detector every 10 frames
- Calls wait time estimator every frame
- Publishes JSON data to WebSocket via a shared queue
- Syncs processing speed to video FPS

#### [NEW] [queue_detector.py](file:///c:/Users/ABHINAVE/OneDrive/Desktop/Hackzen/backend/ai_pipeline/queue_detector.py)
DBSCAN-based autonomous queue detection:
- Collects stationary person positions (velocity < threshold)
- Runs DBSCAN clustering (eps=0.08, min_samples=3)
- Finds largest cluster = primary queue
- Generates Convex Hull polygon = queue boundary
- Supports multiple queues (each DBSCAN cluster = separate queue)
- Returns normalized polygon coordinates

#### [NEW] [wait_time.py](file:///c:/Users/ABHINAVE/OneDrive/Desktop/Hackzen/backend/ai_pipeline/wait_time.py)
Little's Law wait time estimator:
- Tracks entry/exit timestamps for each person ID
- Detects service events (person exits queue polygon)
- Calculates service rate (λ) from rolling window of last 5 events
- Predicts wait time: `W = position_in_queue / λ`
- Generates alerts when queue length > threshold AND service rate drops
- Computes Queue Health Score: `(1 / queue_length) * service_rate * 100`

---

### Frontend — Premium Dashboard

#### [NEW] Next.js project scaffolding
Initialize with `npx create-next-app` with Tailwind CSS

#### [NEW] [index.js](file:///c:/Users/ABHINAVE/OneDrive/Desktop/Hackzen/frontend/pages/index.js)
Main dashboard page:
- Drag-and-drop video upload with animated loading states
- WebSocket connection management
- State management for all metrics
- Responsive grid layout: video (left) + metrics (right) + graphs (bottom)

#### [NEW] [VideoPlayer.js](file:///c:/Users/ABHINAVE/OneDrive/Desktop/Hackzen/frontend/components/VideoPlayer.js)
Video player with canvas overlay:
- `<video>` tag plays raw uploaded video
- `<canvas>` overlaid draws bounding boxes, IDs, wait times, queue polygon
- Uses `requestAnimationFrame` for 60fps rendering
- Normalized coordinates scale to any resolution

#### [NEW] [MetricsCard.js](file:///c:/Users/ABHINAVE/OneDrive/Desktop/Hackzen/frontend/components/MetricsCard.js)
Premium metric cards with color-coded borders, icons, trend indicators

#### [NEW] [QueueGraph.js](file:///c:/Users/ABHINAVE/OneDrive/Desktop/Hackzen/frontend/components/QueueGraph.js)
Recharts real-time line charts: Queue Length vs Time, Wait Time vs Time

#### [NEW] [AlertFeed.js](file:///c:/Users/ABHINAVE/OneDrive/Desktop/Hackzen/frontend/components/AlertFeed.js)
Smart alert feed with timestamps and recommended actions

#### [NEW] [Heatmap.js](file:///c:/Users/ABHINAVE/OneDrive/Desktop/Hackzen/frontend/components/Heatmap.js)
Canvas-based crowd density heatmap (Red=crowded, Blue=empty)

#### [NEW] [globals.css](file:///c:/Users/ABHINAVE/OneDrive/Desktop/Hackzen/frontend/styles/globals.css)
Dark theme with neon cyan accents, custom scrollbar, glassmorphism effects

---

## Verification Plan

### Automated Tests
- `python -c "from ultralytics import YOLO; model = YOLO('yolo11n.pt'); print('Model loaded')"` — verify YOLO loads
- `uvicorn main:app --host 0.0.0.0 --port 8000` — verify backend starts
- `npm run dev` — verify frontend starts
- Upload a test video and verify WebSocket data flows

### Manual Verification
- Upload 3 different overhead queue videos (airport, supermarket, food truck)
- Verify bounding boxes align correctly at different resolutions
- Verify DBSCAN discovers queue polygon within 15 seconds
- Verify wait time predictions update after 2+ service events
- Verify alerts fire when queue length exceeds threshold
