const zlib = require('zlib');

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function sanitizePdfText(str) {
  const normalized = String(str || '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u2022/g, '*')
    .replace(/[^\x20-\x7E]/g, ' ');
  return normalized
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapLines(text, maxChars = 84) {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) {
      cur = w;
    } else if (cur.length + 1 + w.length <= maxChars) {
      cur += ' ' + w;
    } else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

function normalizeEntries({ entries = [], fallbackText = '' }) {
  if (Array.isArray(entries) && entries.length > 0) {
    return entries.map(e => ({
      time: e.spoken_at_display || e.time || '',
      speaker: e.speaker_name || e.speaker || 'Participant',
      role: e.speaker_role || e.role || '',
      text: String(e.spoken_text || e.text || '').trim()
    })).filter(e => e.text);
  }
  const raw = String(fallbackText || '').trim();
  if (!raw) return [];
  return raw.split(/\r?\n+/).map(line => line.trim()).filter(Boolean).map(line => {
    const m = line.match(/^\[([^\]]+)\]\s*([^:]+):\s*(.+)$/);
    if (m) {
      const speakerRaw = m[2].trim();
      const roleMatch = speakerRaw.match(/\((tutor|student|educator|admin)\)$/i);
      const role = roleMatch ? roleMatch[1].toLowerCase() : '';
      const speaker = roleMatch ? speakerRaw.replace(/\s*\((tutor|student|educator|admin)\)$/i, '').trim() : speakerRaw;
      return { time: m[1].trim(), speaker, role, text: m[3].trim() };
    }
    return { time: '', speaker: 'Lesson Transcript', role: '', text: line };
  });
}

function formatEntriesAsText(entries) {
  return normalizeEntries({ entries }).map(e => {
    const roleTag = e.role ? ` (${e.role === 'tutor' ? 'Tutor' : (e.role === 'student' ? 'Student' : e.role)})` : '';
    const timeTag = e.time ? `[${e.time}] ` : '';
    return `${timeTag}${e.speaker}${roleTag}: ${e.text}`;
  }).join('\n\n');
}

function buildTranscriptTxtBuffer({ session = {}, entries = [], fallbackText = '' }) {
  const list = normalizeEntries({ entries, fallbackText });
  const header = [
    'AVIORA EDUCATION — VIRTUAL CLASSROOM LESSON TRANSCRIPT',
    '======================================================',
    `Subject: ${session.subject || '1-on-1 Mentorship'}`,
    `Educator: ${session.tutor_name || 'Faculty Educator'}`,
    `Student: ${session.student_name || 'Student'}`,
    session.requested_date ? `Date: ${session.requested_date}${session.requested_time ? ' • ' + session.requested_time : ''}` : null,
    `Exported: ${new Date().toISOString().replace('T', ' ').slice(0, 19)} UTC`,
    '======================================================',
    ''
  ].filter(Boolean).join('\n');

  const body = list.length > 0
    ? list.map(e => {
        const roleTag = e.role ? ` (${e.role === 'tutor' ? 'Tutor' : (e.role === 'student' ? 'Student' : e.role)})` : '';
        return `${e.time ? `[${e.time}] ` : ''}${e.speaker}${roleTag}:\n${e.text}`;
      }).join('\n\n')
    : 'No spoken transcript entries were recorded during this session.';

  return Buffer.from(`${header}\n${body}\n`, 'utf8');
}

function buildTranscriptPdfBuffer({ session = {}, entries = [], fallbackText = '' }) {
  const list = normalizeEntries({ entries, fallbackText });
  const pageCommands = [];
  let cmds = [];
  let y = 742;

  const pushPage = () => {
    if (cmds.length > 0) pageCommands.push(cmds.join('\n'));
    cmds = [];
    y = 742;
  };

  // Top gold accent strip + document header
  cmds.push('0.776 0.541 0.157 rg');
  cmds.push('48 756 516 4 re f');
  cmds.push('0.12 0.15 0.22 rg');
  cmds.push('BT /F2 16 Tf 48 730 Td (' + sanitizePdfText('AVIORA EDUCATION - LESSON TRANSCRIPT') + ') Tj ET');
  cmds.push('0.42 0.45 0.50 rg');
  cmds.push('BT /F1 10 Tf 48 712 Td (' + sanitizePdfText(`Subject: ${session.subject || 'Mentorship Session'}   |   Tutor: ${session.tutor_name || 'Educator'}   |   Student: ${session.student_name || 'Student'}`) + ') Tj ET');
  cmds.push('BT /F1 9.5 Tf 48 697 Td (' + sanitizePdfText(`Session Date: ${session.requested_date || 'N/A'} ${session.requested_time || ''}`) + ') Tj ET');
  cmds.push('0.88 0.85 0.78 rg 48 686 516 1 re f');
  y = 666;

  if (list.length === 0) {
    cmds.push('0.35 0.38 0.44 rg');
    cmds.push('BT /F1 11 Tf 48 ' + y + ' Td (' + sanitizePdfText('No spoken transcript entries were recorded for this lesson.') + ') Tj ET');
  } else {
    for (const item of list) {
      const roleTag = item.role ? ` (${item.role === 'tutor' ? 'Tutor' : (item.role === 'student' ? 'Student' : item.role)})` : '';
      const speakerLine = `${item.speaker}${roleTag}${item.time ? '   [' + item.time + ']' : ''}`;
      const bodyLines = wrapLines(item.text, 82);
      const neededHeight = 16 + bodyLines.length * 14 + 10;

      if (y - neededHeight < 52) {
        pushPage();
        cmds.push('0.776 0.541 0.157 rg 48 758 516 2 re f');
        y = 736;
      }

      cmds.push('0.659 0.431 0.102 rg');
      cmds.push('BT /F2 10.5 Tf 48 ' + y + ' Td (' + sanitizePdfText(speakerLine) + ') Tj ET');
      y -= 15;

      cmds.push('0.12 0.15 0.22 rg');
      for (const ln of bodyLines) {
        if (y < 52) {
          pushPage();
          y = 736;
          cmds.push('0.12 0.15 0.22 rg');
        }
        cmds.push('BT /F1 10.5 Tf 54 ' + y + ' Td (' + sanitizePdfText(ln) + ') Tj ET');
        y -= 14;
      }
      y -= 8;
    }
  }
  pushPage();

  // Assemble PDF objects cleanly with exact xref offsets
  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };

  const catalogId = addObj(''); // 1
  const pagesId = addObj('');   // 2
  const fontRegularId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'); // 3
  const fontBoldId = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>'); // 4

  const pageIds = [];
  for (const contentStr of pageCommands) {
    const contentBuf = Buffer.from(contentStr, 'latin1');
    const streamId = addObj(`<< /Length ${contentBuf.length} >>\nstream\n${contentStr}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 ${fontRegularId} 0 R /F2 ${fontBoldId} 0 R >> >> /Contents ${streamId} 0 R >>`
    );
    pageIds.push(pageId);
  }

  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map(id => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  const chunks = [Buffer.from('%PDF-1.4\n', 'latin1')];
  let byteOffset = chunks[0].length;
  const offsets = [0];

  for (let i = 0; i < objects.length; i++) {
    offsets.push(byteOffset);
    const objStr = `${i + 1} 0 obj\n${objects[i]}\nendobj\n`;
    const buf = Buffer.from(objStr, 'latin1');
    chunks.push(buf);
    byteOffset += buf.length;
  }

  const xrefStart = byteOffset;
  const xrefLines = [`xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n \n`);
  }
  xrefLines.push(`trailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`);
  chunks.push(Buffer.from(xrefLines.join(''), 'latin1'));

  return Buffer.concat(chunks);
}

