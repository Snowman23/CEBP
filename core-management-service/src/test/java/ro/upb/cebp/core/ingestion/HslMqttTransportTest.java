package ro.upb.cebp.core.ingestion;

import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import ro.upb.cebp.core.service.*;
import ro.upb.cebp.core.domain.MonitoredSourceEntity;
import ro.upb.cebp.common.enums.TransitSource;
import java.net.*;
import java.io.*;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.*;
import static org.mockito.Mockito.*;

/** Minimal local MQTT broker verifies Paho CONNECT, SUBSCRIBE and incoming PUBLISH. */
class HslMqttTransportTest {
    byte[] packet(InputStream input) throws IOException {
        if (input.read() < 0) throw new EOFException();
        int length = 0, multiplier = 1, digit;
        do { digit = input.read(); if (digit < 0) throw new EOFException(); length += (digit & 127) * multiplier; multiplier *= 128; } while ((digit & 128) != 0);
        return input.readNBytes(length);
    }
    void send(OutputStream out, int header, byte[] body) throws IOException {
        out.write(header); int n = body.length;
        do { int digit = n % 128; n /= 128; out.write(n > 0 ? digit | 128 : digit); } while (n > 0);
        out.write(body); out.flush();
    }
    @Test void receivesAndNormalizesMqttPublish() throws Exception {
        var sources = mock(SourceService.class); var store = mock(TransitEventStore.class);
        when(sources.get(TransitSource.HSL)).thenReturn(new MonitoredSourceEntity(TransitSource.HSL, true, "HSL", "local"));
        try (var server = new ServerSocket(0, 1, InetAddress.getLoopbackAddress());
             var executor = Executors.newVirtualThreadPerTaskExecutor()) {
            var release = new CountDownLatch(1);
            var broker = executor.submit(() -> {
                try (var socket = server.accept()) {
                    socket.setSoTimeout(5000); var in = socket.getInputStream(); var out = socket.getOutputStream();
                    packet(in); send(out, 0x20, new byte[]{0, 0});
                    byte[] subscription = packet(in); send(out, 0x90, new byte[]{subscription[0], subscription[1], 0});
                    byte[] topic = "/hfp/v2/journey/ongoing/vp/bus/0012/00005/#".getBytes(StandardCharsets.UTF_8);
                    var body = new ByteArrayOutputStream(); var data = new DataOutputStream(body);
                    data.writeShort(topic.length); data.write(topic);
                    data.write("{\"VP\":{\"desi\":\"550\",\"tst\":\"2026-11-15T10:00:00Z\",\"dl\":-90}}".getBytes(StandardCharsets.UTF_8));
                    send(out, 0x30, body.toByteArray()); release.await(5, TimeUnit.SECONDS);
                }
                return null;
            });
            var connector = new HslMqttStreamingConnector(sources, store, new TransitNormalizer(), new ObjectMapper(),
                    "tcp://127.0.0.1:" + server.getLocalPort());
            try {
                connector.maintainConnection();
                verify(store, timeout(5000)).save(argThat(event -> event.source() == TransitSource.HSL && event.delaySeconds() == 90));
                verify(sources).report(TransitSource.HSL, "LIVE", null);
            } finally { release.countDown(); connector.close(); }
            broker.get(5, TimeUnit.SECONDS);
        }
    }
}
