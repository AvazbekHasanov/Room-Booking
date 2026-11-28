class OccupancyTracker:
    """Confirms presence from model results. One missed frame does not mean vacant."""

    def __init__(self, absence_grace_seconds, observation_interval_seconds, detection_interval_seconds):
        self.absence_grace_seconds = absence_grace_seconds
        self.observation_interval_seconds = observation_interval_seconds
        self.detection_interval_seconds = detection_interval_seconds
        self.state = None
        self.absent_since = None
        self.last_sent_at = None

    def update(self, person_present, now):
        if person_present:
            self.absent_since = None
            if self.state != "occupied":
                self.state = "occupied"
                self.last_sent_at = now
                return "PERSON_DETECTED", "STATE_CHANGE"
            if now - self.last_sent_at >= self.observation_interval_seconds:
                self.last_sent_at = now
                return "PERSON_DETECTED", "PERIODIC"
            return None, None

        if self.state == "occupied":
            if self.absent_since is None:
                self.absent_since = now
                return None, None
            if now - self.absent_since >= self.absence_grace_seconds:
                self.state = "vacant"
                self.absent_since = None
                self.last_sent_at = now
                return "PERSON_LEFT", "STATE_CHANGE"
            return None, None

        if self.state is None:
            if self.absent_since is None:
                self.absent_since = now
                return None, None
            if now - self.absent_since >= self.detection_interval_seconds:
                self.state = "vacant"
                self.absent_since = None
                self.last_sent_at = now
                return "PERSON_LEFT", "STATE_CHANGE"
            return None, None

        if self.last_sent_at and now - self.last_sent_at >= self.observation_interval_seconds:
            self.last_sent_at = now
            return "PERSON_LEFT", "PERIODIC"
        return None, None
