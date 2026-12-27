import { contextBridge, ipcRenderer } from 'electron';

contextBridge.exposeInMainWorld('gayatriPrint', {
  printHtml: (html: string, kind: 'receipt' | 'roll'): Promise<boolean> =>
    ipcRenderer.invoke('gayatri:print-html', { html, kind }),
  exportPdf: (html: string, filename: string, kind: 'receipt' | 'roll'): Promise<'SAVED' | 'CANCELLED' | 'FAILED'> =>
    ipcRenderer.invoke('gayatri:export-pdf', { html, filename, kind }),
});
