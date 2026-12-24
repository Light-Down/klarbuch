// Dateien vom Server holen und als Download anbieten. Über fetch statt Link, damit Fehler lesbar bleiben und der Knopf „arbeitet“ zeigt.
import { request, useAction } from '../../api/client.ts';

export function useDownload(success = 'Datei heruntergeladen.') {
  return useAction(async (path: string, name: string) => {
    const blob = await (await request(path)).blob(), link = document.createElement('a');
    link.href = URL.createObjectURL(blob); link.download = name;
    document.body.append(link); link.click(); link.remove();
    setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }, { success });
}
