import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { DiagnosticsPanel } from "./DiagnosticsPanel";
import type { AssignmentDetailDiagnostic } from "./assignmentDetailTypes";

describe("DiagnosticsPanel", () => {
  it("explains absent saved evidence without claiming the failure is current", () => {
    render(<DiagnosticsPanel diagnostics={[]} applyState={{ status: "partially_applied" }} />);
    expect(screen.getByText(/Saved Apply failure details are unavailable/u)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Saved Apply failures" })).toBeNull();
  });
  it("keeps current diagnostics separate from saved failures and offers no retry action", () => {
    render(
      <DiagnosticsPanel
        diagnostics={[
          {
            code: "current_readiness",
            severity: "warning",
            message: "Current readiness warning.",
            context: {}
          }
        ]}
        applyState={{
          status: "partially_applied",
          savedDiagnostics: [
            {
              code: "github_api_error",
              severity: "error",
              message: "Last recorded failed operation: enable_actions.",
              context: { operationType: "enable_actions", repositoryName: "lab01-student1" }
            }
          ]
        }}
      />
    );
    expect(screen.getByText("Saved Apply failures — awaiting re-verification")).toBeInTheDocument();
    expect(screen.getByText(/may already be resolved remotely/u)).toBeInTheDocument();
    expect(screen.getByText("Current readiness warning.")).toBeInTheDocument();
    expect(screen.queryByRole("button")).toBeNull();
  });
  it("shows a plain note when there are no diagnostics", () => {
    render(<DiagnosticsPanel diagnostics={[]} />);

    expect(screen.getByRole("heading", { level: 2, name: "Diagnostics" })).toBeInTheDocument();
    expect(screen.getByText("No diagnostics.")).toBeInTheDocument();
  });

  it("groups diagnostics and renders severity, message, and code", () => {
    const diagnostics: readonly AssignmentDetailDiagnostic[] = [
      {
        code: "assignment_detail_template_repository_missing",
        severity: "error",
        message: "Template repository missing.",
        context: { repository: "owner/missing-template" }
      },
      {
        code: "github_token_required",
        severity: "warning",
        message: "GitHub token required.",
        context: {}
      }
    ];

    render(<DiagnosticsPanel diagnostics={diagnostics} />);

    expect(screen.getByText("Template repository missing.")).toBeInTheDocument();
    expect(screen.getByText("GitHub token required.")).toBeInTheDocument();
    expect(screen.getByText("assignment_detail_template_repository_missing")).toBeInTheDocument();
    expect(screen.getByText("owner/missing-template")).toBeInTheDocument();
  });
});