// CRC32 table for pure Node PKZIP (.docx OOXML package)
const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    }
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function buildZipBuffer(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const rawBuf = Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
    const compBuf = zlib.deflateRawSync(rawBuf);
    const crc = crc32(rawBuf);

    const localHdr = Buffer.alloc(30);
    localHdr.writeUInt32LE(0x04034b50, 0); // local header signature
    localHdr.writeUInt16LE(20, 4);         // version needed
    localHdr.writeUInt16LE(0x0800, 6);     // UTF-8 flag
    localHdr.writeUInt16LE(8, 8);          // deflate method
    localHdr.writeUInt16LE(0, 10);
    localHdr.writeUInt16LE(0, 12);
    localHdr.writeUInt32LE(crc, 14);
    localHdr.writeUInt32LE(compBuf.length, 18);
    localHdr.writeUInt32LE(rawBuf.length, 22);
    localHdr.writeUInt16LE(nameBuf.length, 26);
    localHdr.writeUInt16LE(0, 28);

    localParts.push(localHdr, nameBuf, compBuf);

    const centralHdr = Buffer.alloc(46);
    centralHdr.writeUInt32LE(0x02014b50, 0);
    centralHdr.writeUInt16LE(20, 4);
    centralHdr.writeUInt16LE(20, 6);
    centralHdr.writeUInt16LE(0x0800, 8);
    centralHdr.writeUInt16LE(8, 10);
    centralHdr.writeUInt16LE(0, 12);
    centralHdr.writeUInt16LE(0, 14);
    centralHdr.writeUInt32LE(crc, 16);
    centralHdr.writeUInt32LE(compBuf.length, 20);
    centralHdr.writeUInt32LE(rawBuf.length, 24);
    centralHdr.writeUInt16LE(nameBuf.length, 28);
    centralHdr.writeUInt16LE(0, 30);
    centralHdr.writeUInt16LE(0, 32);
    centralHdr.writeUInt16LE(0, 34);
    centralHdr.writeUInt16LE(0, 36);
    centralHdr.writeUInt32LE(0, 38);
    centralHdr.writeUInt32LE(offset, 42);

    centralParts.push(centralHdr, nameBuf);
    offset += localHdr.length + nameBuf.length + compBuf.length;
  }

  const centralDirBuf = Buffer.concat(centralParts);
  const endHdr = Buffer.alloc(22);
  endHdr.writeUInt32LE(0x06054b50, 0);
  endHdr.writeUInt16LE(0, 4);
  endHdr.writeUInt16LE(0, 6);
  endHdr.writeUInt16LE(entries.length, 8);
  endHdr.writeUInt16LE(entries.length, 10);
  endHdr.writeUInt32LE(centralDirBuf.length, 12);
  endHdr.writeUInt32LE(offset, 16);
  endHdr.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDirBuf, endHdr]);
}

