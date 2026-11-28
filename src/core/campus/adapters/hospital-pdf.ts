import { Directory, File, Paths } from 'expo-file-system';

import { t } from '@/i18n';

/**
 * Medical report PDFs (校医院 downloadFile.do) go straight from the adapter to the phone's PDF
 * viewer: written to the app's private cache, opened with File.preview (Android: ACTION_VIEW on
 * the FileSystemFileProvider content URI with a read grant), and never handed to a plugin or the
 * model. Only the last opened report stays in the cache (the viewer may still be reading it); the
 * folder is emptied before the next one and on sign-out.
 */

const DIR = 'hospital-reports';

/** Remove every cached report. */
export function clearReportFiles() {
  try {
    const dir = new Directory(Paths.cache, DIR);
    if (dir.exists) dir.delete();
  } catch {
    // nothing cached, or already gone
  }
}

/** Write the PDF (base64) to the cache and open it in the system viewer. */
export async function openReportPdf(base64: string, title: string) {
  clearReportFiles();
  const dir = new Directory(Paths.cache, DIR);
  dir.create({ idempotent: true, intermediates: true });
  const name = `report-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}.pdf`;
  const file = new File(dir, name);
  file.create({ overwrite: true });
  await file.write(base64, { encoding: 'base64' });
  if (!(await file.canPreview({ mimeType: 'application/pdf' }).catch(() => false))) throw new Error(t('app.campus.errors.hospitalNoViewer'));
  await file.preview({ mimeType: 'application/pdf', title });
}
