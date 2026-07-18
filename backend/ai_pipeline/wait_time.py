"""
QueueX — Wait Time Estimator
Uses Little's Law (L = λ × W) from Queuing Theory to PREDICT wait times,
not just measure them reactively.

How it works:
1. Track when each person enters the queue polygon (entry timestamp)
2. Track when each person leaves the queue polygon (service event)
3. Calculate Service Rate (λ) from rolling average of recent service events
4. Predict wait time for any person: W = position_in_queue / λ
5. Generate smart alerts when queue bottlenecks are detected

This is the BRAIN of QueueX — what separates us from every other team.
"""

import time
from collections import deque, OrderedDict
from typing import Optional


class WaitTimeEstimator:
    def __init__(
        self,
        service_window: int = 10,
        alert_queue_threshold: int = 8,
        alert_rate_threshold: float = 0.0167,  # Less than 1 per minute
        max_predicted_wait: float = 1800,  # Cap at 30 minutes
    ):
        """
        Args:
            service_window: Number of recent service events to average
            alert_queue_threshold: Queue length that triggers an alert
            alert_rate_threshold: Service rate below which triggers alert (customers/sec)
            max_predicted_wait: Maximum predicted wait time in seconds
        """
        self.service_window = service_window
        self.alert_queue_threshold = alert_queue_threshold
        self.alert_rate_threshold = alert_rate_threshold
        self.max_predicted_wait = max_predicted_wait

        # {track_id: entry_timestamp} — ordered by entry time
        self.entry_times = OrderedDict()

        # {track_id: exit_timestamp}
        self.exit_times = {}

        # Stability filter states
        self.potential_entries = {}  # {track_id: consecutive_frames_inside}
        self.potential_exits = {}    # {track_id: consecutive_frames_outside}

        # Rolling window of service durations (seconds)
        self.service_durations = deque(maxlen=service_window)

        # Derived metrics
        self.service_rate = 0.0  # Customers per second (λ)
        self.avg_service_time = 0.0  # Seconds per customer
        self.total_served = 0

        # Service event log — tracks counter crossings
        # [{"person_id": int, "wait_duration": float, "timestamp": float}, ...]
        self.service_events = deque(maxlen=50)

        # Queue speed — avg seconds between departures
        self._departure_times = deque(maxlen=20)
        self.queue_speed = 0.0  # Seconds between departures

        # Alert system
        self.alerts = []
        self._last_alert_time = 0
        self._alert_cooldown = 30  # Seconds between alerts

        # Calibration state
        self.is_calibrated = False
        self.calibration_status = "Waiting for data..."

        # Historical data for graphs
        self.history = []  # [{timestamp, queue_length, avg_wait, service_rate}, ...]
        self._last_history_time = 0

    def force_recalibrate(self):
        """Force the system to recalibrate by clearing service history."""
        self.service_durations.clear()
        self.avg_service_time = 0.0
        self.service_rate = 0.0
        self.is_calibrated = False
        self.calibration_status = "Recalibrating..."
        self.potential_entries.clear()
        self.potential_exits.clear()

    def simulate_alert(self):
        """Inject a fake alert for demonstration purposes."""
        alert = {
            "type": "simulated_rush",
            "severity": "critical",
            "message": "SIMULATED: Sudden influx of people detected",
            "action": "Deploy backup staff immediately",
            "timestamp": time.time(),
        }
        self.alerts.append(alert)
        if len(self.alerts) > 50:
            self.alerts = self.alerts[-50:]

    def person_entered_queue(self, track_id: int, display_id: int = -1):
        """Record when a person enters the queue."""
        # If they were marked for potential exit, cancel it since they are back
        if track_id in self.potential_exits:
            del self.potential_exits[track_id]

        if track_id not in self.entry_times:
            # Increment frames inside ROI
            self.potential_entries[track_id] = self.potential_entries.get(track_id, 0) + 1
            if self.potential_entries[track_id] >= 3:  # 3 frames to enter (~0.1s)
                self.entry_times[track_id] = time.time()
                del self.potential_entries[track_id]

    def person_left_queue(self, track_id: int, last_centroid: tuple = None, display_id: int = -1):
        """
        Record when a person leaves the queue (counter crossing / service event).
        Updates service rate, queue speed, logs the event, and writes to waiting_times.txt if they cross the door on the left.
        """
        if track_id in self.entry_times and track_id not in self.exit_times:
            exit_time = time.time()
            self.exit_times[track_id] = exit_time

            # Calculate actual wait duration (real time in frame)
            duration = exit_time - self.entry_times[track_id]

            # Only count reasonable durations (> 2 seconds, < 30 minutes)
            if 2.0 < duration < 1800.0:
                self.service_durations.append(duration)
                self.total_served += 1

                # Log the service event (counter crossing)
                self.service_events.append({
                    "person_id": display_id if display_id != -1 else track_id,
                    "wait_duration": round(duration, 1),
                    "timestamp": exit_time,
                })

                # Write to waiting_times.txt if they are near the door (left side, cx < 0.35)
                # Fallback to True if centroid is missing to ensure we log them
                is_near_door = True
                if last_centroid:
                    cx, cy = last_centroid
                    if cx >= 0.35:
                        is_near_door = False

                if is_near_door:
                    try:
                        with open("waiting_times.txt", "a") as f:
                            f.write(f"ID: {display_id if display_id != -1 else track_id}, Wait Time: {round(duration, 1)}s\n")
                    except Exception as e:
                        print(f"[ERROR] Failed to write to waiting_times.txt: {e}")

                # Track departure times for queue speed calculation
                self._departure_times.append(exit_time)
                if len(self._departure_times) >= 2:
                    intervals = [
                        self._departure_times[i] - self._departure_times[i - 1]
                        for i in range(1, len(self._departure_times))
                    ]
                    self.queue_speed = sum(intervals) / len(intervals)

                # Recalculate service rate
                if len(self.service_durations) >= 2:
                    self.avg_service_time = sum(self.service_durations) / len(
                        self.service_durations
                    )
                    self.service_rate = 1.0 / self.avg_service_time if self.avg_service_time > 0 else 0

                    if not self.is_calibrated:
                        self.is_calibrated = True
                        self.calibration_status = "Live Prediction Active"

            # Clean up entry time
            if track_id in self.entry_times:
                del self.entry_times[track_id]

    def get_wait_time(self, track_id: int, position: int = None, total_people: int = None) -> dict:
        """
        Get wait time info for a specific person.
        Returns dict with:
        - elapsed: How long they've already waited (seconds)
        - predicted_remaining: Estimated remaining wait (seconds)
        - predicted_total: Total predicted wait time (seconds)
        - position: Their position in the queue (1-based)
        """
        if track_id not in self.entry_times:
            return {
                "elapsed": 0,
                "predicted_remaining": 0,
                "predicted_total": 0,
                "position": 0,
            }

        if position is None:
            queue_ids = list(self.entry_times.keys())
            try:
                position = queue_ids.index(track_id) + 1
            except ValueError:
                position = len(queue_ids)

        if total_people is None:
            total_people = len(self.entry_times)

        # Real elapsed wait time — how long this person has actually been waiting in frame since entering
        actual_tracked = time.time() - self.entry_times[track_id]
        elapsed = max(0.0, actual_tracked)

        # Remaining wait time based on position in queue and service rate
        service_time = self.avg_service_time if (self.is_calibrated and self.avg_service_time > 0) else 25.0
        predicted_remaining = max(0.0, (position - 1) * service_time)
        predicted_remaining = min(predicted_remaining, self.max_predicted_wait)
        predicted_total = elapsed + predicted_remaining

        return {
            "elapsed": round(elapsed, 1),
            "predicted_remaining": round(predicted_remaining, 1),
            "predicted_total": round(predicted_total, 1),
            "position": position,
        }

    def get_queue_metrics(self, raw_to_position: dict = None) -> dict:
        """
        Get aggregate queue metrics for the dashboard.
        """
        current_time = time.time()
        queue_length = len(self.entry_times)

        # Calculate wait times for everyone currently in queue (real elapsed time)
        wait_times = []
        
        for track_id in self.entry_times:
            elapsed = current_time - self.entry_times[track_id]
            wait_times.append(max(0.0, elapsed))

        avg_wait = sum(wait_times) / len(wait_times) if wait_times else 0
        max_wait = max(wait_times) if wait_times else 0
        min_wait = min(wait_times) if wait_times else 0

        # Queue health score: higher is better (0-100)
        if queue_length > 0 and self.service_rate > 0:
            # Based on ratio of service rate to demand
            health = min(100, max(0, (self.service_rate * 60 / max(queue_length, 1)) * 100))
        elif queue_length == 0:
            health = 100
        else:
            health = 50  # Unknown — calibrating

        # Determine queue status
        if queue_length == 0:
            status = "Empty"
            status_color = "green"
        elif health >= 70:
            status = "Normal"
            status_color = "green"
        elif health >= 40:
            status = "Busy"
            status_color = "yellow"
        else:
            status = "Critical"
            status_color = "red"

        # Queue speed label
        if self.queue_speed > 0:
            queue_speed_label = f"Every {round(self.queue_speed, 0):.0f}s"
        else:
            queue_speed_label = "Measuring..."

        metrics = {
            "queue_length": queue_length,
            "avg_wait_time": round(avg_wait, 1),
            "max_wait_time": round(max_wait, 1),
            "min_wait_time": round(min_wait, 1),
            "total_served": self.total_served,
            "service_rate": round(self.service_rate, 4),
            "service_rate_per_min": round(self.service_rate * 60, 1),
            "avg_service_time": round(self.avg_service_time, 1),
            "health_score": round(health, 1),
            "status": status,
            "status_color": status_color,
            "is_calibrated": self.is_calibrated,
            "calibration_status": self.calibration_status,
            "queue_speed": round(self.queue_speed, 1),
            "queue_speed_label": queue_speed_label,
        }

        # Record history (every 2 seconds)
        if current_time - self._last_history_time >= 2.0:
            self.history.append({
                "timestamp": current_time,
                "queue_length": queue_length,
                "avg_wait_time": round(avg_wait, 1),
                "service_rate": round(self.service_rate * 60, 1),
                "health_score": round(health, 1),
            })
            # Keep last 500 data points
            if len(self.history) > 500:
                self.history = self.history[-500:]
            self._last_history_time = current_time

        return metrics

    def check_alerts(self) -> list:
        """
        Check for alert conditions and return new alerts.
        Uses cooldown to prevent alert spam.
        """
        current_time = time.time()
        new_alerts = []

        if current_time - self._last_alert_time < self._alert_cooldown:
            return new_alerts

        queue_length = len(self.entry_times)

        # Alert: Queue too long
        if queue_length > self.alert_queue_threshold:
            alert = {
                "type": "queue_long",
                "severity": "warning" if queue_length <= 15 else "critical",
                "message": f"Queue length is {queue_length} people",
                "action": "Consider opening another counter",
                "timestamp": current_time,
            }
            new_alerts.append(alert)
            self._last_alert_time = current_time

        # Alert: Service rate too slow
        if (
            self.is_calibrated
            and self.service_rate > 0
            and self.service_rate < self.alert_rate_threshold
            and queue_length > 3
        ):
            alert = {
                "type": "slow_service",
                "severity": "warning",
                "message": f"Service rate dropped to {round(self.service_rate * 60, 1)}/min",
                "action": "Staff may need assistance",
                "timestamp": current_time,
            }
            new_alerts.append(alert)
            self._last_alert_time = current_time

        # Alert: Long wait detected
        for track_id, entry_time in self.entry_times.items():
            wait = current_time - entry_time
            if wait > 600:  # > 10 minutes
                alert = {
                    "type": "long_wait",
                    "severity": "critical",
                    "message": f"Person #{track_id} waiting over {int(wait / 60)} minutes",
                    "action": "Immediate attention required",
                    "timestamp": current_time,
                }
                new_alerts.append(alert)
                self._last_alert_time = current_time
                break  # Only one long-wait alert at a time

        if new_alerts:
            self.alerts.extend(new_alerts)
            # Keep last 50 alerts
            if len(self.alerts) > 50:
                self.alerts = self.alerts[-50:]

        return new_alerts

    def update_calibration_status(self, frame_count: int, total_tracks: int):
        """Update the calibration status message for the UI."""
        if self.is_calibrated:
            self.calibration_status = "Live Prediction Active"
        elif total_tracks == 0:
            self.calibration_status = "Scanning for people..."
        elif len(self.service_durations) == 0:
            self.calibration_status = "Tracking queue flow..."
        elif len(self.service_durations) == 1:
            self.calibration_status = "Calibrating service rate (1 event)..."
        else:
            self.calibration_status = "Live Prediction Active"
            self.is_calibrated = True

    def cleanup_stale_entries(self, active_track_ids: set, last_centroids: dict = None, last_displays: dict = None):
        """Remove entries for tracks that are no longer being tracked."""
        tracked_ids = set(self.entry_times.keys()) | set(self.potential_entries.keys())
        stale = [tid for tid in tracked_ids if tid not in active_track_ids]
        
        for tid in stale:
            self.potential_exits[tid] = self.potential_exits.get(tid, 0) + 1
            
            if self.potential_exits[tid] >= 30:  # 30 frames to exit
                if tid in self.entry_times:
                    # Treat as a service event if they were in queue for > 5 seconds
                    elapsed = time.time() - self.entry_times[tid]
                    if elapsed > 5.0:
                        centroid = last_centroids.get(tid) if last_centroids else None
                        display_id = last_displays.get(tid, -1) if last_displays else -1
                        self.person_left_queue(tid, last_centroid=centroid, display_id=display_id)
                    else:
                        del self.entry_times[tid]
                
                if tid in self.potential_entries:
                    del self.potential_entries[tid]
                
                del self.potential_exits[tid]
            else:
                # Reset entry progress if they wander out before fully entering
                if tid in self.potential_entries:
                    del self.potential_entries[tid]
