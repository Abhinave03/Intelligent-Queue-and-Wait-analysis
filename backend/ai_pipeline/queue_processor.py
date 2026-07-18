"""
QueueX — Queue Processor (Main AI Pipeline)
Orchestrates the full pipeline:
  Video → YOLOv11 Detection → BoT-SORT Tracking → DBSCAN Queue Discovery
  → Little's Law Wait Time → WebSocket JSON Output

Uses ultralytics built-in tracking (model.track()) which provides
ByteTrack/BoT-SORT out of the box — no separate tracker package needed.
"""

import cv2
import numpy as np
import json
import time
import os
os.environ["CUDA_VISIBLE_DEVICES"] = "-1"
import asyncio
import threading
import heapq
from pathlib import Path
from collections import defaultdict

from .queue_detector import QueueDetector
from .wait_time import WaitTimeEstimator


class OrderedIDRemapper:
    """
    Assigns each person a sticky display ID (1, 2, 3...) when first detected.
    The ID follows them until they leave the frame. Departed IDs are recycled.
    """

    def __init__(self, stale_timeout: float = 3.0):
        self._raw_to_display: dict[int, int] = {}
        self._last_known_display: dict[int, int] = {}
        self._next_id: int = 1
        self._available_ids: list[int] = []  # min-heap for recycling
        self._last_seen: dict[int, float] = {}
        self.stale_timeout = stale_timeout

    def remap(self, raw_tracks: list, frame_width: int, frame_height: int) -> dict[int, int]:
        now = time.time()

        current_raw_ids = set()
        for t in raw_tracks:
            rid = int(t[4])
            current_raw_ids.add(rid)
            self._last_seen[rid] = now

        # Recycle stale IDs (person left the frame)
        stale = [rid for rid, ts in self._last_seen.items()
                 if rid not in current_raw_ids and (now - ts) > self.stale_timeout]
        for rid in stale:
            if rid in self._raw_to_display:
                did = self._raw_to_display.pop(rid)
                heapq.heappush(self._available_ids, did)
            self._last_seen.pop(rid, None)

        # Assign sticky IDs to new tracks (lowest available first)
        for rid in sorted(current_raw_ids):
            if rid not in self._raw_to_display:
                if self._available_ids:
                    did = heapq.heappop(self._available_ids)
                else:
                    did = self._next_id
                    self._next_id += 1
                self._raw_to_display[rid] = did
                self._last_known_display[rid] = did

        return {rid: self._raw_to_display[rid] for rid in current_raw_ids
                if rid in self._raw_to_display}

    def get_display_id(self, raw_id: int) -> int:
        return self._raw_to_display.get(raw_id, -1)

    def get_last_display_id(self, raw_id: int) -> int:
        return self._last_known_display.get(raw_id, -1)

    def reset(self):
        self._raw_to_display.clear()
        self._last_known_display.clear()
        self._next_id = 1
        self._available_ids.clear()
        self._last_seen.clear()


