import { Download, Share } from 'lucide-react';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { useInstallPrompt } from '@/lib/pwa';

/**
 * "Install app" button where the browser supports it (Chromium: beforeinstallprompt), an Add-to-Home-Screen
 * hint on iOS Safari, and nothing once HomeHub runs installed. `full` also explains why install is unavailable.
 */
export function InstallApp({ full = false }: { full?: boolean }) {
  const p = useInstallPrompt();
  const [msg, setMsg] = useState('');
  if (p.installed) return full ? <p className="text-sm text-muted-foreground">HomeHub is installed on this device.</p> : null;
  if (p.canInstall) {
    return (
      <div className="space-y-1">
        <Button variant="outline" onClick={async () => { const r = await p.install(); setMsg(r === 'accepted' ? 'Installing…' : ''); }}>
          <Download className="h-4 w-4" />Install app
        </Button>
        {msg && <p className="text-xs text-muted-foreground" role="status">{msg}</p>}
      </div>
    );
  }
  if (p.showIosHint) {
    return (
      <p className="text-sm text-muted-foreground">
        To install on iPhone or iPad: tap <Share className="inline h-4 w-4 align-text-bottom" aria-label="Share" /> Share, then <b>Add to Home Screen</b>.
      </p>
    );
  }
  if (!full) return null;
  return (
    <p className="text-sm text-muted-foreground">
      {p.secure
        ? 'Your browser has not offered installation yet. In Chrome or Edge use the install icon in the address bar or the menu ("Install HomeHub" / "Add to Home screen").'
        : 'Installing needs a secure connection: open HomeHub over HTTPS (or on http://localhost).'}
    </p>
  );
}
