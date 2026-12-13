package ro.upb.cebp.common.dto;

import ro.upb.cebp.common.enums.TransitSource;

import java.time.Instant;

/**
 * Status and capability metadata of an ingestion connector in {@code core-management-service}.
 */
public record SourceStatusDto(
        TransitSource source,
        String displayName,
        boolean enabled,
        String mode,
        long ingestedEventsCount,
        Instant lastEventAt,
        String endpointSummary,
        String protocol,
        boolean toggleable,
        boolean supportsManualPoll,
        boolean supportsRateLimit,
        Integer rateLimitPerSecond
) {
    public SourceStatusDto(
            TransitSource source,
            String displayName,
            boolean enabled,
            String mode,
            long ingestedEventsCount,
            Instant lastEventAt,
            String endpointSummary
    ) {
        this(
                source,
                displayName,
                enabled,
                mode,
                ingestedEventsCount,
                lastEventAt,
                endpointSummary,
                null,
                source != TransitSource.SIMULATOR,
                false,
                false,
                null
        );
    }
}
