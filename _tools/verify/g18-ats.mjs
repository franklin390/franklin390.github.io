// G18 — ATS simulation: the three CV PDFs are read by SIX independent text extractors (pdftotext raw / layout / reading order, pypdf, PyMuPDF, pdfminer.six)
// through a deliberately plain resume parser (_tools/ats_sim.py) and compared with the CV source (_cv/<lang>.json). For every extractor:
//   - the first line is the name, e-mail and phone are findable
//   - the section headings are standalone lines, in order, and the core ones use names an ATS recognises
//   - EVERY dated entry has its title and its date on ONE line, in document order (a title that wraps leaves its date on a line of its own,
//     and a parser then pairs the date with the wrong words: this is how the research talk used to be read as "cells | Aug 2018 – Aug 2019")
//   - every language ("Language — level") is on one line and every skill the CV lists is readable as plain words (no ligature characters, no split words)
// G7 checks the PDF's typography and structure; G18 checks what a parser actually gets out of it. Needs `pdfminer.six` (see README).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { Gate } from './lib/report.mjs';
import { range } from './lib/dates.mjs';
import { ROOT, TOOLS, readJson, LANGS } from './lib/common.mjs';
import { CV_FILES } from './g3-facts.mjs';

export const id = 'G18';

const READERS = 6;
// Section names ATS parsers map to a standard section. Talks/research has no standard name, so it is not listed.
const STANDARD = {
  en: {
    summary: ['summary', 'professional summary', 'profile', 'professional profile'],
    competencies: ['skills', 'core competencies', 'technical skills', 'key skills', 'core skills', 'competencies'],
    experience: ['experience', 'work experience', 'professional experience', 'work history', 'employment history'],
    education: ['education', 'academic background'],
    certifications: ['certifications', 'certificates', 'licenses & certifications', 'licenses and certifications'],
    languages: ['languages'],
  },
  pt: {
    summary: ['resumo', 'resumo profissional', 'perfil', 'perfil profissional'],
    competencies: ['competências', 'habilidades', 'competências técnicas', 'skills'],
    experience: ['experiência', 'experiência profissional', 'histórico profissional'],
    education: ['formação', 'formação acadêmica', 'educação'],
    certifications: ['certificações', 'certificados', 'cursos e certificações'],
    languages: ['idiomas'],
  },
  es: {
    summary: ['resumen', 'resumen profesional', 'perfil', 'perfil profesional'],
    competencies: ['competencias', 'habilidades', 'competencias técnicas', 'skills'],
    experience: ['experiencia', 'experiencia profesional', 'experiencia laboral', 'historial profesional'],
    education: ['formación', 'formación académica', 'educación'],
    certifications: ['certificaciones', 'certificados'],
    languages: ['idiomas'],
  },
};
const ORDER = ['summary', 'competencies', 'experience', 'education', 'certifications', 'talks', 'languages'];

/** The dated entries in document order, spelled exactly as build-cv.mjs prints them: "title | date". */
export function expectedEntries(c, lang) {
  const out = [];
  for (const co of c.experience) {
    out.push({ kind: 'employer', text: `${co.company}${co.note ? ` (${co.note})` : ''} | ${range(co.start, co.end, lang)}` });
    for (const r of co.roles) out.push({ kind: 'role', text: `${r.title} | ${range(r.start, r.end, lang)}` });
  }
  for (const e of c.education) out.push({ kind: 'education', text: `${e.school} — ${e.degree} | ${range(e.start, e.end, lang)}` });
  for (const x of c.certifications) out.push({ kind: 'certification', text: `${x.title} — ${x.issuer} | ${range(x.date, undefined, lang)}` });
  for (const x of c.talks) out.push({ kind: 'talk', text: `${x.title} | ${range(x.start, x.end, lang)}` });
  return out;
}

