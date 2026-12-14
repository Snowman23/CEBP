package ro.upb.cebp.core.service;

import org.springframework.stereotype.Component;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;
import ro.upb.cebp.common.dto.*;
import ro.upb.cebp.common.enums.ProposalType;
import com.fasterxml.jackson.databind.JsonNode;
import java.net.http.HttpClient;
import java.time.Duration;

@Component
public class WorkerManagerClient {
    private final RestClient client;
    public WorkerManagerClient(@Value("${cebp.worker-manager.base-url:http://localhost:8082}") String base) {
        var factory = new JdkClientHttpRequestFactory(HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(3)).build());
        factory.setReadTimeout(Duration.ofSeconds(5));
        client = RestClient.builder().baseUrl(base).requestFactory(factory).build();
    }
    public void execute(OperationalProposalDto proposal) {
        boolean scale = proposal.proposalType() == ProposalType.SCALE_WORKERS;
        var response = client.post().uri(scale ? "/api/v1/scaling/trigger" : "/api/v1/jobs/replay")
                .header("Idempotency-Key", proposal.proposalId())
                .body(scale ? new ScaleWorkerPoolRequest(proposal.requestedWorkerCount(), proposal.reason()) : proposal.targetJobIds())
                .retrieve().body(JsonNode.class);
        if (response == null) throw new IllegalStateException("Worker Manager returned an empty response");
        if (scale && !(response.path("decision").asText().startsWith("Scaled to " + proposal.requestedWorkerCount() + " workers")
                || response.path("decision").asText().startsWith("Scaled/requested " + proposal.requestedWorkerCount() + " workers:")))
            throw new IllegalStateException("Worker Manager did not confirm scaling");
        if (!scale && !"REQUEUED_TO_KAFKA".equals(response.path("status").asText()))
            throw new IllegalStateException("Worker Manager did not accept replay");
    }
}
