function escape(value: string) {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

export function emailLayout(
  subject: string,
  paragraphs: string[],
  action?: { label: string; link: string },
  lang = 'en',
) {
  const link = action && new URL(action.link);
  if (link && !['https:', 'http:'].includes(link.protocol)) throw new Error('Invalid email link');
  const url = action && escape(action.link);
  const text = [...paragraphs];
  if (action) text.splice(1, 0, action.label + '\n' + action.link);
  const paragraph = (p: string) =>
    `<p style="font-size:16px;line-height:1.6;margin:0 0 20px;color:#34465a">${escape(p)}</p>`;
  const html = `<!doctype html>
<html lang="${escape(lang)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>${escape(subject)}</title></head>
<body style="margin:0;background:#f3f6f8;font-family:Arial,Helvetica,sans-serif;color:#0c2536">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#f3f6f8"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" cellspacing="0" cellpadding="0" bgcolor="#ffffff" style="max-width:560px;border-radius:14px">
<tr><td bgcolor="#0c2536" style="border-radius:14px 14px 0 0;border-bottom:4px solid #ffc565;padding:23px 28px;font-size:19px;font-weight:bold;letter-spacing:1px;color:#ffffff">MY RIDE <span style="color:#ffc565">NEPAL</span></td></tr>
<tr><td style="padding:30px 28px 12px">
<h1 style="font-size:26px;line-height:1.25;margin:0 0 18px">${escape(subject)}</h1>
${paragraph(paragraphs[0]!)}
${action ? `<table role="presentation" cellspacing="0" cellpadding="0" style="margin-bottom:24px"><tr><td bgcolor="#00726b" style="border-radius:10px;mso-padding-alt:14px 22px"><a href="${url}" style="display:inline-block;padding:14px 22px;color:#ffffff;text-decoration:none;font-size:16px;font-weight:bold">${escape(action.label)}</a></td></tr></table>` : ''}
${paragraphs.slice(1).map(paragraph).join('')}
</td></tr>
${action ? `<tr><td style="border-top:1px solid #dce3eb;padding:20px 28px;font-size:13px;line-height:1.6;color:#47586b">If the button doesn’t open, copy this link into your browser.<br><a style="color:#005b56;word-break:break-all;overflow-wrap:anywhere" href="${url}">${url}</a></td></tr>` : ''}
</table></td></tr></table></body></html>`;
  return { subject, text: text.join('\n\n'), html };
}
