package ro.upb.cebp.core.repository;
import org.springframework.data.jpa.repository.*;
import org.springframework.data.repository.query.Param;
import jakarta.persistence.LockModeType;
import ro.upb.cebp.core.domain.MonitoredSourceEntity;
import ro.upb.cebp.common.enums.TransitSource;
import java.util.Optional;
public interface MonitoredSourceRepository extends JpaRepository<MonitoredSourceEntity, TransitSource> {
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select s from MonitoredSourceEntity s where s.source = :source")
    Optional<MonitoredSourceEntity> lock(@Param("source") TransitSource source);
}
