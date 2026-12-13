package ro.upb.cebp.core.ingestion;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.api.condition.EnabledIfEnvironmentVariable;
import ro.upb.cebp.common.enums.TransitSource;

import static org.assertj.core.api.Assertions.assertThat;

@EnabledIfEnvironmentVariable(named = "CEBP_LIVE_MTA", matches = "true")
class LiveMtaSmokeTest {
    @Test
    void normalizesPublicMtaAceGtfsRtFeed() {
        var connector = new MtaGtfsRtConnector(
                new TransitHttpClient(),
                new TransitNormalizer(),
                new TransitSeedReplayGenerator(),
                "https://api-endpoint.mta.info/Dataservice/mtagtfsfeeds",
                "nyct%2Fgtfs-ace",
                "",
                10);
        var batch = connector.poll();
        assertThat(batch.mode()).isEqualTo("LIVE");
        assertThat(batch.events()).isNotEmpty().allSatisfy(event -> {
            assertThat(event.source()).isEqualTo(TransitSource.MTA);
            assertThat(event.routeId()).isNotBlank();
        });
    }
}
