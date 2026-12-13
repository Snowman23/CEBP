package ro.upb.cebp.mcpagent.agent;

import org.springframework.stereotype.Service;
import ro.upb.cebp.mcpagent.config.McpAgentProperties;
import ro.upb.cebp.mcpagent.dto.AgentInvestigationRunDto;

import java.time.Instant;
import java.util.ArrayDeque;
import java.util.ArrayList;
import java.util.Deque;
import java.util.List;
import java.util.Optional;

/**
 * Thread-safe bounded history store for recent autonomous AI agent investigation runs.
 */
@Service
public class AgentInvestigationLogService {

    private final int maxHistorySize;
    private final Deque<AgentInvestigationRunDto> runs = new ArrayDeque<>();

    public AgentInvestigationLogService(McpAgentProperties properties) {
        this.maxHistorySize = Math.max(1, properties.agent().maxHistorySize());
    }

    public synchronized void record(AgentInvestigationRunDto run) {
        if (run == null) {
            return;
        }
        runs.addFirst(run);
        while (runs.size() > maxHistorySize) {
            runs.removeLast();
        }
    }

    public synchronized List<AgentInvestigationRunDto> listRuns() {
        return new ArrayList<>(runs);
    }

    public synchronized Optional<Instant> lastRunAt() {
        AgentInvestigationRunDto first = runs.peekFirst();
        return first != null ? Optional.ofNullable(first.timestamp()) : Optional.empty();
    }

    public synchronized int count() {
        return runs.size();
    }
}
