import { useState } from 'react';
import { Button } from '@/components/ui/Button';
import { loadOlder, useHub } from '@/store/store';

/** A transcript loads its newest page; this reads the page before it when the hub holds more. */
export function EarlierMessages({ sessionId }: { sessionId: string }) {
  const older = useHub((s) => !!s.messagesOlder[sessionId]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!older) return null;
  return (
    <div className="flex flex-col items-center gap-1">
      {failed && !busy && (
        <p role="alert" className="text-[13px] text-fg-2">
          Earlier messages did not load.
        </p>
      )}
      <Button
        variant="quiet"
        size="sm"
        aria-disabled={busy || undefined}
        onClick={() => {
          if (busy) return;
          setBusy(true);
          void loadOlder(sessionId)
            .then(
              () => setFailed(false),
              () => setFailed(true),
            )
            .finally(() => setBusy(false));
        }}
      >
        {busy ? 'Loading earlier messages' : failed ? 'Retry' : 'Show earlier messages'}
      </Button>
    </div>
  );
}
