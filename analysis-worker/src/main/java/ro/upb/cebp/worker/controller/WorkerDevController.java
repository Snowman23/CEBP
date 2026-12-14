package ro.upb.cebp.worker.controller;

import io.swagger.v3.oas.annotations.Operation;
import io.swagger.v3.oas.annotations.tags.Tag;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.events.AnalyticalJobMessage;
import ro.upb.cebp.common.events.AnalyticalResultMessage;
import ro.upb.cebp.common.fixtures.SampleTransitFixtures;
import ro.upb.cebp.worker.service.AnalyticalJobProcessor;

/**
 * Development-only tooling: runs a fixture job through the regular {@link AnalyticalJobProcessor}.
 * Fixture data is created here and never used by the production Kafka consumption path.
 */
@RestController
@RequestMapping("/api/v1")
@Tag(name = "Analysis Worker Pool Control")
public class WorkerDevController {

    private final AnalyticalJobProcessor jobProcessor;

    public WorkerDevController(AnalyticalJobProcessor jobProcessor) {
        this.jobProcessor = jobProcessor;
    }

    @PostMapping("/dev/inject-job")
    @Operation(summary = "[Member 3 Standalone Dev Tool] Execute a sample analytical job directly without needing Worker Manager")
    public AnalyticalResultMessage devInjectJob(
            @RequestParam(required = false) String routeId,
            @RequestParam(required = false) TransitSource source) {
        TransitSource effectiveSource = (source != null && source.isOperationalFeed())
                ? source
                : TransitSource.TFNSW;
        String effectiveRoute = (routeId == null || routeId.isBlank())
                ? SampleTransitFixtures.defaultRouteFor(effectiveSource)
                : routeId.trim();
        AnalyticalJobMessage sample = SampleTransitFixtures.sampleAnalyticalJob(effectiveSource, effectiveRoute);
        return jobProcessor.process(sample);
    }

    AnalyticalResultMessage devInjectJob(String routeId) {
        return devInjectJob(routeId, null);
    }
}
