# ⚡ QueueX

### AI-Powered Queue Monitoring & Operational Intelligence

> _"Physical spaces lose millions in revenue and customer trust due to unmanaged queues. QueueX transforms surveillance footage into real-time operational intelligence — no hardcoded configuration, no manual setup."_

---

## 🚀 Quick Start

### 1. Backend (Python)
```bash
cd backend
pip install -r requirements.txt
python main.py
```
Backend runs at: `http://localhost:8000`

### 2. Frontend (Next.js)
```bash
cd frontend
npm install
npm run dev
```
Frontend runs at: `http://localhost:3000`

### 3. Usage
1. Open `http://localhost:3000` in your browser
2. Drag & drop any overhead queue video (MP4, AVI, MOV)
3. Watch QueueX autonomously detect queues, track people, and predict wait times

---

## 🏗️ Architecture

```
[Judge's Video File]
       │
       ▼
┌──────────────────────┐
│  FastAPI Backend      │
│  POST /api/ingest     │
└──────────────────────┘
       │
       ▼
┌──────────────────────┐     ┌───────────────────────┐
│   AI Pipeline (GPU)  │     │   WebSocket Stream     │
│  • YOLOv11 Detect    │────►│  • Normalized BBoxes   │
│  • BoT-SORT Track    │     │  • Queue Polygons      │
│  • DBSCAN Cluster    │     │  • Wait Times          │
│  • Little's Law Math │     │  • Alerts              │
└──────────────────────┘     └───────────────────────┘
                                       │
                                       ▼
                             ┌───────────────────────┐
                             │   Next.js Frontend     │
                             │  • <video> Player      │
                             │  • <canvas> Overlay    │
                             │  • Dashboard & Charts  │
                             └───────────────────────┘
```

## 🛠️ Tech Stack

| Component | Technology |
|-----------|-----------|
| Person Detection | **YOLO11x** (`yolo11x.pt` - extra-large precision model) |
| Object Tracking | **BoT-SORT** (built-in ultralytics tracking) |
| Queue Discovery | **DBSCAN** (scikit-learn) + **Convex Hull** (scipy) |
| Wait Time Prediction | **Little's Law** (L = λ × W) |
| Backend API | **FastAPI** + WebSockets |
| Frontend | **Next.js** + Vanilla CSS |
| Charts | **Recharts** |
| Video Rendering | HTML5 Canvas (60fps overlay) |

## 💡 What Makes QueueX Different

| Feature | Other Teams | QueueX |
|---------|------------|-----------|
| Queue Detection | Hardcoded ROI box | **Autonomous DBSCAN** — discovers queues from video |
| Wait Time | Reactive (after service) | **Predictive** — Little's Law, instant estimate |
| Video Rendering | Server-side OpenCV | **Canvas overlay** — 60fps, zero lag |
| Resolution | Fixed | **Normalized coordinates** — works with any resolution |
| Multiple Queues | Manual setup | **Automatic** — DBSCAN finds N clusters |

## 👥 Team
Built for the **Intelligent Queue Monitoring** Hackathon
