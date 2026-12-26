import { AndroidClientsCard } from './AndroidClientsCard';
import { ServerLogViewer } from './ServerLogViewer';
import { SystemMemoryCard } from './SystemMemoryCard';

export function AdminSystemTab() {
  return (
    <div className="space-y-4">
      <SystemMemoryCard />
      <AndroidClientsCard />
      <ServerLogViewer />
    </div>
  );
}