function buildTranscriptDocxBuffer({ session = {}, entries = [], fallbackText = '' }) {
  const list = normalizeEntries({ entries, fallbackText });

  const transcriptParagraphs = list.length > 0
    ? list.map(e => {
        const roleTag = e.role ? ` (${e.role === 'tutor' ? 'Tutor' : (e.role === 'student' ? 'Student' : e.role)})` : '';
        const timeStr = e.time ? ` [${e.time}]` : '';
        return `
      <w:p>
        <w:pPr><w:spacing w:before="120" w:after="40"/></w:pPr>
        <w:r>
          <w:rPr><w:b/><w:color w:val="C68A28"/><w:sz w:val="20"/></w:rPr>
          <w:t xml:space="preserve">${escapeXml(e.speaker + roleTag)}</w:t>
        </w:r>
        <w:r>
          <w:rPr><w:color w:val="6B7280"/><w:sz w:val="18"/></w:rPr>
          <w:t xml:space="preserve">${escapeXml(timeStr)}</w:t>
        </w:r>
      </w:p>
      <w:p>
        <w:pPr><w:spacing w:after="160" w:line="276" w:lineRule="auto"/></w:pPr>
        <w:r>
          <w:rPr><w:color w:val="1F2937"/><w:sz w:val="22"/></w:rPr>
          <w:t xml:space="preserve">${escapeXml(e.text)}</w:t>
        </w:r>
      </w:p>`;
      }).join('')
    : `
      <w:p>
        <w:r><w:t>No spoken transcript entries were recorded during this session.</w:t></w:r>
      </w:p>`;

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">
  <w:body>
    <w:p>
      <w:pPr><w:spacing w:after="80"/></w:pPr>
      <w:r>
        <w:rPr><w:b/><w:color w:val="14171E"/><w:sz w:val="32"/></w:rPr>
        <w:t>Aviora Education — Lesson Transcript</w:t>
      </w:r>
    </w:p>
    <w:p>
      <w:pPr><w:spacing w:after="180"/><w:pBdr><w:bottom w:val="single" w:sz="12" w:space="6" w:color="C68A28"/></w:pBdr></w:pPr>
      <w:r>
        <w:rPr><w:color w:val="4B5563"/><w:sz w:val="20"/></w:rPr>
        <w:t xml:space="preserve">${escapeXml(`Subject: ${session.subject || '1-on-1 Lesson'}  |  Tutor: ${session.tutor_name || 'Faculty'}  |  Student: ${session.student_name || 'Student'}  |  Date: ${session.requested_date || 'N/A'} ${session.requested_time || ''}`)}</w:t>
      </w:r>
    </w:p>
    ${transcriptParagraphs}
    <w:sectPr><w:pgSz w:w="12240" w:h="15840"/><w:pgMar w:top="1080" w:right="1080" w:bottom="1080" w:left="1080"/></w:sectPr>
  </w:body>
</w:document>`;

  const contentTypesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
</Types>`;

  const relsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

  const wordRelsXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>`;

  return buildZipBuffer([
    { name: '[Content_Types].xml', data: contentTypesXml },
    { name: '_rels/.rels', data: relsXml },
    { name: 'word/_rels/document.xml.rels', data: wordRelsXml },
    { name: 'word/document.xml', data: documentXml }
  ]);
}

module.exports = {
  normalizeEntries,
  formatEntriesAsText,
  buildTranscriptTxtBuffer,
  buildTranscriptPdfBuffer,
  buildTranscriptDocxBuffer
};
