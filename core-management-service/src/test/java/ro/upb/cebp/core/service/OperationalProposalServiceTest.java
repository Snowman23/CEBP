package ro.upb.cebp.core.service;

import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.orm.jpa.DataJpaTest;
import org.springframework.boot.test.autoconfigure.jdbc.AutoConfigureTestDatabase;
import org.springframework.boot.test.autoconfigure.orm.jpa.TestEntityManager;
import org.springframework.context.annotation.Import;
import ro.upb.cebp.common.dto.CreateProposalRequest;
import ro.upb.cebp.common.enums.ProposalStatus;
import ro.upb.cebp.common.enums.ProposalType;
import ro.upb.cebp.common.enums.TransitSource;
import java.util.List;
import static org.assertj.core.api.Assertions.*;

@DataJpaTest(properties = "spring.datasource.url=jdbc:h2:mem:proposals;MODE=PostgreSQL;DB_CLOSE_DELAY=-1")
@AutoConfigureTestDatabase(replace = AutoConfigureTestDatabase.Replace.NONE)
@Import(OperationalProposalService.class)
class OperationalProposalServiceTest {
    @Autowired OperationalProposalService service;
    @Autowired TestEntityManager entityManager;

    private CreateProposalRequest request(List<String> jobs) {
        return new CreateProposalRequest(ProposalType.ROUTE_MITIGATION_ALERT, null, "T1", 3,
                jobs, "Replay jobs", "Reason ".repeat(100), "Replay", null);
    }

    private void reload() {
        entityManager.flush();
        entityManager.clear();
    }

    @Test
    void persistsAllFieldsAndOrderedDuplicateJobIds() {
        var created = service.createProposal(request(List.of("job-b", "job-a", "job-b")));
        reload();
        var stored = service.listProposals().getFirst();
        assertThat(stored).usingRecursiveComparison().ignoringFields("createdAt").isEqualTo(created);
        assertThat(stored.createdAt()).isNotNull();
        assertThat(stored.targetSource()).isNull();
        assertThat(stored.createdByAgent()).isEqualTo("AutonomousTransitOpsAgent");
        assertThat(stored.status()).isEqualTo(ProposalStatus.PENDING);
        assertThat(stored.resolvedAt()).isNull();
    }

    @Test
    void preservesExplicitTargetSource() {
        var explicit = new CreateProposalRequest(ProposalType.SCALE_WORKERS, TransitSource.MTA, "A", 4,
                List.of(), "Scale MTA", "Delay spike", "Scale to 4", "test-agent");
        var created = service.createProposal(explicit);
        reload();
        var stored = service.listProposals().getFirst();
        assertThat(stored.targetSource()).isEqualTo(TransitSource.MTA);
        assertThat(stored.createdByAgent()).isEqualTo("test-agent");
        assertThat(created.targetSource()).isEqualTo(TransitSource.MTA);
    }

    @Test
    void preservesNullAndEmptyListsAndListsNewestFirst() {
        var first = service.createProposal(request(null));
        reload();
        var second = service.createProposal(request(List.of()));
        reload();
        var proposals = service.listProposals();
        assertThat(proposals).extracting(p -> p.proposalId())
                .containsExactly(second.proposalId(), first.proposalId());
        assertThat(proposals.get(0).targetJobIds()).isEmpty();
        assertThat(proposals.get(1).targetJobIds()).isNull();
    }

    @Test
    void persistsStatusChangeWithoutLosingProposalData() {
        var created = service.createProposal(request(List.of("job-1")));
        reload();
        service.updateProposalStatus(created.proposalId(), ProposalStatus.APPROVED);
        reload();
        var stored = service.listProposals().getFirst();
        assertThat(stored.status()).isEqualTo(ProposalStatus.APPROVED);
        assertThat(stored.resolvedAt()).isNotNull();
        assertThat(stored).usingRecursiveComparison()
                .ignoringFields("status", "resolvedAt", "createdAt").isEqualTo(created);
    }

    @Test
    void rejectsMissingProposalWithoutCreatingRecord() {
        assertThatThrownBy(() -> service.updateProposalStatus("missing", ProposalStatus.REJECTED))
                .isInstanceOf(java.util.NoSuchElementException.class).hasMessage("Proposal not found: missing");
        assertThat(service.listProposals()).isEmpty();
    }
}
