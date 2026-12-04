/**
 * "Download PDF" for any device, including phones where the print dialog is awkward.
 *
 * The bill is cloned into an off-screen frame at true A4 width (on a phone the on-screen sheet
 * reflows to the screen width), drawn to a canvas, and placed on A4 pages. Libraries are loaded
 * only when someone taps the button, so the page itself stays small.
 */
const A4_W_MM = 210;
const A4_H_MM = 297;

export async function downloadBillPdf(source: HTMLElement, fileName: string): Promise<void> {
  const [{ default: html2canvas }, { jsPDF }] = await Promise.all([
    import('html2canvas-pro'),
    import('jspdf'),
  ]);

  const frame = document.createElement('div');
  frame.className = 'pdf-render';
  frame.setAttribute('aria-hidden', 'true');
  frame.appendChild(source.cloneNode(true));
  document.body.appendChild(frame);
  try {
    await document.fonts.ready;
    const sheet = frame.firstElementChild as HTMLElement;
    const canvas = await html2canvas(sheet, {
      scale: 2,
      backgroundColor: '#ffffff',
      useCORS: false,
      logging: false,
    });

    const pdf = new jsPDF({ unit: 'mm', format: 'a4', orientation: 'portrait', compress: true });
    const pxPerMm = canvas.width / A4_W_MM;
    const pageHeightPx = Math.floor(A4_H_MM * pxPerMm);
    // A few millimetres past the page (borders, rounding) is not worth a blank extra page.
    const pages = Math.max(1, Math.ceil((canvas.height - 6 * pxPerMm) / pageHeightPx));

    for (let i = 0; i < pages; i++) {
      const slice = document.createElement('canvas');
      slice.width = canvas.width;
      slice.height = Math.min(pageHeightPx, canvas.height - i * pageHeightPx);
      const ctx = slice.getContext('2d');
      if (!ctx) throw new Error('This browser cannot draw the PDF.');
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, slice.width, slice.height);
      ctx.drawImage(canvas, 0, -i * pageHeightPx);
      if (i > 0) pdf.addPage();
      pdf.addImage(
        slice.toDataURL('image/jpeg', 0.92),
        'JPEG',
        0,
        0,
        A4_W_MM,
        slice.height / pxPerMm,
      );
    }
    pdf.setProperties({ title: fileName.replace(/\.pdf$/, ''), creator: 'Kinley Homestay' });
    pdf.save(fileName);
  } finally {
    frame.remove();
  }
}
