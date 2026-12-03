package ro.upb.cebp.core.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.web.bind.annotation.*;
import ro.upb.cebp.common.dto.*;
import ro.upb.cebp.common.enums.*;
import ro.upb.cebp.core.service.*;
import ro.upb.cebp.core.ingestion.HslMqttStreamingConnector;
import java.util.*;

@RestController
@RequestMapping("/api/v1")
@Tag(name = "Core Management & Transit Ingestion", description = "Persistent sources, ingestion and operational proposals")
public class CoreManagementController {
    private final OperationalProposalService proposals; private final ProposalExecutionService execution;
    private final SourceService sources; private final IngestionService ingestion;
    private final TransitEventStore store; private final HslMqttStreamingConnector hsl;
    public CoreManagementController(OperationalProposalService proposals, ProposalExecutionService execution,
            SourceService sources, IngestionService ingestion, TransitEventStore store, HslMqttStreamingConnector hsl) {
        this.proposals = proposals; this.execution = execution; this.sources = sources;
        this.ingestion = ingestion; this.store = store; this.hsl = hsl;
    }
    @GetMapping("/sources") @Operation(summary = "List persisted source status and ingestion counters")
    public List<SourceStatusDto> getSources() { return sources.list(); }
    @PostMapping("/sources/{source}/toggle") @Operation(summary = "Enable/disable a source and set its MQTT events-per-second limit")
    public SourceStatusDto toggle(@PathVariable TransitSource source, @RequestParam(required = false) Boolean enabled,
            @RequestParam(required = false) Integer rateLimit) { return sources.toggle(source, enabled, rateLimit); }
    @GetMapping("/sources/{source}/diagnostics") @Operation(summary = "Inspect source errors, retries and rate limit")
    public Map<String, Object> diagnostics(@PathVariable TransitSource source) {
        var s = sources.get(source); var result = new LinkedHashMap<String, Object>();
        result.put("source", source); result.put("lastError", s.lastError); result.put("lastAttemptAt", s.lastAttemptAt);
        result.put("nextAttemptAt", s.nextAttemptAt); result.put("consecutiveFailures", s.consecutiveFailures);
        result.put("eventsPerSecondLastMinute", store.rate(source));
        result.put("rateLimit", s.rateLimit); result.put("mqttDroppedThisProcess", hsl.droppedMessages()); return result;
    }
    @PostMapping("/sources/{source}/poll") @Operation(summary = "Poll an enabled HTTP source now, respecting retry backoff")
    public List<SourceStatusDto> poll(@PathVariable TransitSource source) { ingestion.poll(source); return sources.list(); }
    @GetMapping("/ingest/status") @Operation(summary = "Read persisted event and Kafka delivery counts")
    public Map<String, Long> status() { return store.status(); }
    @GetMapping("/ingest/pending") @Operation(summary = "Inspect up to 20 pending Kafka deliveries and retry errors")
    public List<Map<String, Object>> pending() { return store.pending(); }
    @PostMapping("/ingest/simulate-burst") @Operation(summary = "Persist synthetic events and attempt confirmed Kafka delivery")
    public Map<String, Object> simulateBurst(@RequestParam(defaultValue = "50") int eventCount,
            @RequestParam(defaultValue = "true") boolean sydneyOnly) { return ingestion.burst(eventCount, sydneyOnly); }
    @GetMapping("/proposals") @Operation(summary = "List operational proposals newest first")
    public List<OperationalProposalDto> listProposals() { return proposals.listProposals(); }
    @PostMapping("/proposals") @Operation(summary = "Create a pending operational proposal")
    public OperationalProposalDto createProposal(@RequestBody CreateProposalRequest request) { return proposals.createProposal(request); }
    @PostMapping("/proposals/{proposalId}/status") @Operation(summary = "Approve or reject a pending proposal")
    public OperationalProposalDto updateProposalStatus(@PathVariable String proposalId, @RequestParam ProposalStatus status) {
        var dto = proposals.updateProposalStatus(proposalId, status);
        return status == ProposalStatus.APPROVED ? execution.execute(proposalId) : dto;
    }
    @PostMapping("/proposals/{proposalId}/approve") @Operation(summary = "Approve and submit scaling or replay to Worker Manager")
    public OperationalProposalDto approve(@PathVariable String proposalId) { return updateProposalStatus(proposalId, ProposalStatus.APPROVED); }
    @PostMapping("/proposals/{proposalId}/reject") @Operation(summary = "Reject a pending proposal")
    public OperationalProposalDto reject(@PathVariable String proposalId) { return updateProposalStatus(proposalId, ProposalStatus.REJECTED); }
    @GetMapping("/proposals/{proposalId}/execution") @Operation(summary = "Inspect action delivery attempts and errors")
    public Map<String, Object> execution(@PathVariable String proposalId) { return execution.status(proposalId); }
}
