package ro.upb.cebp.core.repository;
import org.springframework.data.jpa.repository.*;
import org.springframework.data.repository.query.Param;
import jakarta.persistence.LockModeType;
import ro.upb.cebp.core.domain.IngestedTransitEventEntity;
import java.time.Instant;
import java.util.*;
public interface IngestedTransitEventRepository extends JpaRepository<IngestedTransitEventEntity, String> {
    List<IngestedTransitEventEntity> findTop100ByDeliveryStatusAndNextAttemptAtLessThanEqualOrderByIngestedAtAsc(String status, Instant now);
    long countBySourceAndIngestedAtAfter(ro.upb.cebp.common.enums.TransitSource source, Instant since);
    List<IngestedTransitEventEntity> findTop20ByDeliveryStatusOrderByIngestedAtAsc(String status);
    long countByDeliveryStatus(String status);
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select e from IngestedTransitEventEntity e where e.eventId = :id")
    Optional<IngestedTransitEventEntity> lock(@Param("id") String id);
}
