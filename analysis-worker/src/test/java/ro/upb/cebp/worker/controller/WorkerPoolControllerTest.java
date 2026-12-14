package ro.upb.cebp.worker.controller;

import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.Mockito;
import org.springframework.http.MediaType;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.setup.MockMvcBuilders;
import ro.upb.cebp.common.enums.WorkerStatus;
import ro.upb.cebp.worker.pool.VirtualWorkerPoolManager;
import ro.upb.cebp.worker.service.WorkerHeartbeatService;

import static org.hamcrest.Matchers.containsInAnyOrder;
import static org.hamcrest.Matchers.hasItem;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.not;
import static org.junit.jupiter.api.Assertions.assertEquals;
import static org.junit.jupiter.api.Assertions.assertFalse;
import static org.junit.jupiter.api.Assertions.assertTrue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Standalone MockMvc tests (no Spring context) that pin the paths, methods and JSON of the pool endpoints. */
class WorkerPoolControllerTest {

    private VirtualWorkerPoolManager pool;
    private WorkerHeartbeatService heartbeats;
    private MockMvc mockMvc;

    @BeforeEach
    void setUp() {
        pool = new VirtualWorkerPoolManager();
        heartbeats = Mockito.mock(WorkerHeartbeatService.class);
        mockMvc = MockMvcBuilders.standaloneSetup(new WorkerPoolController(pool, heartbeats)).build();
    }

    @Test
    void returnsTheWorkerPoolSnapshot() throws Exception {
        mockMvc.perform(get("/api/v1/worker-pool"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.workers.worker-1").value("ACTIVE"))
                .andExpect(jsonPath("$.workers.worker-2").value("ACTIVE"))
                .andExpect(jsonPath("$.timestamp").exists());
    }

    @Test
    void snapshotReflectsDeadWorkers() throws Exception {
        pool.markWorkerDead("worker-2");

        mockMvc.perform(get("/api/v1/worker-pool"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.workers.worker-2").value("DEAD"));
    }

    @Test
    void scalesThePoolAndEmitsHeartbeatsImmediately() throws Exception {
        mockMvc.perform(post("/api/v1/worker-pool/scale")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetWorkerCount\":4,\"reason\":\"high lag\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reason").value("high lag"))
                .andExpect(jsonPath("$.activeWorkers", hasSize(4)))
                .andExpect(jsonPath("$.activeWorkers",
                        containsInAnyOrder("worker-1", "worker-2", "worker-3", "worker-4")));

        assertEquals(4, pool.getWorkerPool().size());
        Mockito.verify(heartbeats).emitHeartbeats();
    }

    @Test
    void scaleTargetIsClampedToTheSupportedRange() throws Exception {
        mockMvc.perform(post("/api/v1/worker-pool/scale")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetWorkerCount\":50,\"reason\":\"too many\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.activeWorkers", hasSize(VirtualWorkerPoolManager.MAX_WORKERS)));

        mockMvc.perform(post("/api/v1/worker-pool/scale")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetWorkerCount\":-3,\"reason\":\"too few\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.activeWorkers", hasSize(VirtualWorkerPoolManager.MIN_WORKERS)));
    }

    @Test
    void scaleWithoutBodyOrWithMalformedJsonIsRejectedByTheFramework() throws Exception {
        mockMvc.perform(post("/api/v1/worker-pool/scale"))
                .andExpect(status().isBadRequest());
        mockMvc.perform(post("/api/v1/worker-pool/scale")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{not json"))
                .andExpect(status().isBadRequest());

        assertEquals(2, pool.getWorkerPool().size());
        Mockito.verifyNoInteractions(heartbeats);
    }

    @Test
    void killsAnExistingWorker() throws Exception {
        mockMvc.perform(post("/api/v1/worker-pool/worker-1/kill"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.workerId").value("worker-1"))
                .andExpect(jsonPath("$.status").value("DEAD"));

        assertEquals(WorkerStatus.DEAD, pool.getWorkerPool().get("worker-1"));
        assertEquals(WorkerStatus.ACTIVE, pool.getWorkerPool().get("worker-2"));
    }

    @Test
    void killingAnUnknownWorkerStillReturnsDeadWithoutChangingThePool() throws Exception {
        mockMvc.perform(post("/api/v1/worker-pool/worker-99/kill"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.workerId").value("worker-99"))
                .andExpect(jsonPath("$.status").value("DEAD"));

        assertFalse(pool.getWorkerPool().containsKey("worker-99"));
        assertTrue(pool.getWorkerPool().values().stream().allMatch(s -> s == WorkerStatus.ACTIVE));
    }

    @Test
    void wrongHttpMethodsAreNotMapped() throws Exception {
        mockMvc.perform(get("/api/v1/worker-pool/worker-1/kill")).andExpect(status().isMethodNotAllowed());
        mockMvc.perform(post("/api/v1/worker-pool")).andExpect(status().isMethodNotAllowed());
    }

    @Test
    void scaleWithNullReasonDefaultsToEmptyString() throws Exception {
        mockMvc.perform(post("/api/v1/worker-pool/scale")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetWorkerCount\":3}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.reason").value(""))
                .andExpect(jsonPath("$.activeWorkers", hasSize(3)));
    }

    @Test
    void scaleExcludesKilledDeadWorkersFromActiveWorkers() throws Exception {
        pool.markWorkerDead("worker-2");

        mockMvc.perform(post("/api/v1/worker-pool/scale")
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"targetWorkerCount\":3,\"reason\":\"scale around dead\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.activeWorkers", hasSize(2)))
                .andExpect(jsonPath("$.activeWorkers", not(hasItem("worker-2"))))
                .andExpect(jsonPath("$.activeWorkers", containsInAnyOrder("worker-1", "worker-3")));
    }
}
