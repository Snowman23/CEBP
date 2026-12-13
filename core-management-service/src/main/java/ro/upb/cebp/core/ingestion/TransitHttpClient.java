package ro.upb.cebp.core.ingestion;

import com.fasterxml.jackson.databind.JsonNode;
import org.springframework.http.client.JdkClientHttpRequestFactory;
import org.springframework.stereotype.Component;
import org.springframework.web.client.RestClient;

import java.net.http.HttpClient;
import java.time.Duration;

@Component
public class TransitHttpClient {
    private final RestClient client;

    public TransitHttpClient() {
        var factory = new JdkClientHttpRequestFactory(
                HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build());
        factory.setReadTimeout(Duration.ofSeconds(10));
        client = RestClient.builder().requestFactory(factory).build();
    }

    public JsonNode get(String url, String apiKey) {
        return client.get().uri(url).headers(h -> {
            if (apiKey != null && !apiKey.isBlank()) {
                h.set("Authorization", "apikey " + apiKey);
            }
        }).retrieve().body(JsonNode.class);
    }

    public byte[] getBytes(String url, String headerName, String headerValue) {
        return client.get().uri(url).headers(h -> {
            if (headerName != null && !headerName.isBlank()
                    && headerValue != null && !headerValue.isBlank()) {
                h.set(headerName, headerValue);
            }
        }).retrieve().body(byte[].class);
    }
}
