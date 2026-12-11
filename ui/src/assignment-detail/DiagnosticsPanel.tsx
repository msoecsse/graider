import type { ReactElement } from "react";
import { DiagnosticEntry } from "./AssignmentDetailPrimitives";
import { groupDiagnostics } from "./assignmentDetailReadiness";
import type {
  AssignmentDetailApplyState,
  AssignmentDetailDiagnostic
} from "./assignmentDetailTypes";

export const DiagnosticsPanel = ({
  diagnostics,
  applyState
}: {
  readonly diagnostics: readonly AssignmentDetailDiagnostic[];
  readonly applyState?: AssignmentDetailApplyState;
}): ReactElement => (
  <section className="detail-panel" aria-labelledby="assignment-diagnostics-title">
    <h2 id="assignment-diagnostics-title">Diagnostics</h2>
    {applyState?.savedDiagnostics?.length ? (
      <section aria-label="Saved Apply failures">
        <h3>Saved Apply failures — awaiting re-verification</h3>
        <p>
          These are the last recorded failed operations. Opening or refreshing this view does not
          re-check these failures on GitHub. They may already be resolved remotely.
        </p>
        <ul className="assignment-detail-diagnostics">
          {applyState.savedDiagnostics.map((diagnostic, index) => (
            <DiagnosticEntry diagnostic={diagnostic} key={`${diagnostic.code}-${index}`} />
          ))}
        </ul>
      </section>
    ) : applyState?.status === "partially_applied" ? (
      <p>
        Saved Apply failure details are unavailable. Use Preview Apply or Finish Apply to review
        current readiness before confirming changes.
      </p>
    ) : null}
    {diagnostics.length === 0 ? (
      <p className="detail-panel__note">
        {applyState?.status === "partially_applied"
          ? "No current readiness diagnostics."
          : "No diagnostics."}
      </p>
    ) : (
      <div className="diagnostic-groups">
        {groupDiagnostics(diagnostics).map((group) => (
          <section className="diagnostic-group" aria-label={group.label} key={group.key}>
            <h3>{group.label}</h3>
            <ul className="assignment-detail-diagnostics">
              {group.diagnostics.map((diagnostic, index) => (
                <DiagnosticEntry
                  diagnostic={diagnostic}
                  key={`${diagnostic.code ?? "diagnostic"}-${index}`}
                />
              ))}
            </ul>
          </section>
        ))}
      </div>
    )}
  </section>
);
