package ro.upb.cebp.core.ingestion;

/** Per-process MQTT admission limit. Excess live messages are deliberately sampled out. */
public class FixedWindowRateLimiter {
    private long window = Long.MIN_VALUE;
    private int accepted;
    public synchronized boolean allow(long epochSecond, int limit) {
        if (window != epochSecond) { window = epochSecond; accepted = 0; }
        if (accepted >= limit) return false;
        accepted++; return true;
    }
}
