// Builds the CV PDFs (EN + PT + ES) from _cv/{en,pt,es}.json with Chrome (single column, real text, ATS-friendly).
// Usage: node build-cv.mjs            -> pdf/cv/Franklin_Ferreira_Staff_Data_Engineer_CV_{EN,PT,ES}.pdf (+ legacy alias = PT)
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { chromium } from '@playwright/test';
import { ROOT, TOOLS, OUT, readJson } from './verify/lib/common.mjs';
import { range } from './verify/lib/dates.mjs';

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function renderHtml(c) {
  const L = c.lang;
  const d = (a, b) => esc(range(a, b, L));
  const css = fs.readFileSync(path.join(ROOT, '_cv/cv.css'), 'utf8').replaceAll('{{FONTS}}', pathToFileURL(path.join(ROOT, 'fonts/poppins')).href);
  const k = c.contact;
  const exp = c.experience.map((co) => `
  <div class="company">
    <div class="company-head"><span class="company-name">${esc(co.company)}</span>${co.note ? ` <span class="co-note">(${esc(co.note)})</span>` : ''} <span class="when">| ${d(co.start, co.end)}</span></div>
    ${co.roles.map((r) => `
    <div class="role">
      <div class="role-head"><span class="role-title">${esc(r.title)}</span> <span class="when">| ${d(r.start, r.end)}</span></div>
      ${r.intro ? `<p class="intro">${esc(r.intro)}</p>` : ''}
      <ul class="b">${r.bullets.map((b) => `<li>${esc(b)}</li>`).join('')}</ul>
      ${r.tech ? `<p class="tech"><b>${esc(c.labels.technologies)}</b> ${esc(r.tech)}</p>` : ''}
    </div>`).join('')}
  </div>`).join('');
  // The last word of a title and its "| date" form one unbreakable unit, so a wrapped line never starts with a lone "|". Plain spaces plus white-space:nowrap:
  // a no-break space (U+00A0) would reach pypdf/pdfminer as that very character, glued to the title ("Engineering | Jul 2022").
  const bind = (text, when) => { const i = text.lastIndexOf(' '); return `${i < 0 ? '' : esc(text.slice(0, i)) + ' '}<span class="nb">${esc(text.slice(i + 1))} <span class="when">| ${when}</span></span>`; };
  // No "career path" strip: it repeated every role with only a start date, and a parser can read each of its cells as a separate (undated) job.
  // key numbers as one paragraph: every figure is followed by its own label, in the text stream and in layout-based extraction alike
  // rows of two, so a line never ends with a dangling separator (three per row does not fit the longer PT/ES labels)
  const kpiRow = (hs) => hs.map((h) => `<span class="k"><span class="n">${esc(h.value)}</span> ${esc(h.label)}</span>`).join(' <span class="sep">|</span> ');
  const kpis = c.highlights ? `<p class="kpis">${c.highlights.reduce((rows, h, i) => { (i % 2 ? rows[rows.length - 1] : rows[rows.push([]) - 1]).push(h); return rows; }, []).map(kpiRow).join('<br>')}</p>` : '';
  return `<!doctype html>
<html lang="${c.htmlLang}"><head><meta charset="utf-8"><title>${esc(c.pdfTitle)}</title><style>${css}</style></head>
<body>
<header class="cv-head">
  <h1>${esc(c.name)}</h1>
  <p class="headline">${esc(c.headline)}</p>
  <p class="loc"><span>${esc(c.location)}</span>${k.phone ? `<span><a href="${esc(k.phoneUrl)}">${esc(k.phone)}</a></span>` : ''}</p>
  <p class="tagline">${esc(c.tagline)}</p>
  <p class="contact"><span><a href="mailto:${k.email}">${k.email}</a></span><span><a href="${k.linkedinUrl}">${k.linkedin}</a></span><span><a href="${k.githubUrl}">${k.github}</a></span><span><a href="${k.portfolioUrl}">${k.portfolio}</a></span></p>
</header>
<section><h2>${esc(c.labels.summary)}</h2><p class="summary">${esc(c.summary)}</p>${kpis}</section>
<section><h2>${esc(c.labels.competencies)}</h2><ul class="comp">${c.competencies.map((x) => `<li><b>${esc(x.label)}:</b> ${esc(x.items)}</li>`).join('')}</ul></section>
<section><h2>${esc(c.labels.experience)}</h2>${exp}</section>
<section><h2>${esc(c.labels.education)}</h2>${c.education.map((e) => `<div class="edu"><b>${esc(e.school)}</b> — ${bind(e.degree, d(e.start, e.end))}</div>`).join('')}</section>
<section><h2>${esc(c.labels.certifications)}</h2>${c.certifications.map((x) => `<div class="cert"><b>${esc(x.title)}</b> — <span class="small">${bind(x.issuer, d(x.date))}</span></div>${x.desc ? `<p class="cert-desc">${esc(x.desc)}</p>` : ''}`).join('')}${c.courses ? `<p class="courses"><b>${esc(c.labels.courses)}:</b> ${c.courses.map(esc).join('; ')}.</p>` : ''}</section>
<section><h2>${esc(c.labels.talks)}</h2>${c.talks.map((x) => `<div class="talk">${bind(x.title, d(x.start, x.end))}</div>${x.detail ? `<p class="cert-desc">${esc(x.detail)}</p>` : ''}`).join('')}</section>
<section><h2>${esc(c.labels.languages)}</h2><p class="lang-row">${c.languages.map((x) => `<span><b>${esc(x.name)}</b> — ${esc(x.level)}</span>`).join('; ')}</p></section>
</body></html>`;
}

if (process.argv[1] && import.meta.url === `file:///${process.argv[1].replace(/\\/g, '/')}`) {
  fs.mkdirSync(OUT, { recursive: true });
  const browser = await chromium.launch({ channel: 'chrome' });
  const outDir = process.env.CV_OUT_DIR || path.join(ROOT, 'pdf/cv'); // CV_OUT_DIR: build somewhere else (e.g. a mirror) when the real PDFs are open in a viewer
  for (const lang of ['en', 'pt', 'es']) {
    const c = readJson(path.join(ROOT, `_cv/${lang}.json`));
    const htmlFile = path.join(OUT, `cv-${lang}.html`);
    fs.writeFileSync(htmlFile, renderHtml(c));
    const page = await browser.newPage();
    await page.goto(pathToFileURL(htmlFile).href, { waitUntil: 'load' });
    await page.evaluate(() => document.fonts.ready);
    const raw = path.join(OUT, `cv-${lang}.raw.pdf`);
    await page.pdf({ path: raw, format: 'A4', printBackground: true, preferCSSPageSize: true, tagged: true, outline: false });
    await page.close();
    const dest = path.join(outDir, `Franklin_Ferreira_Staff_Data_Engineer_CV_${lang.toUpperCase()}.pdf`);
    execFileSync('python', ['-I', path.join(TOOLS, 'pdf_meta.py'), raw, dest, c.htmlLang, c.pdfTitle, c.pdfSubject, c.pdfKeywords], { stdio: 'inherit' });
  }
  await browser.close();
  // legacy alias: the old URL keeps working and now serves the (Portuguese) updated CV
  fs.copyFileSync(path.join(outDir, 'Franklin_Ferreira_Staff_Data_Engineer_CV_PT.pdf'), path.join(outDir, 'Franklin_Ferreira_Cientista_de_Dados_CV.pdf'));
  console.log('CVs built:', fs.readdirSync(outDir).join(', '));
}