class QueueProcessor:
    def __init__(self, video_path: str, session_id: str, tracker_type: str = "botsort"):
        """
        Args:
            video_path: Path to the video file to process
            session_id: Unique session identifier for WebSocket routing
            tracker_type: Tracking algorithm ("botsort" or "bytetrack")
        """
        self.video_path = video_path
        self.session_id = session_id
        self.tracker_type = tracker_type

        # AI Components
        self.model = None  # Loaded lazily to avoid import delays
        self.queue_detector = QueueDetector()
        self.wait_estimator = WaitTimeEstimator()
        self.id_remapper = OrderedIDRemapper(stale_timeout=3.0)
        self.last_known_centroids = {}
        self.last_known_displays = {}

        # Clear and initialize waiting_times.txt
        try:
            with open("waiting_times.txt", "w") as f:
                f.write("--- QueueX Service Log (ID & Waiting Time) ---\n")
        except Exception as e:
            print(f"[ERROR] Failed to initialize waiting_times.txt: {e}")

        # Processing state
        self.is_running = False
        self.is_paused = False
        self.frame_count = 0
        self.total_frames = 0
        self.fps = 30
        self.current_frame_time = 0  # Video timestamp in seconds

        # Output queue for WebSocket messages
        self.output_queue = asyncio.Queue(maxsize=100)

        # Heatmap accumulator
        self.heatmap_grid = None
        self.heatmap_cols = 60
        self.heatmap_rows = 40

        # Track colors for consistent visualization
        self.track_colors = {}
        self._color_palette = [
            "#FF006E", "#00F5FF", "#FFD700", "#00FF88",
            "#FF4444", "#44AAFF", "#FF8800", "#AA44FF",
            "#FF1493", "#00CED1", "#FF6347", "#7B68EE",
        ]

        # Processing status
        self.status = "initializing"
        self.status_message = "Loading AI models..."

        # Define Queue Region of Interest (ROI) Polygon (normalized coordinates)
        # Full screen coverage by default so all people standing in queues are tracked
        self.queue_roi = [
            [0.00, 0.00],  # Top-left
            [1.00, 0.00],  # Top-right
            [1.00, 1.00],  # Bottom-right
            [0.00, 1.00],  # Bottom-left
        ]

    def _is_in_roi(self, norm_x: float, norm_y: float) -> bool:
        """Ray-casting algorithm to check if point is in Queue ROI polygon."""
        n = len(self.queue_roi)
        inside = False
        p1x, p1y = self.queue_roi[0]
        for i in range(1, n + 1):
            p2x, p2y = self.queue_roi[i % n]
            if norm_y > min(p1y, p2y):
                if norm_y <= max(p1y, p2y):
                    if norm_x <= max(p1x, p2x):
                        if p1y != p2y:
                            xinters = (norm_y - p1y) * (p2x - p1x) / (p2y - p1y) + p1x
                        if p1x == p2x or norm_x <= xinters:
                            inside = not inside
            p1x, p1y = p2x, p2y
        return inside

    def _load_model(self):
        """
        Load YOLO11 model optimized for overhead person tracking.
        """
        from ultralytics import YOLO, RTDETR
        import torch

        self.status_message = "Initializing AI Inference Engine (YOLO11)..."

        local_yolo_x = Path(__file__).parent.parent / "yolo11x.pt"
        local_yolo_m = Path(__file__).parent.parent / "yolo11m.pt"
        local_yolo_s = Path(__file__).parent.parent / "yolo11s.pt"
        local_rtdetr = Path(__file__).parent.parent / "rtdetr-l.pt"

        try:
            if local_yolo_x.exists():
                self.model = YOLO(str(local_yolo_x))
                model_label = "YOLO11x (high precision overhead)"
            elif local_yolo_m.exists():
                self.model = YOLO(str(local_yolo_m))
                model_label = "YOLO11m (balanced overhead)"
            elif local_yolo_s.exists():
                self.model = YOLO(str(local_yolo_s))
                model_label = "YOLO11s (fast overhead)"
            elif local_rtdetr.exists():
                self.model = RTDETR(str(local_rtdetr))
                model_label = "RT-DETR-L"
            else:
                self.model = YOLO("yolo11x.pt")
                model_label = "YOLO11x (auto-download)"

            device_str = "CPU"
            self._device = "cpu"
            self.status_message = f"AI Engine loaded successfully ({model_label}, {device_str})"
            print(f"[AI Engine] Successfully loaded {model_label} on {device_str}")
        except Exception as e:
            print(f"[AI Engine] Primary model load failed ({e}). Falling back to YOLOv8n...")
            try:
                self.model = YOLO("yolov8n.pt")
                model_label = "YOLOv8n (fallback)"
                self._device = "cpu"
                self.status_message = f"AI Engine loaded ({model_label}, CPU)"
                print(f"[AI Engine] Fallback: loaded {model_label} on CPU")
            except Exception as e2:
                raise RuntimeError(f"Failed to load any detection model: {e2}")

    def _init_heatmap(self, frame_width: int, frame_height: int):
        """Initialize the heatmap accumulation grid."""
        self.heatmap_grid = np.zeros((self.heatmap_rows, self.heatmap_cols), dtype=np.float32)

    def _update_heatmap(self, tracks: list, frame_width: int, frame_height: int):
        """Accumulate person positions into the heatmap grid."""
        if self.heatmap_grid is None:
            self._init_heatmap(frame_width, frame_height)

        for track in tracks:
            x_center = ((track[0] + track[2]) / 2) / frame_width
            y_center = ((track[1] + track[3]) / 2) / frame_height

            col = int(x_center * (self.heatmap_cols - 1))
            row = int(y_center * (self.heatmap_rows - 1))

            col = max(0, min(col, self.heatmap_cols - 1))
            row = max(0, min(row, self.heatmap_rows - 1))

            # Gaussian-like spread for smoother heatmap
            for dr in range(-1, 2):
                for dc in range(-1, 2):
                    r, c = row + dr, col + dc
                    if 0 <= r < self.heatmap_rows and 0 <= c < self.heatmap_cols:
                        weight = 1.0 if (dr == 0 and dc == 0) else 0.3
                        self.heatmap_grid[r, c] += weight

    def _get_heatmap_data(self) -> list:
        """Get normalized heatmap data as a 2D list for frontend rendering."""
        if self.heatmap_grid is None:
            return []

        max_val = self.heatmap_grid.max()
        if max_val == 0:
            return []

        normalized = (self.heatmap_grid / max_val).tolist()
        return normalized

    def _get_track_color(self, track_id: int) -> str:
        """Get a consistent color for a track ID."""
        if track_id not in self.track_colors:
            idx = len(self.track_colors) % len(self._color_palette)
            self.track_colors[track_id] = self._color_palette[idx]
        return self.track_colors[track_id]

    def process_video(self):
        """
        Main processing loop. Runs in a separate thread.
        Processes video frame-by-frame and pushes results to the output queue.
        """
        self.is_running = True
        self.status = "loading"
        self.status_message = "Loading AI models..."

        # Load YOLO model
        self._load_model()

        # Open video
        self.status_message = "Opening video file..."
        cap = cv2.VideoCapture(self.video_path)

        if not cap.isOpened():
            self.status = "error"
            self.status_message = "Failed to open video file"
            self.is_running = False
            return

        self.fps = cap.get(cv2.CAP_PROP_FPS) or 30
        self.total_frames = int(cap.get(cv2.CAP_PROP_FRAME_COUNT))
        frame_width = int(cap.get(cv2.CAP_PROP_FRAME_WIDTH))
        frame_height = int(cap.get(cv2.CAP_PROP_FRAME_HEIGHT))
        frame_delay = 1.0 / self.fps

        self._init_heatmap(frame_width, frame_height)

        self.status = "calibrating"
        self.status_message = "Calibrating Queue Trajectory Clusters..."

        # Send initial status
        self._push_status_update()

        while cap.isOpened() and self.is_running:
            if self.is_paused:
                time.sleep(0.1)
                continue

            ret, frame = cap.read()
            if not ret:
                break

            self.frame_count += 1
            self.current_frame_time = self.frame_count / self.fps

            # Skip frames for performance (process every 2nd frame)
            if self.frame_count % 2 != 0:
                continue

            start_time = time.time()

            # === 1. DETECT & TRACK ===
            # RT-DETR + ByteTrack: transformer detection (no NMS) + robust tracking
            # RT-DETR handles crowded/overlapping people far better than YOLO
            results = self.model.track(
                frame,
                persist=True,  # Maintain tracks across frames
                classes=[0],  # Only detect people (COCO class 0)
                conf=0.32,  # Higher confidence threshold to eliminate false positives
                iou=0.5,
                imgsz=1280,  # HIGH RES — critical for overhead (people are tiny at 640)
                tracker="bytetrack.yaml",  # ByteTrack — best for crowded multi-person tracking
                device=self._device,
                verbose=False,
            )

            # Extract track data with raw tracker IDs
            raw_tracks = []
            if results and results[0].boxes is not None and results[0].boxes.id is not None:
                boxes = results[0].boxes
                for i in range(len(boxes)):
                    x1, y1, x2, y2 = boxes.xyxy[i].cpu().numpy()
                    raw_id = int(boxes.id[i].cpu().numpy())
                    conf = float(boxes.conf[i].cpu().numpy())

                    # Size and aspect ratio filter to reject false positive background artifacts
                    box_w = x2 - x1
                    box_h = y2 - y1
                    box_area = box_w * box_h
                    frame_area = frame_width * frame_height

                    area_ratio = box_area / frame_area
                    if area_ratio < 0.0005 or area_ratio > 0.15:
                        continue  # Skip extreme or noise box sizes

                    aspect_ratio = box_w / max(box_h, 1e-5)
                    if aspect_ratio < 0.25 or aspect_ratio > 3.0:
                        continue  # Skip non-human linear shapes (shadows, table edges, floor lines)

                    raw_tracks.append([x1, y1, x2, y2, raw_id, conf])

            # === REMAP IDs: raw tracker IDs → ordered display IDs (1, 2, 3...) ===
            id_map = self.id_remapper.remap(raw_tracks, frame_width, frame_height)

            tracks = []
            for t in raw_tracks:
                raw_id = int(t[4])
                display_id = id_map.get(raw_id, raw_id)
                tracks.append([t[0], t[1], t[2], t[3], display_id, t[5], raw_id])

            # === 2. UPDATE TRAJECTORIES ===
            self.queue_detector.update_trajectories(tracks, frame_width, frame_height)

            # === 3. DETECT QUEUES (every 10 processed frames) ===
            if self.frame_count % 20 == 0:  # Every 20th raw frame = every 10th processed
                detected_queues = self.queue_detector.detect_queues()

                if detected_queues and not self.queue_detector.is_calibrated:
                    self.queue_detector.is_calibrated = True

                if self.queue_detector.is_calibrated and self.status == "calibrating":
                    self.status = "live"
                    self.status_message = "Live"

            # === 4. UPDATE WAIT TIMES (With ROI & Feet Tracking) ===
            active_raw_ids = set()
            people_in_roi = set()
            
            for track in tracks:
                display_id = int(track[4])
                raw_id = int(track[6])
                active_raw_ids.add(raw_id)

                # Calculate bottom-center (feet) instead of centroid
                # Heads/shoulders often hang over the line, feet are more reliable
                norm_x_center = ((track[0] + track[2]) / 2) / frame_width
                norm_y_max = track[3] / frame_height  # track[3] is y2 (bottom of bounding box)
                
                # Keep track of history for stale/departing events
                self.last_known_centroids[raw_id] = (norm_x_center, norm_y_max)
                self.last_known_displays[raw_id] = display_id

                if self.frame_count % 60 == 0 and raw_id <= 5:
                    print(f"[DEBUG] Frame {self.frame_count} | Track {raw_id} (display #{display_id}) at ({norm_x_center:.3f}, {norm_y_max:.3f}) | entry_times={len(self.wait_estimator.entry_times)}")

                # Filter: Only process people whose feet are inside the Queue ROI
                if self._is_in_roi(norm_x_center, norm_y_max):
                    people_in_roi.add(raw_id)
                    # Tell wait estimator they are currently visible in the queue area
                    self.wait_estimator.person_entered_queue(raw_id, display_id=display_id)

            # Clean up stale entries using last known history, passing people_in_roi 
            # so wait_time knows who is currently seen in the queue vs missing/outside
            self.wait_estimator.cleanup_stale_entries(people_in_roi, self.last_known_centroids, self.last_known_displays)

            
            # Remove stale IDs from our history so it doesn't grow indefinitely
            stale_ids_history = set(self.last_known_centroids.keys()) - active_raw_ids
            for sid in stale_ids_history:
                self.last_known_centroids.pop(sid, None)
                self.last_known_displays.pop(sid, None)

            self.wait_estimator.update_calibration_status(
                self.frame_count, len(tracks)
            )

            # === 5. UPDATE HEATMAP ===
            self._update_heatmap(tracks, frame_width, frame_height)

            # === 6. CHECK ALERTS ===
            new_alerts = self.wait_estimator.check_alerts()

            # === 7. BUILD OUTPUT JSON ===
            output = self._build_output(tracks, frame_width, frame_height, new_alerts)

            # Push to output queue (non-blocking)
            try:
                # Use put_nowait to avoid blocking the processing thread
                loop = asyncio.get_event_loop()
            except RuntimeError:
                loop = None

            self._latest_output = output

            # === 8. SYNC TO VIDEO FPS ===
            process_time = time.time() - start_time
            sleep_time = max(0, frame_delay * 2 - process_time)  # *2 because we skip frames
            if sleep_time > 0:
                time.sleep(sleep_time)

        cap.release()
        self.is_running = False
        self.status = "completed"
        self.status_message = "Processing complete"
        self._push_status_update()

    def _build_output(self, tracks: list, frame_width: int, frame_height: int,
                      new_alerts: list) -> dict:
        """Build the JSON output that gets sent to the frontend via WebSocket."""

        # Sort tracks by X coordinate (left to right) to get queue positions
        # track is [x1, y1, x2, y2, display_id, conf, raw_id]
        sorted_by_x = sorted(tracks, key=lambda t: (t[0] + t[2]) / 2)
        raw_to_position = {int(t[6]): idx + 1 for idx, t in enumerate(sorted_by_x)}
        total_people = len(tracks)

        # Get queue metrics using the spatial positions map
        metrics = self.wait_estimator.get_queue_metrics(raw_to_position)
        queue_movement = self.queue_detector.get_queue_movement_stats()

        # Build track list with normalized coordinates and wait times
        track_list = []
        for track in tracks:
            display_id = int(track[4])
            raw_id = int(track[6])
            x1, y1, x2, y2 = track[:4]

            # Normalize bounding box to 0-1
            norm_bbox = [
                float(x1 / frame_width),
                float(y1 / frame_height),
                float(x2 / frame_width),
                float(y2 / frame_height),
            ]

            # Get wait time using spatial position and total queue size
            position = raw_to_position.get(raw_id, len(tracks))
            wait_info = self.wait_estimator.get_wait_time(raw_id, position=position, total_people=total_people)

            # Check which queue they're in
            norm_x = (norm_bbox[0] + norm_bbox[2]) / 2
            norm_y = (norm_bbox[1] + norm_bbox[3]) / 2
            queue_idx = self.queue_detector.get_queue_for_person(norm_x, norm_y)

            track_list.append({
                "id": display_id,
                "bbox": norm_bbox,
                "confidence": round(float(track[5]), 2),
                "in_queue": True,  # overhead cam = everyone visible is in queue
                "queue_index": queue_idx,
                "wait_time": wait_info,
                "color": self._get_track_color(display_id),
            })

        # Build queue polygons list
        queue_polygons = []
        for i, queue in enumerate(self.queue_detector.detected_queues):
            movement = queue_movement.get(i, {})
            queue_polygons.append({
                "index": i,
                "polygon": queue["polygon"],
                "center": queue["center"],
                "person_count": queue["person_count"],
                "movement_status": movement.get("status", "Unknown"),
                "moving_count": movement.get("moving", 0),
                "stationary_count": movement.get("stationary", 0),
            })

        output = {
            "timestamp": time.time(),
            "video_time": round(self.current_frame_time, 2),
            "frame": self.frame_count,
            "total_frames": self.total_frames,
            "fps": self.fps,
            "progress": round(self.frame_count / max(self.total_frames, 1) * 100, 1),

            # Status
            "status": self.status,
            "status_message": self.status_message,
            "calibration_status": self.wait_estimator.calibration_status,

            # People tracking
            "tracks": track_list,
            "total_people": len(track_list),

            # Queue data
            "queues": queue_polygons,
            "queue_count": len(queue_polygons),

            # Metrics
            "metrics": metrics,

            # Alerts
            "new_alerts": new_alerts,
            "total_alerts": len(self.wait_estimator.alerts),

            # Service events (counter crossings) — last 10
            "service_events": list(self.wait_estimator.service_events)[-10:],

            # Heatmap (send every 30 frames to reduce bandwidth)
            "heatmap": self._get_heatmap_data() if self.frame_count % 60 == 0 else None,

            # Historical data for graphs
            "history": self.wait_estimator.history[-30:] if self.frame_count % 10 == 0 else None,
        }

        return output

    def _push_status_update(self):
        """Push a status-only update."""
        self._latest_output = {
            "timestamp": time.time(),
            "status": self.status,
            "status_message": self.status_message,
            "calibration_status": self.wait_estimator.calibration_status,
            "tracks": [],
            "queues": [],
            "metrics": self.wait_estimator.get_queue_metrics(),
            "new_alerts": [],
            "heatmap": None,
            "history": None,
            "total_people": 0,
            "queue_count": 0,
            "progress": 0,
            "frame": 0,
            "total_frames": self.total_frames,
            "fps": self.fps,
            "video_time": 0,
        }

    def get_latest_output(self) -> dict:
        """Get the most recent processing output."""
        return getattr(self, "_latest_output", None)

    def start(self):
        """Start processing in a background thread."""
        thread = threading.Thread(target=self.process_video, daemon=True)
        thread.start()
        return thread

    def stop(self):
        """Stop processing."""
        self.is_running = False

    def pause(self):
        """Pause processing."""
        self.is_paused = True

    def resume(self):
        """Resume processing."""
        self.is_paused = False

    def force_recalibrate(self, eps: float = 0.08, min_samples: int = 3, velocity_threshold: float = 0.015):
        """Force queue redetection and wait time recalibration."""
        self.queue_detector.eps = eps
        self.queue_detector.min_samples = min_samples
        self.queue_detector.velocity_threshold = velocity_threshold

        self.queue_detector.force_recalibrate()
        self.wait_estimator.force_recalibrate()
        self.status = "calibrating"
        self.status_message = "Forced Recalibration..."

    def simulate_alert(self):
        """Inject a simulated alert into the pipeline."""
        self.wait_estimator.simulate_alert()
