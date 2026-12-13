package ro.upb.cebp.mcpagent;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.test.web.servlet.MockMvc;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(
        webEnvironment = SpringBootTest.WebEnvironment.MOCK,
        properties = {
                "cebp.agent.schedule-enabled=false"
        }
)
@AutoConfigureMockMvc
class McpAgentApplicationOpenApiTest {

    @Autowired
    MockMvc mockMvc;

    @Test
    void openApiExposesAgentControlEndpointsAndExcludesMcpEndpoints() throws Exception {
        mockMvc.perform(get("/v3/api-docs"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.paths['/api/v1/agent/investigate'].post.responses['200']").exists())
                .andExpect(jsonPath("$.paths['/api/v1/agent/investigate'].post.responses['409']").exists())
                .andExpect(jsonPath("$.paths['/api/v1/agent/investigate'].post.responses['503']").exists())
                .andExpect(jsonPath("$.paths['/api/v1/agent/runs'].get").exists())
                .andExpect(jsonPath("$.paths['/api/v1/agent/status'].get").exists())
                .andExpect(jsonPath("$.paths['/mcp/sse']").doesNotExist())
                .andExpect(jsonPath("$.paths['/mcp/message']").doesNotExist());

        mockMvc.perform(get("/api/v1/agent/status"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.registeredMcpToolsCount").value(7))
                .andExpect(jsonPath("$.scheduleEnabled").value(false));

        mockMvc.perform(get("/api/v1/agent/runs"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$").isArray());
    }
}
