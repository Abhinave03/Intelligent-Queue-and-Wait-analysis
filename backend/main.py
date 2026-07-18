"""
QueueX — FastAPI Backend Server
Handles video upload, spawns AI pipeline, serves WebSocket data to frontend.

Endpoints:
  POST /api/ingest        — Upload a video file, start processing
  GET  /api/status/{id}   — Get processing status
  WS   /ws/{id}           — Real-time tracking data stream
  GET  /api/alerts/{id}   — Get all alerts for a session
  GET  /api/history/{id}  — Get historical metrics data
"""

import os
import uuid
import json
import time
import asyncio
from pathlib import Path
from typing import Dict

from fastapi import FastAPI, UploadFile, File, WebSocket, WebSocketDisconnect
from fastapi.staticfiles import StaticFiles
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from pydantic import BaseModel

from ai_pipeline.queue_processor import QueueProcessor

class RecalibrateParams(BaseModel):
    eps: float = 0.08
    min_samples: int = 3
    velocity_threshold: float = 0.015

# ─── App Setup ────────────────────────────────────────────────
app = FastAPI(
    title="QueueX API",
    description="AI-Powered Queue Monitoring & Analytics",
    version="1.0.0",
)

# CORS — allow frontend to connect
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],  # In production, restrict to frontend URL
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Static files directory for uploaded videos
STATIC_DIR = Path("static")
STATIC_DIR.mkdir(exist_ok=True)
app.mount("/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

# ─── Active Sessions ────────────────────────────────────────────
# {session_id: QueueProcessor}
active_sessions: Dict[str, QueueProcessor] = {}


# ─── API Endpoints ────────────────────────────────────────────
@app.get("/")
async def root():
    return {
        "name": "QueueX API",
        "version": "1.0.0",
        "status": "running",
        "active_sessions": len(active_sessions),
    }


@app.post("/api/ingest")
async def ingest_video(file: UploadFile = File(...)):
    """
    Upload a video file and start the AI processing pipeline.
    Returns a session_id and video_url to use for WebSocket and video playback.
    """
    # Validate file type
    allowed_extensions = {".mp4", ".avi", ".mov", ".mkv", ".webm", ".wmv"}
    file_ext = Path(file.filename).suffix.lower()

    if file_ext not in allowed_extensions:
        return JSONResponse(
            status_code=400,
            content={
                "error": f"Unsupported file type: {file_ext}",
                "allowed": list(allowed_extensions),
            },
        )

    # Generate unique session ID
    session_id = str(uuid.uuid4())[:8]

    # Save the uploaded video
    safe_filename = f"{session_id}_{file.filename.replace(' ', '_')}"
    file_path = STATIC_DIR / safe_filename

    with open(file_path, "wb") as f:
        content = await file.read()
        f.write(content)

    # Create and start the AI processor
    processor = QueueProcessor(
        video_path=str(file_path),
        session_id=session_id,
        tracker_type="botsort",
    )

    active_sessions[session_id] = processor

    # Start processing in background thread
    processor.start()

    return {
        "session_id": session_id,
        "video_url": f"/static/{safe_filename}",
        "status": "processing",
        "message": "AI pipeline started. Connect to WebSocket for real-time data.",
        "websocket_url": f"/ws/{session_id}",
    }


@app.get("/api/status/{session_id}")
async def get_status(session_id: str):
    """Get the current processing status for a session."""
    if session_id not in active_sessions:
        return JSONResponse(
            status_code=404,
            content={"error": "Session not found"},
        )

    processor = active_sessions[session_id]
    output = processor.get_latest_output()

    return {
        "session_id": session_id,
        "status": processor.status,
        "status_message": processor.status_message,
        "is_running": processor.is_running,
        "frame": processor.frame_count,
        "total_frames": processor.total_frames,
        "progress": round(processor.frame_count / max(processor.total_frames, 1) * 100, 1),
        "metrics": output.get("metrics") if output else None,
    }


@app.get("/api/alerts/{session_id}")
async def get_alerts(session_id: str):
    """Get all alerts for a session."""
    if session_id not in active_sessions:
        return JSONResponse(
            status_code=404,
            content={"error": "Session not found"},
        )

    processor = active_sessions[session_id]
    return {
        "session_id": session_id,
        "alerts": processor.wait_estimator.alerts,
    }


@app.get("/api/history/{session_id}")
async def get_history(session_id: str):
    """Get historical metrics data for graphs."""
    if session_id not in active_sessions:
        return JSONResponse(
            status_code=404,
            content={"error": "Session not found"},
        )

    processor = active_sessions[session_id]
    return {
        "session_id": session_id,
        "history": processor.wait_estimator.history,
    }


@app.post("/api/recalibrate/{session_id}")
async def force_recalibrate(session_id: str, params: RecalibrateParams = None):
    """Force the AI pipeline to recalibrate queues and wait times."""
    if session_id not in active_sessions:
        return JSONResponse(status_code=404, content={"error": "Session not found"})
    
    processor = active_sessions[session_id]
    if params:
        processor.force_recalibrate(
            eps=params.eps,
            min_samples=params.min_samples,
            velocity_threshold=params.velocity_threshold
        )
    else:
        processor.force_recalibrate()
    return {"status": "success", "message": "Recalibration forced"}


@app.post("/api/simulate-alert/{session_id}")
async def simulate_alert(session_id: str):
    """Inject a simulated alert for demonstration."""
    if session_id not in active_sessions:
        return JSONResponse(status_code=404, content={"error": "Session not found"})
    
    processor = active_sessions[session_id]
    processor.simulate_alert()
    return {"status": "success", "message": "Alert simulated"}


# ─── WebSocket Endpoint ────────────────────────────────────────
@app.websocket("/ws/{session_id}")
async def websocket_endpoint(websocket: WebSocket, session_id: str):
    """
    Real-time WebSocket stream of tracking data.
    Pushes JSON updates to the frontend at ~15fps for smooth rendering.
    """
    await websocket.accept()

    if session_id not in active_sessions:
        await websocket.send_json({"error": "Session not found"})
        await websocket.close()
        return

    processor = active_sessions[session_id]

    try:
        # Send initial connection confirmation
        await websocket.send_json({
            "type": "connected",
            "session_id": session_id,
            "message": "Connected to QueueX AI Engine",
        })

        last_sent = None

        while processor.is_running or processor.status == "initializing":
            # Get latest output from the processor
            output = processor.get_latest_output()

            if output and output != last_sent:
                try:
                    await websocket.send_json(output)
                    last_sent = output
                except Exception:
                    break

            # Send at ~10 updates/second
            await asyncio.sleep(0.1)

        # Send final output
        final_output = processor.get_latest_output()
        if final_output:
            final_output["status"] = "completed"
            final_output["status_message"] = "Processing complete"
            await websocket.send_json(final_output)

    except WebSocketDisconnect:
        pass
    except Exception as e:
        try:
            await websocket.send_json({"error": str(e)})
        except Exception:
            pass


# ─── Run Server ────────────────────────────────────────────────
if __name__ == "__main__":
    import uvicorn

    print("\n" + "=" * 60)
    print("  QueueX AI Engine - Starting...")
    print("  API:       http://localhost:8000")
    print("  WebSocket: ws://localhost:8000/ws/{session_id}")
    print("  Docs:      http://localhost:8000/docs")
    print("=" * 60 + "\n")

    uvicorn.run(
        "main:app",
        host="0.0.0.0",
        port=8000,
        reload=True,
    )
