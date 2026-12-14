package ro.upb.cebp.mcpagent.mcp;

import jakarta.annotation.PreDestroy;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.context.SmartLifecycle;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.server.ResponseStatusException;
import org.springframework.web.servlet.mvc.method.annotation.SseEmitter;
import ro.upb.cebp.mcpagent.config.McpAgentProperties;

import java.io.IOException;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicLong;
import java.util.concurrent.atomic.AtomicReference;
import java.util.concurrent.locks.ReentrantLock;

/**
 * Tracks active Remote MCP SSE sessions ({@code sessionId -> SseEmitter}) and delivers
 * JSON-RPC responses and periodic keepalive comments using virtual-thread-safe {@link ReentrantLock}s.
 */
@Component
public class McpSessionRegistry implements SmartLifecycle {

    private static final Logger log = LoggerFactory.getLogger(McpSessionRegistry.class);

    private record SessionHandle(
            String sessionId,
            SseEmitter emitter,
            ReentrantLock sendLock,
            AtomicLong lastActivityEpochMs,
            AtomicReference<String> clientName
    ) {
    }

    private final ConcurrentHashMap<String, SessionHandle> sessions = new ConcurrentHashMap<>();
    private final AtomicBoolean running = new AtomicBoolean(false);
    private final int maxSseSessions;
    private final long sseSessionIdleTimeoutMs;

    public McpSessionRegistry() {
        this(50, 1800000L);
    }

    @Autowired
    public McpSessionRegistry(McpAgentProperties properties) {
        this(properties.mcp().maxSseSessions(), properties.mcp().sseSessionIdleTimeoutMs());
    }

    McpSessionRegistry(int maxSseSessions, long sseSessionIdleTimeoutMs) {
        this.maxSseSessions = Math.max(1, maxSseSessions);
        this.sseSessionIdleTimeoutMs = Math.max(1000L, sseSessionIdleTimeoutMs);
    }

    public SseEmitter createSession() throws IOException {
        evictIdleSessions(System.currentTimeMillis());
        if (sessions.size() >= maxSseSessions) {
            throw new ResponseStatusException(
                    HttpStatus.SERVICE_UNAVAILABLE,
                    "Maximum active MCP SSE sessions reached (" + maxSseSessions + ")"
            );
        }

        String sessionId = UUID.randomUUID().toString();
        SseEmitter emitter = new SseEmitter(0L);
        SessionHandle handle = new SessionHandle(
                sessionId,
                emitter,
                new ReentrantLock(),
                new AtomicLong(System.currentTimeMillis()),
                new AtomicReference<>()
        );
        sessions.put(sessionId, handle);

        emitter.onCompletion(() -> sessions.remove(sessionId, handle));
        emitter.onTimeout(() -> {
            sessions.remove(sessionId, handle);
            emitter.complete();
        });
        emitter.onError(ex -> sessions.remove(sessionId, handle));

        handle.sendLock().lock();
        try {
            emitter.send(SseEmitter.event()
                    .name("endpoint")
                    .data("/mcp/message?sessionId=" + sessionId, MediaType.TEXT_PLAIN));
        } catch (IOException | IllegalStateException ex) {
            sessions.remove(sessionId, handle);
            throw ex;
        } finally {
            handle.sendLock().unlock();
        }
        log.debug("Opened MCP SSE session {}", sessionId);
        return emitter;
    }

    public boolean hasSession(String sessionId) {
        if (sessionId == null || sessionId.isBlank()) {
            return false;
        }
        return sessions.containsKey(sessionId);
    }

    public void setClientName(String sessionId, String clientName) {
        if (sessionId == null || sessionId.isBlank() || clientName == null || clientName.isBlank()) {
            return;
        }
        SessionHandle handle = sessions.get(sessionId);
        if (handle != null) {
            handle.clientName().set(clientName.trim());
            handle.lastActivityEpochMs().set(System.currentTimeMillis());
        }
    }

    public String getClientName(String sessionId) {
        if (sessionId == null || sessionId.isBlank()) {
            return null;
        }
        SessionHandle handle = sessions.get(sessionId);
        return handle != null ? handle.clientName().get() : null;
    }

    public boolean sendMessage(String sessionId, String compactJsonPayload) {
        if (sessionId == null || sessionId.isBlank()) {
            return false;
        }
        SessionHandle handle = sessions.get(sessionId);
        if (handle == null) {
            return false;
        }
        handle.sendLock().lock();
        try {
            handle.emitter().send(SseEmitter.event()
                    .name("message")
                    .data(compactJsonPayload, MediaType.TEXT_PLAIN));
            handle.lastActivityEpochMs().set(System.currentTimeMillis());
            return true;
        } catch (IOException | IllegalStateException ex) {
            log.debug("Closing unreachable MCP SSE session {}: {}", sessionId, ex.getMessage());
            sessions.remove(sessionId, handle);
            return false;
        } finally {
            handle.sendLock().unlock();
        }
    }

    @Scheduled(fixedDelayString = "${cebp.mcp.sse-keepalive-interval-ms:15000}")
    public void sendKeepalives() {
        long now = System.currentTimeMillis();
        evictIdleSessions(now);
        for (Map.Entry<String, SessionHandle> entry : sessions.entrySet()) {
            SessionHandle handle = entry.getValue();
            if (!handle.sendLock().tryLock()) {
                continue;
            }
            try {
                handle.emitter().send(SseEmitter.event().comment("keepalive"));
            } catch (IOException | IllegalStateException ex) {
                sessions.remove(entry.getKey(), handle);
            } finally {
                handle.sendLock().unlock();
            }
        }
    }

    private void evictIdleSessions(long nowEpochMs) {
        for (Map.Entry<String, SessionHandle> entry : sessions.entrySet()) {
            SessionHandle handle = entry.getValue();
            if (nowEpochMs - handle.lastActivityEpochMs().get() > sseSessionIdleTimeoutMs) {
                if (sessions.remove(entry.getKey(), handle)) {
                    log.debug("Evicting idle MCP SSE session {}", entry.getKey());
                    if (handle.sendLock().tryLock()) {
                        try {
                            handle.emitter().complete();
                        } catch (Exception ignored) {
                        } finally {
                            handle.sendLock().unlock();
                        }
                    }
                }
            }
        }
    }

    public int activeSessionCount() {
        return sessions.size();
    }

    @PreDestroy
    public void closeAllSessions() {
        for (Map.Entry<String, SessionHandle> entry : sessions.entrySet()) {
            SessionHandle handle = entry.getValue();
            if (sessions.remove(entry.getKey(), handle)) {
                handle.sendLock().lock();
                try {
                    handle.emitter().complete();
                } catch (Exception ignored) {
                } finally {
                    handle.sendLock().unlock();
                }
            }
        }
    }

    @Override
    public void start() {
        running.set(true);
    }

    @Override
    public void stop() {
        running.set(false);
        closeAllSessions();
    }

    @Override
    public boolean isRunning() {
        return running.get();
    }

    @Override
    public int getPhase() {
        // Stop before embedded web server graceful shutdown so open SSE streams complete immediately.
        return Integer.MAX_VALUE;
    }
}
