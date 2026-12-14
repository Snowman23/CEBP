package ro.upb.cebp.core.service;

import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import ro.upb.cebp.common.dto.CreateProposalRequest;
import ro.upb.cebp.common.dto.OperationalProposalDto;
import ro.upb.cebp.common.enums.ProposalStatus;
import ro.upb.cebp.common.enums.TransitSource;
import ro.upb.cebp.core.domain.OperationalProposalEntity;
import ro.upb.cebp.core.repository.OperationalProposalRepository;
import java.time.Instant;
import java.util.List;
import java.util.UUID;

@Service
@Transactional
public class OperationalProposalService {
    private final OperationalProposalRepository repository;

    public OperationalProposalService(OperationalProposalRepository repository) {
        this.repository = repository;
    }

    @Transactional(readOnly = true)
    public List<OperationalProposalDto> listProposals() {
        return repository.findAllByOrderByCreatedAtDescProposalIdDesc().stream()
                .map(OperationalProposalEntity::toDto).toList();
    }

    public OperationalProposalDto createProposal(CreateProposalRequest request) {
        if (request.proposalType() == null || request.title() == null || request.title().isBlank()
                || request.reason() == null || request.reason().isBlank())
            throw new IllegalArgumentException("proposalType, title and reason are required");
        if (request.proposalType() == ro.upb.cebp.common.enums.ProposalType.SCALE_WORKERS
                && (request.requestedWorkerCount() == null || request.requestedWorkerCount() < 1 || request.requestedWorkerCount() > 8))
            throw new IllegalArgumentException("requestedWorkerCount must be 1..8");
        if (request.proposalType() == ro.upb.cebp.common.enums.ProposalType.REPLAY_FAILED_JOBS
                && (request.targetJobIds() == null || request.targetJobIds().isEmpty()
                || request.targetJobIds().stream().anyMatch(id -> id == null || id.isBlank())))
            throw new IllegalArgumentException("Replay requires nonempty targetJobIds");
        var dto = new OperationalProposalDto(
                "prop-" + UUID.randomUUID(),
                request.proposalType(), ProposalStatus.PENDING,
                request.targetSource() != null ? request.targetSource() : TransitSource.TFNSW,
                request.targetRouteId(), request.requestedWorkerCount(), request.targetJobIds(),
                request.title(), request.reason(), request.recommendedAction(),
                request.createdByAgent() != null ? request.createdByAgent() : "AutonomousTransitOpsAgent",
                Instant.now(), null);
        return repository.save(new OperationalProposalEntity(dto)).toDto();
    }

    public OperationalProposalDto updateProposalStatus(String proposalId, ProposalStatus status) {
        var entity = repository.lock(proposalId)
                .orElseThrow(() -> new java.util.NoSuchElementException("Proposal not found: " + proposalId));
        var current = entity.toDto().status();
        if (status != ProposalStatus.APPROVED && status != ProposalStatus.REJECTED)
            throw new IllegalArgumentException("Only APPROVED or REJECTED may be requested");
        if (current == status || current == ProposalStatus.EXECUTED && status == ProposalStatus.APPROVED) return entity.toDto();
        if (current != ProposalStatus.PENDING) throw new IllegalStateException("Proposal already resolved");
        entity.updateStatus(status, Instant.now());
        return entity.toDto();
    }
}
