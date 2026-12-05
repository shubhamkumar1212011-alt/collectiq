import * as XLSX from 'xlsx';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export async function downloadWorkbookUniversal(wb: XLSX.WorkBook, filename: string) {
  try {
    if (Capacitor.isNativePlatform()) {
      const base64Data = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
      const saved = await Filesystem.writeFile({
        path: filename,
        data: base64Data,
        directory: Directory.Cache,
      });
      await Share.share({
        title: filename,
        text: `CollectIQ Excel Export: ${filename}`,
        url: saved.uri,
        dialogTitle: 'Save or Share Excel File',
      });
      return;
    }

    const arrayBuf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
    const blob = new Blob([arrayBuf], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  } catch (err) {
    console.error('Excel export failed:', err);
    alert('Could not export Excel file. Please check storage/share permissions.');
  }
}
