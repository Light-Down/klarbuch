// Daten und Änderungen, die alle drei CRM-Bildschirme brauchen.
import { useQueryClient } from '@tanstack/react-query';
import { api, useAction, useApi } from '../../api/client';
import { confirm } from '../../ui';
import type { Crm, Project } from './crm';

/** Ein Weg für alle CRM-Bildschirme. Neue Anfragen erscheinen ohne Neuladen; im Hintergrund wird nicht abgefragt. */
export const useCrm = () => useApi<Crm>('local/crm', { refetchInterval: 15_000 });

type Changes = Partial<Pick<Project, 'stage' | 'nextDate' | 'nextStep'>>;
/** Speichert Status und Wiedervorlage. note legt vorher eine Notiz im Verlauf ab. */
export function useSaveProject(success: string) {
  const client = useQueryClient();
  return useAction(async (project: Project, changes: Changes, note?: string) => {
    if (note) await api('local/crm/notes', { body: { projectId: project.id, text: note } });
    // Der Server ersetzt immer alle drei Felder.
    return api<Project>('local/crm/project', { body: { projectId: project.id, stage: project.stage, nextDate: project.nextDate ?? '', nextStep: project.nextStep ?? '', ...changes } });
  }, {
    success,
    onDone: saved => client.setQueryData<Crm>(['local/crm'], crm => crm && { ...crm, projects: crm.projects.map(project => project.id === saved.id ? saved : project) })
  });
}

/** Nach dem Antworten auf eine neue Anfrage fragen, ob sie jetzt „In Kontakt“ ist. */
export function useAnswered() {
  const save = useSaveProject('Status ist jetzt „In Kontakt“.');
  return async (project: Project) => {
    if (project.stage !== 'new') return;
    if (await confirm({ title: 'Hast du geantwortet?', text: project.name + ' steht dann auf „In Kontakt“.', action: 'Ja, beantwortet', cancel: 'Noch nicht' })) await save.run(project, { stage: 'contacted' });
  };
}
