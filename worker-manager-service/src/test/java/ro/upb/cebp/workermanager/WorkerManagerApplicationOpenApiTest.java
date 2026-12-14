package ro.upb.cebp.workermanager;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.kafka.core.KafkaTemplate;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.MOCK,
        properties = {
                "spring.kafka.listener.auto-startup=false",
                "spring.kafka.admin.auto-create=false"
        }
)
@AutoConfigureMockMvc
class WorkerManagerApplicationOpenApiTest {

    @MockitoBean
    KafkaTemplate<String, Object> kafkaTemplate;

    @Autowired
    MockMvc mockMvc;

    @Test
    void openApiDocsAndWorkerStatusEndpointLoadCleanly() throws Exception {
        mockMvc.perform(get("/v3/api-docs"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.paths['/api/v1/workers/status'].get").exists())
                .andExpect(jsonPath("$.paths['/api/v1/scaling/trigger'].post").exists())
                .andExpect(jsonPath("$.paths['/api/v1/scaling/trigger'].post.responses['200']").exists())
                .andExpect(jsonPath("$.paths['/api/v1/scaling/trigger'].post.responses['502']").exists())
                .andExpect(jsonPath("$.paths['/api/v1/jobs/replay'].post").exists())
                .andExpect(jsonPath("$.paths['/api/v1/workers/register'].post.responses['400']").exists());

        mockMvc.perform(get("/api/v1/workers/status"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.autoScalingEnabled").value(true))
                .andExpect(jsonPath("$.workers").isArray());
    }
}