export async function run() {
  const g = new Gate('G18', 'ATS simulation (6 PDF text extractors × EN, PT & ES)');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ats-spec-'));
  try {
    for (const lang of LANGS) {
      const L = lang.toUpperCase();
      const c = readJson(path.join(ROOT, `_cv/${lang}.json`));
      const pdf = path.join(ROOT, CV_FILES[lang]);
      if (!fs.existsSync(pdf)) { g.fail(`[${L}] CV missing: ${CV_FILES[lang]}`); continue; }

      // the headings the parser will look for must be names it knows (competencies: "Core competencies" is accepted next to "Skills")
      const known = STANDARD[lang];
      const odd = Object.keys(known).filter((k) => !known[k].includes(String(c.labels[k]).toLowerCase()));
      g.check(odd.length === 0, `[${L}] section names are ones an ATS maps to a standard section (${Object.keys(known).map((k) => c.labels[k]).join(', ')})`, odd.map((k) => `"${c.labels[k]}" (${k}) is not one of: ${known[k].join(', ')}`).join('\n'));

      const entries = expectedEntries(c, lang);
      const spec = {
        pdf, name: c.name, email: c.contact.email, phone: c.contact.phone || '',
        headings: ORDER.map((key) => ({ key, text: c.labels[key] })),
        entries,
        languages: c.languages.map((x) => `${x.name} — ${x.level}`),
        competencies: c.competencies.map((x) => x.items),
      };
      const specFile = path.join(tmp, `${lang}.json`);
      fs.writeFileSync(specFile, JSON.stringify(spec));
      let result;
      try {
        result = JSON.parse(execFileSync('python', ['-I', path.join(TOOLS, 'ats_sim.py'), specFile], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 }));
      } catch (e) {
        const err = String(e.stderr || e.message).trim().split('\n').slice(-4).join('\n');
        g.fail(`[${L}] the ATS simulator could not run${/pdfminer/.test(err) ? ' — install its dependency: python -m pip install pdfminer.six==20250324' : ''}`, err);
        continue;
      }
      g.check(result.readers.length === READERS && result.readers.every((r) => !r.error && r.chars > 2500), `[${L}] all ${READERS} extractors read the PDF (each returns the whole document's text)`,
        result.readers.map((r) => `${r.reader}: ${r.error || r.chars + ' chars'}`).join('\n'));

      for (const r of result.readers) {
        if (r.error) continue;
        const tag = `[${L}] ${r.reader}`;
        g.check(r.nameOk && r.emailOk && r.phoneOk, `${tag}: the name is the first line; e-mail and phone are found`, `first line "${r.firstLine}"; e-mail ${r.emailOk ? 'found' : 'NOT found'}; phone ${r.phoneOk ? 'found' : 'NOT found'}`);
        g.check(!r.headings.missing.length && !r.headings.outOfOrder.length, `${tag}: the ${r.headings.total} section headings are standalone lines, in order`,
          [r.headings.missing.length ? `not a standalone line: ${r.headings.missing.join(', ')}` : '', r.headings.outOfOrder.length ? `out of order: ${r.headings.outOfOrder.join(', ')}` : ''].filter(Boolean).join('\n'));
        g.check(!r.entries.missing.length && !r.entries.outOfOrder.length, `${tag}: all ${r.entries.total} dated entries keep title and date ${r.mode === 'lines' ? 'on one line' : 'together'}, in document order`,
          [...r.entries.missing.map((t) => `title and date not together: ${t}`), ...r.entries.outOfOrder.map((t) => `out of order: ${t}`)].slice(0, 5).join('\n'));
        g.check(r.languagesOk && !r.skills.missing.length, `${tag}: all ${r.languages.total} languages keep "language — level" together and all ${r.skills.total} listed skills read as plain words`,
          [r.languagesOk ? '' : `language entry broken or not separated by "; ": ${r.languages.missing.join(' | ') || 'the list'}`, r.skills.missing.length ? `skills not found as plain text: ${r.skills.missing.slice(0, 8).join(', ')}` : ''].filter(Boolean).join('\n'));
      }
    }
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true });
  }
  return g;
}
