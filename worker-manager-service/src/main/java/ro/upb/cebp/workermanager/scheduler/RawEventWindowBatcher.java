package ro.upb.cebp.workermanager.scheduler;

import org.springframework.kafka.annotation.KafkaListener;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import ro.upb.cebp.common.topics.KafkaTopics;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Consumes normalized events and emits route/source-coherent batches on size or a 5-second window. */
@Component
public class RawEventWindowBatcher {
    private static final int BATCH_SIZE = 25;
    private final JobDispatcher dispatcher;
    private final Map<String, List<NormalizedTransitEvent>> buffers = new LinkedHashMap<>();

    public RawEventWindowBatcher(JobDispatcher dispatcher) { this.dispatcher = dispatcher; }

    @KafkaListener(topics = KafkaTopics.TRANSIT_EVENTS_RAW, groupId = "worker-manager-raw-group")
    public void onRawTransitEvent(NormalizedTransitEvent event) { accept(event); }

    public void accept(NormalizedTransitEvent event) {
        if (event == null) return;
        List<NormalizedTransitEvent> readyBatch = null;
        synchronized (buffers) {
            String source = event.source() == null ? "UNKNOWN" : event.source().name();
            String route = event.routeId() == null ? "DEFAULT" : event.routeId();
            String key = source + ":" + route;
            List<NormalizedTransitEvent> buffer = buffers.computeIfAbsent(key, ignored -> new ArrayList<>());
            buffer.add(event);
            if (buffer.size() >= BATCH_SIZE) {
                readyBatch = List.copyOf(buffer);
                buffers.remove(key);
            }
        }
        if (readyBatch != null) {
            dispatchBatch(readyBatch);
        }
    }

    @Scheduled(fixedDelay = 5000)
    public void flushWindow() {
        List<List<NormalizedTransitEvent>> readyBatches = new ArrayList<>();
        synchronized (buffers) {
            for (List<NormalizedTransitEvent> buffer : buffers.values()) {
                if (buffer != null && !buffer.isEmpty()) {
                    readyBatches.add(List.copyOf(buffer));
                }
            }
            buffers.clear();
        }
        for (List<NormalizedTransitEvent> batch : readyBatches) {
            dispatchBatch(batch);
        }
    }

    public int bufferedKeyCount() {
        synchronized (buffers) {
            return buffers.size();
        }
    }

    private void dispatchBatch(List<NormalizedTransitEvent> batch) {
        NormalizedTransitEvent first = batch.getFirst();
        dispatcher.createAndDispatch(first.source(), first.routeId(), batch);
    }
}
