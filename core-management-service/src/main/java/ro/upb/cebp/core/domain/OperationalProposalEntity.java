package ro.upb.cebp.core.domain;

import jakarta.persistence.*;
import ro.upb.cebp.common.dto.OperationalProposalDto;
import ro.upb.cebp.common.enums.*;
import java.time.Instant;
import java.util.ArrayList;
import java.util.List;

@Entity
@Table(name = "operational_proposals")
public class OperationalProposalEntity {
    @Id
    private String proposalId;
    @Enumerated(EnumType.STRING)
    private ProposalType proposalType;
    @Enumerated(EnumType.STRING)
    private ProposalStatus status;
    @Enumerated(EnumType.STRING)
    private TransitSource targetSource;
    private String targetRouteId;
    private Integer requestedWorkerCount;
    @ElementCollection
    @CollectionTable(name = "operational_proposal_job_ids", joinColumns = @JoinColumn(name = "proposal_id"))
    @OrderColumn(name = "job_order")
    @Column(name = "job_id")
    private List<String> targetJobIds = new ArrayList<>();
    // Distinguish an omitted job list from an explicitly empty list in the shared DTO.
    private boolean targetJobIdsPresent;
    @Column(columnDefinition = "text")
    private String title;
    @Column(columnDefinition = "text")
    private String reason;
    @Column(columnDefinition = "text")
    private String recommendedAction;
    private String createdByAgent;
    private Instant createdAt;
    private Instant resolvedAt;
    public int executionAttempts;
    public Instant nextExecutionAt;
    @Column(columnDefinition = "text") public String executionError;
    @Version
    private Long version;

    protected OperationalProposalEntity() {}

    public OperationalProposalEntity(OperationalProposalDto dto) {
        proposalId = dto.proposalId();
        proposalType = dto.proposalType();
        status = dto.status();
        targetSource = dto.targetSource();
        targetRouteId = dto.targetRouteId();
        requestedWorkerCount = dto.requestedWorkerCount();
        targetJobIdsPresent = dto.targetJobIds() != null;
        if (targetJobIdsPresent) targetJobIds.addAll(dto.targetJobIds());
        title = dto.title();
        reason = dto.reason();
        recommendedAction = dto.recommendedAction();
        createdByAgent = dto.createdByAgent();
        createdAt = dto.createdAt();
        resolvedAt = dto.resolvedAt();
    }

    public void updateStatus(ProposalStatus status, Instant resolvedAt) {
        this.status = status;
        this.resolvedAt = resolvedAt;
    }

    public OperationalProposalDto toDto() {
        return new OperationalProposalDto(proposalId, proposalType, status, targetSource,
                targetRouteId, requestedWorkerCount,
                targetJobIdsPresent ? new ArrayList<>(targetJobIds) : null,
                title, reason, recommendedAction, createdByAgent, createdAt, resolvedAt);
    }
}
