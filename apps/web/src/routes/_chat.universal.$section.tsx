import { createFileRoute, redirect } from "@tanstack/react-router";
import { UniversalPage } from "../universal/UniversalPage";
import { writeLastMode } from "../universal/mode";

// Agent's job moved to Build, and saved work moved to Settings. Old links keep working.
export const Route = createFileRoute("/_chat/universal/$section")({
  beforeLoad: ({ params }) => {
    switch (params.section) {
      case "agent":
        writeLastMode("build");
        throw redirect({ to: "/", replace: true });
      case "drive":
        throw redirect({ to: "/settings/drive", replace: true });
      case "memory":
        throw redirect({ to: "/settings/memory", replace: true });
      case "archive":
        throw redirect({ to: "/settings/saved-archive", replace: true });
    }
  },
  component: UniversalRoute,
});
function UniversalRoute() {
  return <UniversalPage section={Route.useParams().section} />;
}
