import { useAtomValue } from "@effect/atom-react";
import { useAtomRefresh } from "@effect/atom-react";
import type { EnvironmentId } from "@t3tools/contracts";
import type { ReactNode } from "react";

import { SettingsPageContainer, SettingsSection } from "../components/settings/settingsLayout";
import { primaryEnvironmentIdAtom } from "../state/primaryEnvironment";
import { RecordsPage, MigrationControl } from "./UniversalPage";
import { universalRecords } from "./state";

function DataPage({
  title,
  description,
  children,
}: {
  title: string;
  description: string;
  children: (environmentId: EnvironmentId) => ReactNode;
}) {
  const environmentId = useAtomValue(primaryEnvironmentIdAtom);
  return (
    <SettingsPageContainer>
      <SettingsSection title={title} variant="plain">
        <div className="space-y-4">
          <p className="text-sm text-muted-foreground">{description}</p>
          {environmentId ? (
            children(environmentId)
          ) : (
            <p role="status">Connect to your UniversalKi environment to continue.</p>
          )}
        </div>
      </SettingsSection>
    </SettingsPageContainer>
  );
}

export function DriveSettingsPanel() {
  return (
    <DataPage
      title="Drive"
      description="Presentations, documents and other files saved from your chats."
    >
      {(environmentId) => <RecordsPage environmentId={environmentId} section="drive" />}
    </DataPage>
  );
}

export function MemorySettingsPanel() {
  return (
    <DataPage
      title="Memory"
      description="Things you approved for UniversalKi to remember. You choose which ones a chat can use."
    >
      {(environmentId) => <RecordsPage environmentId={environmentId} section="memory" />}
    </DataPage>
  );
}

export function SavedArchiveSettingsPanel() {
  return (
    <DataPage
      title="Archive"
      description="Conversations, projects and settings kept from your previous UniversalKi app."
    >
      {(environmentId) => <RecordsPage environmentId={environmentId} section="archive" />}
    </DataPage>
  );
}

function ImportContent({ environmentId }: { environmentId: EnvironmentId }) {
  const atom = universalRecords({
    environmentId,
    input: { metadataOnly: true, limit: 100, offset: 0 },
  });
  const refresh = useAtomRefresh(atom);
  return <MigrationControl environmentId={environmentId} onImported={refresh} />;
}

export function ImportSettingsPanel() {
  return (
    <DataPage
      title="Import"
      description="Bring in the work you saved in UniversalKi 0.1.0. Imported items appear in Archive, Drive and Memory."
    >
      {(environmentId) => <ImportContent environmentId={environmentId} />}
    </DataPage>
  );
}
