package ro.upb.cebp.worker.controller;

import jakarta.servlet.ServletException;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.mockito.Mockito;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import ro.upb.cebp.common.enums.JobType;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.common.events.AnalyticalJobMessage;
import ro.upb.cebp.common.events.AnalyticalResultMessage;
import ro.upb.cebp.common.events.NormalizedTransitEvent;
import ro.upb.cebp.common.fixtures.SampleTransitFixtures;
import ro.upb.cebp.worker.service.AnalyticalJobProcessor;

import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertNotNull;
import static org.junit.jupiter.api.Assertions.assertSame;
import static org.junit.jupiter.api.Assertions.assertThrows;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.mockito.ArgumentMatchers.any;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Standalone MockMvc tests (no Spring context) for the development job-injection endpoint. */
class WorkerDevControllerTest {

    private AnalyticalJobProcessor processor;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        processor = Mockito.mock(AnalyticalJobProcessor.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new WorkerDevController(processor)).build();
    }

    @Test
    void injectsAFixtureJobAndReturnsTheProcessorResult() throws Exception {
        AnalyticalResultMessage result = SampleTransitFixtures.sampleAnalyticalResult("worker-1");
        Mockito.when(processor.process(any())).thenReturn(result);

        mockMvc.perform(post("/api/v1/dev/inject-job").param("routeId", "333"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.resultId").value(result.resultId()))
                .andExpect(jsonPath("$.processedByWorkerId").value("worker-1"));
    }

    @Test
    void routeIdDefaultsToT1() throws Exception {
        Mockito.when(processor.process(any())).thenReturn(SampleTransitFixtures.sampleAnalyticalResult("worker-1"));

        mockMvc.perform(post("/api/v1/dev/inject-job")).andExpect(status().isOk());

        assertEquals("T1", processedJob().routeId());
    }

    @Test
    void delegatesAFixtureJobWithTheRequestedRouteToTheProcessor() throws Exception {
        Mockito.when(processor.process(any())).thenReturn(SampleTransitFixtures.sampleAnalyticalResult("worker-1"));

        mockMvc.perform(post("/api/v1/dev/inject-job").param("routeId", "333")).andExpect(status().isOk());

        AnalyticalJobMessage job = processedJob();
        assertEquals("333", job.routeId());
        assertEquals("TFNSW Route 333", job.routeName());
        assertEquals(TransitSource.TFNSW, job.source());
        assertEquals(JobType.COMPREHENSIVE_ROUTE_ANALYSIS, job.jobType());
        assertEquals(1, job.attemptCount());
        assertTrue(job.jobId().startsWith("job-"));
    }

    @Test
    void supportsExplicitTransitSourceWithDefaultRoute() throws Exception {
        Mockito.when(processor.process(any())).thenReturn(SampleTransitFixtures.sampleAnalyticalResult("worker-1"));

        mockMvc.perform(post("/api/v1/dev/inject-job").param("source", "TFL"))
                .andExpect(status().isOk());

        AnalyticalJobMessage job = processedJob();
        assertEquals("victoria", job.routeId());
        assertEquals("TFL Route victoria", job.routeName());
        assertEquals(TransitSource.TFL, job.source());
    }

    @Test
    void fixtureJobCarriesTwelveTfnswEvents() throws Exception {
        Mockito.when(processor.process(any())).thenReturn(SampleTransitFixtures.sampleAnalyticalResult("worker-1"));

        mockMvc.perform(post("/api/v1/dev/inject-job")).andExpect(status().isOk());

        assertEquals(12, processedJob().events().size());
        for (NormalizedTransitEvent event : processedJob().events()) {
            assertEquals(TransitSource.TFNSW, event.source());
            assertNotNull(event.vehicleId());
            assertNotNull(event.delaySeconds());
            assertNotNull(event.speedMps());
        }
    }

    @Test
    void processorFailuresAreNotHandledByTheController() {
        IllegalStateException failure = new IllegalStateException("No ACTIVE worker available");
        Mockito.when(processor.process(any())).thenThrow(failure);

        ServletException thrown = assertThrows(ServletException.class,
                () -> mockMvc.perform(post("/api/v1/dev/inject-job")));

        assertSame(failure, thrown.getCause());
    }

    @Test
    void controllerMethodPropagatesProcessorExceptionsUnchanged() {
        IllegalStateException failure = new IllegalStateException("No ACTIVE worker available");
        Mockito.when(processor.process(any())).thenThrow(failure);

        assertSame(failure, assertThrows(IllegalStateException.class,
                () -> new WorkerDevController(processor).devInjectJob("T1")));
    }

    @Test
    void getRequestsAreNotMapped() throws Exception {
        mockMvc.perform(get("/api/v1/dev/inject-job")).andExpect(status().isMethodNotAllowed());

        Mockito.verifyNoInteractions(processor);
    }

    private AnalyticalJobMessage processedJob() {
        ArgumentCaptor<AnalyticalJobMessage> job = ArgumentCaptor.forClass(AnalyticalJobMessage.class);
        Mockito.verify(processor).process(job.capture());
        assertFalse(job.getValue().events().isEmpty());
        return job.getValue();
    }
}
