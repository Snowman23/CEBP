package ro.upb.cebp.workermanager.autoscaler;

import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.time.Clock;
import java.time.Duration;
import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicLong;

/** Tracks in-memory job queue depth, sliding completion throughput, failures and 5-minute latency samples. */
@Service
public class WorkloadMetricsTracker {
    private static final int MAX_LATENCY_SAMPLES = 2000;
    private static final Duration LATENCY_WINDOW = Duration.ofMinutes(5);
    private static final Duration THROUGHPUT_WINDOW = Duration.ofSeconds(10);

    private final Clock clock;
    private final Instant startedAt;
    private final Set<String> pendingJobIds = ConcurrentHashMap.newKeySet();
    private final ArrayDeque<LatencySample> latencySamples = new ArrayDeque<>();
    private final ArrayDeque<Instant> completionTimestamps = new ArrayDeque<>();
    private final AtomicLong completedTotal = new AtomicLong();
    private final AtomicLong failedTotal = new AtomicLong();

    @Autowired
    public WorkloadMetricsTracker() {
        this(Clock.systemUTC());
    }

    public WorkloadMetricsTracker(Clock clock) {
        this.clock = clock == null ? Clock.systemUTC() : clock;
        this.startedAt = this.clock.instant();
    }

    public void jobDispatched(String jobId) { pendingJobIds.add(jobId); }
    public int pendingJobs() { return pendingJobIds.size(); }
    public long completedTotal() { return completedTotal.get(); }
    public long failedTotal() { return failedTotal.get(); }

    public void jobCompleted(String jobId, Long durationMs) {
        if (!pendingJobIds.remove(jobId)) return;
        Instant now = clock.instant();
        completedTotal.incrementAndGet();
        synchronized (completionTimestamps) {
            completionTimestamps.addLast(now);
            pruneCompletionsLocked(now);
        }
        if (durationMs != null && durationMs >= 0) {
            synchronized (latencySamples) {
                pruneLatencyLocked(now);
                latencySamples.addLast(new LatencySample(now, durationMs.doubleValue()));
                while (latencySamples.size() > MAX_LATENCY_SAMPLES) latencySamples.removeFirst();
            }
        }
    }

    /** Counts an attempt failure; leave it pending while retries remain. */
    public void jobAttemptFailed() { failedTotal.incrementAndGet(); }
    public void jobMovedToDlq(String jobId) { pendingJobIds.remove(jobId); }

    public double percentile(int percentile) {
        Instant now = clock.instant();
        ArrayList<Double> samples;
        synchronized (latencySamples) {
            pruneLatencyLocked(now);
            if (latencySamples.isEmpty()) return 0;
            samples = new ArrayList<>(latencySamples.size());
            for (LatencySample sample : latencySamples) {
                samples.add(sample.durationMs());
            }
        }
        Collections.sort(samples);
        int index = (int) Math.ceil(percentile / 100.0 * samples.size()) - 1;
        return samples.get(Math.max(0, Math.min(samples.size() - 1, index)));
    }

    public double throughputJobsPerSecond() {
        Instant now = clock.instant();
        int recentCompletions;
        synchronized (completionTimestamps) {
            pruneCompletionsLocked(now);
            recentCompletions = completionTimestamps.size();
        }
        double elapsedSeconds = Duration.between(startedAt, now).toMillis() / 1000.0;
        double windowSeconds = Math.max(1.0, Math.min(THROUGHPUT_WINDOW.toSeconds(), elapsedSeconds));
        return recentCompletions / windowSeconds;
    }

    private void pruneLatencyLocked(Instant now) {
        Instant cutoff = now.minus(LATENCY_WINDOW);
        while (!latencySamples.isEmpty() && latencySamples.peekFirst().recordedAt().isBefore(cutoff)) {
            latencySamples.removeFirst();
        }
    }

    private void pruneCompletionsLocked(Instant now) {
        Instant cutoff = now.minus(THROUGHPUT_WINDOW);
        while (!completionTimestamps.isEmpty() && !completionTimestamps.peekFirst().isAfter(cutoff)) {
            completionTimestamps.removeFirst();
        }
    }

    private record LatencySample(Instant recordedAt, double durationMs) { }
}
