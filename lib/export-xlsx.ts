import * as XLSX from 'xlsx';
import { Capacitor } from '@capacitor/core';
import { Filesystem, Directory } from '@capacitor/filesystem';
import { Share } from '@capacitor/share';

export async function downloadWorkbookUniversal(wb: XLSX.WorkBook, filename: string) {
  const base64Data = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
  const arrayBuf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  // 1. Try Native Capacitor Filesystem + Share (when running rebuilt APK)
  if (Capacitor.isNativePlatform()) {
    try {
      const saved = await Filesystem.writeFile({
        path: filename,
        data: base64Data,
        directory: Directory.Documents,
      });
      await Share.share({
        title: filename,
        text: `CollectIQ Export: ${filename}`,
        url: saved.uri,
        dialogTitle: 'Save or Share Excel File',
      });
      return;
    } catch (nativeErr) {
      console.warn('Native Capacitor share fallback to Web Share / Data URI:', nativeErr);
    }
  }

  // 2. Try Android WebView / Mobile Browser Web Share API with File
  try {
    const file = new File([arrayBuf], filename, { type: mime });
    if (typeof navigator !== 'undefined' && navigator.canShare && navigator.canShare({ files: [file] })) {
      await navigator.share({
        files: [file],
        title: filename,
      });
      return;
    }
  } catch (shareErr: any) {
    if (shareErr?.name === 'AbortError') return; // user cancelled share sheet
  }

  // 3. Universal Blob / Data-URI Download Fallback (Desktop + Older Android WebView)
  try {
    const blob = new Blob([arrayBuf], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 2000);
  } catch {
    window.location.href = `data:${mime};base64,${base64Data}`;
  }
}
