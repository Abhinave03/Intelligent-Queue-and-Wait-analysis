"""
QueueX — Queue Detector
Uses DBSCAN clustering on tracked person positions to autonomously discover
queue formations. No hardcoded Regions of Interest.

How it works:
1. Collect the centroid positions of all tracked people
2. Filter for stationary people (low velocity = standing in line)
3. Run DBSCAN to find spatial clusters
4. Each cluster is a potential queue
5. Wrap each cluster in a Convex Hull → dynamic queue boundary polygon
"""

import numpy as np
from sklearn.cluster import DBSCAN
from scipy.spatial import ConvexHull
from collections import defaultdict
import time


class QueueDetector:
    def __init__(
        self,
        eps: float = 0.12,
        min_samples: int = 2,
        velocity_threshold: float = 0.030,
        history_length: int = 30,
        calibration_frames: int = 10,
    ):
        """
        Args:
            eps: DBSCAN max distance between points to be neighbors (normalized 0-1)
            min_samples: DBSCAN minimum points to form a cluster
            velocity_threshold: Max movement per frame to be considered "stationary"
            history_length: Number of past positions to keep per track
            calibration_frames: Frames to collect before first queue detection
        """
        self.eps = eps
        self.min_samples = min_samples
        self.velocity_threshold = velocity_threshold
        self.history_length = history_length
        self.calibration_frames = calibration_frames

        # Track position history: {track_id: [(x, y, timestamp), ...]}
        self.trajectories = defaultdict(list)
        self.frame_count = 0
        self.detected_queues = []  # List of queue polygons
        self.is_calibrated = False

    def force_recalibrate(self):
        """Force queue redetection."""
        self.trajectories.clear()
        self.detected_queues = []
        self.is_calibrated = False
        self.frame_count = 0

    def update_trajectories(self, tracks: list, frame_width: int, frame_height: int):
        """
        Update trajectory history with new track positions.
        Coordinates are normalized to 0-1 range for resolution independence.

        Args:
            tracks: List of [x1, y1, x2, y2, track_id, conf, cls, ...]
            frame_width: Video frame width in pixels
            frame_height: Video frame height in pixels
        """
        self.frame_count += 1
        current_time = time.time()

        active_ids = set()
        for track in tracks:
            # track is [x1, y1, x2, y2, display_id, conf, raw_id]
            track_id = int(track[6])
            active_ids.add(track_id)

            # Calculate normalized centroid
            x_center = ((track[0] + track[2]) / 2) / frame_width
            y_center = ((track[1] + track[3]) / 2) / frame_height

            self.trajectories[track_id].append((x_center, y_center, current_time))

            # Keep only recent history
            if len(self.trajectories[track_id]) > self.history_length:
                self.trajectories[track_id] = self.trajectories[track_id][
                    -self.history_length :
                ]

        # Clean up old tracks that haven't been seen
        stale_ids = [
            tid for tid in self.trajectories if tid not in active_ids
        ]
        for tid in stale_ids:
            if len(self.trajectories[tid]) > 0:
                last_time = self.trajectories[tid][-1][2]
                if current_time - last_time > 5.0:  # 5 seconds timeout
                    del self.trajectories[tid]

    def _get_stationary_points(self) -> list:
        """
        Filter trajectories to only include stationary people.
        A person is stationary if their average velocity is below threshold.
        Returns list of (x, y, track_id) tuples.
        """
        stationary = []

        for track_id, positions in self.trajectories.items():
            if len(positions) < 5:
                continue

            # Calculate average velocity over last 5 positions
            recent = positions[-5:]
            velocities = []
            for i in range(1, len(recent)):
                dx = recent[i][0] - recent[i - 1][0]
                dy = recent[i][1] - recent[i - 1][1]
                velocity = np.sqrt(dx**2 + dy**2)
                velocities.append(velocity)

            avg_velocity = np.mean(velocities) if velocities else 0

            if avg_velocity < self.velocity_threshold:
                # Use the most recent position
                x, y, _ = positions[-1]
                stationary.append((x, y, track_id))

        return stationary

    def detect_queues(self) -> list:
        """
        Run DBSCAN clustering on stationary person positions to find queues.
        Returns list of queue dicts, each containing:
        - polygon: list of [x, y] normalized coordinates (Convex Hull)
        - center: [x, y] centroid of the queue
        - person_count: number of people in this queue cluster
        - track_ids: list of track IDs belonging to this queue
        """
        # Don't detect during calibration period
        if self.frame_count < self.calibration_frames:
            return self.detected_queues

        stationary = self._get_stationary_points()

        if len(stationary) < self.min_samples:
            # Fallback: use current position of all active trajectories
            stationary = []
            for tid, pos in self.trajectories.items():
                if pos:
                    x, y, _ = pos[-1]
                    stationary.append((x, y, tid))

        if len(stationary) < self.min_samples:
            return self.detected_queues

        # Extract just the (x, y) coordinates for clustering
        points = np.array([(s[0], s[1]) for s in stationary])
        track_ids_list = [s[2] for s in stationary]

        # Run DBSCAN
        clustering = DBSCAN(eps=self.eps, min_samples=self.min_samples).fit(points)
        labels = clustering.labels_

        # Find unique clusters (ignore noise label -1)
        unique_labels = set(labels)
        unique_labels.discard(-1)

        if not unique_labels and len(points) >= 2:
            # Single cluster fallback if DBSCAN labels all as noise
            labels = np.zeros(len(points), dtype=int)
            unique_labels = {0}
        elif not unique_labels:
            return self.detected_queues

        queues = []

        for label in unique_labels:
            # Get points belonging to this cluster
            mask = labels == label
            cluster_points = points[mask]
            cluster_ids = [track_ids_list[i] for i, m in enumerate(mask) if m]

            if len(cluster_points) < 3:
                # Need at least 3 points for a Convex Hull
                # Create a simple bounding box instead
                min_x, min_y = cluster_points.min(axis=0)
                max_x, max_y = cluster_points.max(axis=0)
                # Add padding
                pad = 0.03
                polygon = [
                    [min_x - pad, min_y - pad],
                    [max_x + pad, min_y - pad],
                    [max_x + pad, max_y + pad],
                    [min_x - pad, max_y + pad],
                ]
            else:
                try:
                    hull = ConvexHull(cluster_points)
                    polygon = [
                        [float(cluster_points[i][0]), float(cluster_points[i][1])]
                        for i in hull.vertices
                    ]
                    # Add padding to the polygon
                    center = np.mean(cluster_points, axis=0)
                    padded_polygon = []
                    for p in polygon:
                        dx = p[0] - center[0]
                        dy = p[1] - center[1]
                        padded_polygon.append([
                            float(p[0] + dx * 0.2),
                            float(p[1] + dy * 0.2),
                        ])
                    polygon = padded_polygon
                except Exception:
                    continue

            center = [float(np.mean(cluster_points[:, 0])),
                       float(np.mean(cluster_points[:, 1]))]

            queues.append({
                "polygon": polygon,
                "center": center,
                "person_count": len(cluster_points),
                "track_ids": cluster_ids,
            })

        # Sort by person count descending (largest queue first)
        queues.sort(key=lambda q: q["person_count"], reverse=True)

        if queues:
            self.is_calibrated = True
            self.detected_queues = queues

        return self.detected_queues

    def is_point_in_polygon(self, x: float, y: float, polygon: list) -> bool:
        """
        Ray casting algorithm to check if point (x, y) is inside a polygon.
        Works with normalized coordinates (0-1).
        """
        n = len(polygon)
        if n < 3:
            return False

        inside = False
        p1x, p1y = polygon[0]

        for i in range(1, n + 1):
            p2x, p2y = polygon[i % n]
            if y > min(p1y, p2y):
                if y <= max(p1y, p2y):
                    if x <= max(p1x, p2x):
                        if p1y != p2y:
                            xinters = (y - p1y) * (p2x - p1x) / (p2y - p1y) + p1x
                        if p1x == p2x or x <= xinters:
                            inside = not inside
            p1x, p1y = p2x, p2y

        return inside

    def get_queue_for_person(self, norm_x: float, norm_y: float) -> int:
        """
        Determine which queue (if any) a person belongs to.
        Returns queue index (0-based) or -1 if not in any queue.
        """
        for i, queue in enumerate(self.detected_queues):
            if self.is_point_in_polygon(norm_x, norm_y, queue["polygon"]):
                return i
        return -1

    def get_queue_movement_stats(self) -> dict:
        """
        Calculate queue movement statistics.
        Returns dict with movement info per queue.
        """
        stats = {}
        for i, queue in enumerate(self.detected_queues):
            moving_count = 0
            stationary_count = 0

            for track_id in queue["track_ids"]:
                if track_id in self.trajectories:
                    positions = self.trajectories[track_id]
                    if len(positions) >= 3:
                        recent = positions[-3:]
                        dx = recent[-1][0] - recent[0][0]
                        dy = recent[-1][1] - recent[0][1]
                        velocity = np.sqrt(dx**2 + dy**2)

                        if velocity > self.velocity_threshold:
                            moving_count += 1
                        else:
                            stationary_count += 1

            stats[i] = {
                "moving": moving_count,
                "stationary": stationary_count,
                "total": moving_count + stationary_count,
                "status": "Advancing" if moving_count > stationary_count else "Stationary",
            }

        return stats
