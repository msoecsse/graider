import type { ReactElement } from "react";
import { useNavigate } from "react-router-dom";
import { ApplyPreviewPage } from "./ApplyPreviewPage";
import { Breadcrumbs } from "../components/Breadcrumbs";
import { buildAssignmentBreadcrumbs } from "../dashboard/breadcrumbHelpers";
import { RouteLoading, RouteNotFound } from "../dashboard/RouteNotFound";
import { useResolvedAssignmentSelection } from "../dashboard/useRouteResolution";
import { getAssignmentDetailPath, toRouteSlug } from "../dashboard/routePaths";
import { useDashboardData } from "../dashboard/DashboardDataContext";

export const ApplyPreviewRoute = (): ReactElement => {
  const resolution = useResolvedAssignmentSelection();
  const navigate = useNavigate();
  const { handleRefreshAssignmentLifecycle } = useDashboardData();

  if (resolution.status === "loading") return <RouteLoading />;
  if (resolution.status === "not_found") return <RouteNotFound reason={resolution.reason} />;

  const { value: selection } = resolution;
  const assignmentDetailPath = getAssignmentDetailPath(
    toRouteSlug(selection.courseSlug),
    toRouteSlug(selection.termSlug),
    toRouteSlug(selection.assignmentSlug)
  );

  return (
    <>
      <Breadcrumbs items={buildAssignmentBreadcrumbs(selection, "Apply")} />
      <ApplyPreviewPage
        selection={selection}
        assignmentDetail={null}
        onApplied={() => {
          void handleRefreshAssignmentLifecycle(selection);
        }}
        onRefreshAssignmentDetail={() => {
          navigate(assignmentDetailPath);
        }}
      />
    </>
  );
};
