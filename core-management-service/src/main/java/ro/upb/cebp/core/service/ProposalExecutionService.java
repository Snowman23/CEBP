package ro.upb.cebp.core.service;

import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import ro.upb.cebp.core.repository.OperationalProposalRepository;
import ro.upb.cebp.common.dto.OperationalProposalDto;
import ro.upb.cebp.common.enums.*;
import java.time.Instant;
import java.util.*;

@Service
public class ProposalExecutionService {
    private final OperationalProposalRepository repository; private final WorkerManagerClient worker;
    private final TransactionTemplate transaction;
    public ProposalExecutionService(OperationalProposalRepository repository, WorkerManagerClient worker, PlatformTransactionManager manager) {
        this.repository = repository; this.worker = worker; transaction = new TransactionTemplate(manager);
    }
    public OperationalProposalDto execute(String id) {
        return transaction.execute(tx -> {
            var entity = repository.lock(id).orElseThrow(() -> new NoSuchElementException("Proposal not found: " + id));
            var dto = entity.toDto();
            if (dto.status() != ProposalStatus.APPROVED) return dto;
            // Route mitigations remain approved operator advisories: no external dispatch API exists.
            if (dto.proposalType() == ProposalType.ROUTE_MITIGATION_ALERT) return dto;
            // Replay cannot be retried safely after an ambiguous HTTP failure without receiver idempotency.
            if (entity.executionAttempts > 0 && dto.proposalType() == ProposalType.REPLAY_FAILED_JOBS) return dto;
            if (entity.executionAttempts >= 3 || entity.nextExecutionAt != null && entity.nextExecutionAt.isAfter(Instant.now())) return dto;
            entity.executionAttempts++;
            try {
                worker.execute(dto);
                entity.updateStatus(ProposalStatus.EXECUTED, Instant.now()); entity.executionError = null;
            } catch (RuntimeException e) {
                entity.executionError = "Worker Manager action unconfirmed (" + e.getClass().getSimpleName() + ")"
                        + (dto.proposalType() == ProposalType.REPLAY_FAILED_JOBS ? "; inspect receiver before creating a new replay proposal" : "; bounded scaling retry scheduled");
                entity.nextExecutionAt = Instant.now().plusSeconds(5L << entity.executionAttempts);
            }
            return entity.toDto();
        });
    }
    public void retryScaling() {
        var ids = transaction.execute(tx -> repository.findByStatus(ProposalStatus.APPROVED).stream()
                .filter(p -> p.toDto().proposalType() == ProposalType.SCALE_WORKERS).map(p -> p.toDto().proposalId()).toList());
        if (ids != null) ids.forEach(this::execute);
    }
    public Map<String, Object> status(String id) {
        return transaction.execute(tx -> {
            var p = repository.findById(id).orElseThrow(() -> new NoSuchElementException("Proposal not found: " + id));
            var result = new LinkedHashMap<String, Object>();
            result.put("proposalId", id); result.put("status", p.toDto().status()); result.put("attempts", p.executionAttempts);
            result.put("lastError", p.executionError); result.put("nextAttemptAt", p.nextExecutionAt);
            return result;
        });
    }
}
