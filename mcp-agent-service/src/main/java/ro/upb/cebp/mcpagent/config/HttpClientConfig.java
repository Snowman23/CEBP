package ro.upb.cebp.mcpagent.config;

import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.context.annotation.Primary;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.web.client.RestClient;

import java.net.http.HttpClient;
import java.time.Duration;

/**
 * Configures bounded-timeout {@link RestClient} instances for internal platform calls and external Gemini requests
 * using Java 21 {@link HttpClient} to avoid virtual-thread carrier pinning.
 */
@Configuration
public class HttpClientConfig {

    @Bean("internalRestClient")
    @Primary
    public RestClient internalRestClient(McpAgentProperties properties) {
        return buildTimedClient(
                properties.http().connectTimeoutMs(),
                properties.http().readTimeoutMs()
        );
    }

    @Bean("geminiRestClient")
    public RestClient geminiRestClient(McpAgentProperties properties) {
        int connectMs = Math.max(3000, properties.http().connectTimeoutMs());
        return buildTimedClient(connectMs, properties.http().geminiReadTimeoutMs());
    }

    public static RestClient buildTimedClient(int connectTimeoutMs, int readTimeoutMs) {
        HttpClient httpClient = HttpClient.newBuilder()
                .connectTimeout(Duration.ofMillis(connectTimeoutMs))
                .build();
        JdkClientHttpRequestFactory factory = new JdkClientHttpRequestFactory(httpClient);
        factory.setReadTimeout(Duration.ofMillis(readTimeoutMs));
        return RestClient.builder()
                .requestFactory(factory)
                .build();
    }
}
