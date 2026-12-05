import * as XLSX from 'xlsx';

export async function downloadWorkbookUniversal(wb: XLSX.WorkBook, filename: string) {
  const base64Data = XLSX.write(wb, { bookType: 'xlsx', type: 'base64' });
  const mime = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

  // 1. Direct Native Android Bridge (zero permission failures)
  if (typeof window !== 'undefined' && (window as any).CollectIQAndroid?.saveAndShareBase64) {
    (window as any).CollectIQAndroid.saveAndShareBase64(base64Data, filename, mime);
    return;
  }

  // 2. Desktop / Mobile Browser Download
  const arrayBuf = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const blob = new Blob([arrayBuf], { type: mime });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
