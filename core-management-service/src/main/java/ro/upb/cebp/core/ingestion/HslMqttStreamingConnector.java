package ro.upb.cebp.core.ingestion;

import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.annotation.PreDestroy;
import org.eclipse.paho.client.mqttv3.*;
import org.eclipse.paho.client.mqttv3.persist.MemoryPersistence;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.core.service.SourceService;
import ro.upb.cebp.core.service.TransitEventStore;

import java.time.Instant;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;

@Component
public class HslMqttStreamingConnector implements StreamingTransitConnector {
    private final SourceService sources;
    private final TransitEventStore store;
    private final TransitNormalizer normalizer;
    private final ObjectMapper mapper;
    private final String broker;
    private MqttClient client;
    private final FixedWindowRateLimiter limiter = new FixedWindowRateLimiter();
    private final AtomicLong dropped = new AtomicLong();

    public HslMqttStreamingConnector(SourceService sources, TransitEventStore store, TransitNormalizer normalizer,
            ObjectMapper mapper, @Value("${cebp.hsl.mqtt-broker-url}") String broker) {
        this.sources = sources;
        this.store = store;
        this.normalizer = normalizer;
        this.mapper = mapper;
        this.broker = broker;
    }

    @Override
    public TransitSource source() {
        return TransitSource.HSL;
    }

    @Override
    public String displayName() {
        return "Helsinki Regional Transport (Helsinki)";
    }

    @Override
    public String endpointSummary() {
        return "mqtt://mqtt.hsl.fi:1883 (/hfp/v2/journey/ongoing/vp/#)";
    }

    @Override
    public String protocol() {
        return "MQTT_JSON";
    }

    @Override
    public synchronized void maintainConnection() {
        var source = sources.get(TransitSource.HSL);
        if (!source.enabled) {
            close();
            return;
        }
        if (client != null && client.isConnected()) {
            return;
        }
        if (source.nextAttemptAt != null && source.nextAttemptAt.isAfter(Instant.now())) {
            return;
        }
        try {
            close();
            client = new MqttClient(broker, "cebp-core-" + UUID.randomUUID(), new MemoryPersistence());
            client.setCallback(new MqttCallback() {
                public void connectionLost(Throwable cause) {
                    sources.report(TransitSource.HSL, "ERROR", "MQTT connection lost; reconnect scheduled");
                }
                public void deliveryComplete(IMqttDeliveryToken token) {}
                public void messageArrived(String topic, MqttMessage message) {
                    accept(topic, message.getPayload());
                }
            });
            var options = new MqttConnectOptions();
            options.setConnectionTimeout(5);
            options.setKeepAliveInterval(30);
            options.setCleanSession(true);
            client.connect(options);
            client.subscribe("/hfp/v2/journey/ongoing/vp/#", 0);
            sources.report(TransitSource.HSL, "LIVE", null);
        } catch (Exception e) {
            sources.report(TransitSource.HSL, "ERROR", "MQTT connect/subscribe failed; retry scheduled");
        }
    }

    public void accept(String topic, byte[] payload) {
        try {
            var source = sources.get(TransitSource.HSL);
            if (!source.enabled) {
                return;
            }
            if (!limiter.allow(Instant.now().getEpochSecond(), source.rateLimit)) {
                dropped.incrementAndGet();
                return;
            }
            if (payload.length > 65536) {
                throw new IllegalArgumentException("MQTT payload too large");
            }
            store.save(normalizer.hsl(mapper.readTree(payload), topic, Instant.now()));
        } catch (Exception e) {
            sources.report(TransitSource.HSL, "DEGRADED",
                    "Invalid MQTT payload or persistence failure: " + e.getClass().getSimpleName());
        }
    }

    @Override
    public Long droppedMessages() {
        return dropped.get();
    }

    @PreDestroy
    public synchronized void close() {
        if (client == null) {
            return;
        }
        try {
            if (client.isConnected()) {
                client.disconnectForcibly(100, 100);
            }
            client.close();
        } catch (MqttException ignored) {
            /* Shutdown remains best effort; next connect creates a fresh client. */
        } finally {
            client = null;
        }
    }
}
