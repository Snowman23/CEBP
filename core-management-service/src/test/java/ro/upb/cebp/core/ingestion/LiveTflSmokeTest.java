package ro.upb.cebp.core.ingestion;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import ro.upb.cebp.common.enums.TransitSource;
import static org.assertj.core.api.Assertions.*;

@EnabledIfEnvironmentVariable(named = "CEBP_LIVE_TFL", matches = "true")
class LiveTflSmokeTest {
    @Test void normalizesPublicOxfordCircusArrivals() {
        var batch = new TflStopArrivalsConnector(new TransitHttpClient(), new TransitNormalizer(),
                "https://api.tfl.gov.uk", "940GZZLUOXC").poll();
        assertThat(batch.mode()).isEqualTo("LIVE");
        assertThat(batch.events()).isNotEmpty().allSatisfy(event -> {
            assertThat(event.source()).isEqualTo(TransitSource.TFL);
            assertThat(event.routeId()).isNotBlank(); assertThat(event.expectedArrival()).isNotNull();
        });
    }
}
