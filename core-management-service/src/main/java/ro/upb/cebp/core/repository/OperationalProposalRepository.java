package ro.upb.cebp.core.repository;

import org.springframework.data.jpa.repository.JpaRepository;
import ro.upb.cebp.core.domain.OperationalProposalEntity;
import java.util.List;

public interface OperationalProposalRepository extends JpaRepository<OperationalProposalEntity, String> {
    @org.springframework.data.jpa.repository.Lock(jakarta.persistence.LockModeType.PESSIMISTIC_WRITE)
    @org.springframework.data.jpa.repository.Query("select p from OperationalProposalEntity p where p.proposalId = :id")
    java.util.Optional<OperationalProposalEntity> lock(@org.springframework.data.repository.query.Param("id") String id);
    List<OperationalProposalEntity> findByStatus(ro.upb.cebp.common.enums.ProposalStatus status);
    List<OperationalProposalEntity> findAllByOrderByCreatedAtDescProposalIdDesc();
}
