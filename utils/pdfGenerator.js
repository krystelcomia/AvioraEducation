/**
 * Standards-compliant PDF 1.4 generator for Aviora Education Official Certificates.
 * Produces a landscape Letter (792 x 612 pt) certificate with cream/gold borders,
 * institution header, recipient name, course title, issuance date, certificate ID,
 * and verification footer using built-in PDF Helvetica / Times fonts (zero deps).
 */

function escapePdfText(value) {
  const clean = String(value == null ? '' : value)
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)')
    .replace(/\s+/g, ' ')
    .trim();
  return clean;
}

function wrapText(text, maxChars) {
  const words = escapePdfText(text).split(' ').filter(Boolean);
  if (words.length === 0) return [''];
  const lines = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    if ((current + ' ' + words[i]).length <= maxChars) {
      current += ' ' + words[i];
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

function approxCenteredX(pageWidth, text, fontSize, factor = 0.50) {
  const estWidth = String(text || '').length * fontSize * factor;
  return Math.max(48, Math.round((pageWidth - estWidth) / 2));
}

function buildCertificatePdfBuffer(cert = {}, setup = {}) {
  const W = 792;
  const H = 612;

  const siteName = escapePdfText(setup.siteName || 'AVIORA EDUCATION');
  const tagline = escapePdfText(setup.tagline || 'Your Potential. Your Path. Your Future.');
  const studentName = escapePdfText(cert.student_name || 'Student Scholar');
  const courseTitle = escapePdfText(cert.course_title || 'Academic Mastery Program');
  const programType = escapePdfText(cert.program_type || 'Certificate of Completion');
  const certCode = escapePdfText(cert.certificate_code || 'AVI-CERT-PENDING');
  const issuerName = escapePdfText(cert.issuer_name || 'Aviora Education Academic Board');
  const issuedRaw = cert.issued_at || cert.completion_date || new Date().toISOString().slice(0, 10);
  let formattedDate = escapePdfText(issuedRaw);
  try {
    const dt = new Date(issuedRaw);
    if (!Number.isNaN(dt.getTime())) {
      formattedDate = escapePdfText(dt.toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' }));
    }
  } catch (e) {}

  const courseLines = wrapText(courseTitle, 52).slice(0, 2);

  const ops = [];
  // Warm cream background
  ops.push('0.980 0.969 0.949 rg');
  ops.push(`0 0 ${W} ${H} re f`);

  // Inner white parchment panel
  ops.push('1 1 1 rg');
  ops.push('36 36 720 540 re f');

  // Outer rich gold border
  ops.push('0.776 0.541 0.157 RG');
  ops.push('3 w');
  ops.push('28 28 736 556 re S');

  // Inner hairline charcoal/gold border
  ops.push('0.478 0.310 0.020 RG');
  ops.push('1 w');
  ops.push('38 38 716 536 re S');

  // Top gold accent ribbon bar
  ops.push('0.776 0.541 0.157 rg');
  ops.push('38 552 716 22 re f');

  // Bottom dark charcoal footer accent band
  ops.push('0.110 0.125 0.161 rg');
  ops.push('38 38 716 34 re f');

  // Corner gold medallions
  ops.push('0.776 0.541 0.157 rg');
  ops.push('54 520 10 10 re f');
  ops.push('728 520 10 10 re f');

  // Brand heading
  const upperBrand = siteName.toUpperCase();
  ops.push('BT');
  ops.push('/F2 13 Tf');
  ops.push('0.478 0.310 0.020 rg');
  ops.push(`1 0 0 1 ${approxCenteredX(W, upperBrand, 13, 0.58)} 512 Tm`);
  ops.push(`(${upperBrand}) Tj`);
  ops.push('ET');

  // Certificate main headline
  const mainTitle = programType.toUpperCase();
  ops.push('BT');
  ops.push('/F3 28 Tf');
  ops.push('0.110 0.125 0.161 rg');
  ops.push(`1 0 0 1 ${approxCenteredX(W, mainTitle, 28, 0.56)} 465 Tm`);
  ops.push(`(${mainTitle}) Tj`);
  ops.push('ET');

  // Decorative divider line under headline
  ops.push('0.776 0.541 0.157 RG');
  ops.push('1.5 w');
  ops.push('236 446 m 556 446 l S');

  // Subtitle "This official certificate is proudly presented to"
  const sub1 = 'THIS OFFICIAL CERTIFICATE IS PROUDLY PRESENTED TO';
  ops.push('BT');
  ops.push('/F1 10 Tf');
  ops.push('0.350 0.370 0.420 rg');
  ops.push(`1 0 0 1 ${approxCenteredX(W, sub1, 10, 0.54)} 414 Tm`);
  ops.push(`(${sub1}) Tj`);
  ops.push('ET');

  // Recipient Name (Prominent serif italic/bold look)
  ops.push('BT');
  ops.push('/F3 34 Tf');
  ops.push('0.478 0.310 0.020 rg');
  ops.push(`1 0 0 1 ${approxCenteredX(W, studentName, 34, 0.50)} 360 Tm`);
  ops.push(`(${studentName}) Tj`);
  ops.push('ET');

  // Name underline
  ops.push('0.850 0.780 0.620 RG');
  ops.push('1 w');
  ops.push('176 346 m 616 346 l S');

  // Achievement statement
  const sub2 = 'for successfully fulfilling all academic requirements and completing';
  ops.push('BT');
  ops.push('/F1 12 Tf');
  ops.push('0.250 0.270 0.320 rg');
  ops.push(`1 0 0 1 ${approxCenteredX(W, sub2, 12, 0.48)} 314 Tm`);
  ops.push(`(${sub2}) Tj`);
  ops.push('ET');

  // Course / Program title (1-2 lines)
  let courseY = 276;
  for (const cLine of courseLines) {
    ops.push('BT');
    ops.push('/F2 20 Tf');
    ops.push('0.110 0.125 0.161 rg');
    ops.push(`1 0 0 1 ${approxCenteredX(W, cLine, 20, 0.52)} ${courseY} Tm`);
    ops.push(`(${cLine}) Tj`);
    ops.push('ET');
    courseY -= 26;
  }

  // Tagline caption
  ops.push('BT');
  ops.push('/F1 10 Tf');
  ops.push('0.450 0.470 0.520 rg');
  ops.push(`1 0 0 1 ${approxCenteredX(W, tagline, 10, 0.46)} 214 Tm`);
  ops.push(`(${tagline}) Tj`);
  ops.push('ET');

  // Signature & Metadata Columns
  // Left signature line: Date Issued
  ops.push('0.400 0.420 0.460 RG');
  ops.push('0.8 w');
  ops.push('88 135 m 276 135 l S');
  ops.push('BT');
  ops.push('/F2 11 Tf');
  ops.push('0.110 0.125 0.161 rg');
  ops.push(`1 0 0 1 112 146 Tm`);
  ops.push(`(${formattedDate}) Tj`);
  ops.push('ET');
  ops.push('BT');
  ops.push('/F1 9 Tf');
  ops.push('0.450 0.470 0.520 rg');
  ops.push(`1 0 0 1 136 120 Tm`);
  ops.push('(Date of Issuance) Tj');
  ops.push('ET');

  // Center Gold Seal Circle approximation (Octagon/diamond crest + text)
  ops.push('0.776 0.541 0.157 RG');
  ops.push('2 w');
  ops.push('366 136 m 396 166 l 426 136 l 396 106 l 366 136 l S');
  ops.push('BT');
  ops.push('/F2 8 Tf');
  ops.push('0.478 0.310 0.020 rg');
  ops.push('1 0 0 1 376 133 Tm');
  ops.push('(VERIFIED) Tj');
  ops.push('ET');

  // Right signature line: Academic Board / Issuer
  ops.push('0.400 0.420 0.460 RG');
  ops.push('0.8 w');
  ops.push('516 135 m 704 135 l S');
  const clippedIssuer = issuerName.slice(0, 36);
  ops.push('BT');
  ops.push('/F2 10 Tf');
  ops.push('0.110 0.125 0.161 rg');
  ops.push(`1 0 0 1 ${Math.max(518, Math.round(610 - clippedIssuer.length * 2.7))} 146 Tm`);
  ops.push(`(${clippedIssuer}) Tj`);
  ops.push('ET');
  ops.push('BT');
  ops.push('/F1 9 Tf');
  ops.push('0.450 0.470 0.520 rg');
  ops.push('1 0 0 1 564 120 Tm');
  ops.push('(Authorized Signatory) Tj');
  ops.push('ET');

  // Footer band white text: Certificate ID & Verification Notice
  ops.push('BT');
  ops.push('/F2 9 Tf');
  ops.push('0.960 0.870 0.650 rg');
  ops.push('1 0 0 1 56 51 Tm');
  ops.push(`(Certificate ID: ${certCode}) Tj`);
  ops.push('ET');

  const verifyRight = 'Verify authenticity on Aviora Education using the Certificate ID';
  ops.push('BT');
  ops.push('/F1 8 Tf');
  ops.push('0.900 0.900 0.920 rg');
  ops.push('1 0 0 1 462 51 Tm');
  ops.push(`(${verifyRight}) Tj`);
  ops.push('ET');

  const streamContent = ops.join('\n') + '\n';
  const streamLen = Buffer.byteLength(streamContent, 'utf8');

  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    `3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${W} ${H}] /Resources << /Font << /F1 4 0 R /F2 5 0 R /F3 6 0 R >> >> /Contents 7 0 R >>\nendobj\n`,
    '4 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n',
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>\nendobj\n',
    '6 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold >>\nendobj\n',
    `7 0 obj\n<< /Length ${streamLen} >>\nstream\n${streamContent}endstream\nendobj\n`
  ];

  const header = '%PDF-1.4\n';
  const chunks = [Buffer.from(header, 'utf8')];
  const offsets = [0];
  let byteOffset = Buffer.byteLength(header, 'utf8');

  for (const objStr of objects) {
    offsets.push(byteOffset);
    const buf = Buffer.from(objStr, 'utf8');
    chunks.push(buf);
    byteOffset += buf.length;
  }

  const xrefOffset = byteOffset;
  let xref = `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (let i = 1; i <= objects.length; i++) {
    xref += `${String(offsets[i]).padStart(10, '0')} 00000 n \n`;
  }
  const trailer = `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  chunks.push(Buffer.from(xref + trailer, 'utf8'));
  return Buffer.concat(chunks);
}

module.exports = {
  buildCertificatePdfBuffer
};
