/**
 * The Google Apps Script that makes the Sunday announcements doc (#376).
 *
 * It runs in the EDITOR'S own Google account (script.google.com), so the doc
 * is theirs and tee-admin never holds a Google login. Each Sunday at 6am
 * Toronto time it asks tee-admin for that Sunday's announcements and writes
 * them into "Announcements, {Mon D, YYYY}" in their folder. tee-admin decides
 * every word; the script only writes paragraphs.
 *
 * This is the only copy of the script: the ecclesia's admin page shows it with
 * the site address (and, right after a key is made, the key) filled in.
 * Listed in EXTERNAL_CHANGES.md: a change here only reaches an editor when
 * they paste the new version.
 */

export const KEY_PLACEHOLDER = 'PASTE-YOUR-KEY-HERE'

const TEMPLATE = String.raw`/**
 * Sunday announcements for __ECCLESIA__, made by tee-admin.
 *
 * One-time setup: paste your key below (tee-admin shows it when you make it),
 * choose "setup" in the toolbar and press Run, then allow access.
 * setup() makes this Sunday's doc right away, and then one every Sunday at 6am.
 */
const TEE_ADMIN_URL = '__SITE_URL__';
const ANNOUNCEMENTS_KEY = '__KEY__';

function setup() {
  const props = PropertiesService.getScriptProperties();
  if (ANNOUNCEMENTS_KEY && ANNOUNCEMENTS_KEY !== '${KEY_PLACEHOLDER}') {
    props.setProperty('ANNOUNCEMENTS_KEY', ANNOUNCEMENTS_KEY);
  }
  props.setProperty('TEE_ADMIN_URL', TEE_ADMIN_URL);
  if (!props.getProperty('ANNOUNCEMENTS_KEY')) {
    throw new Error('Paste your key into ANNOUNCEMENTS_KEY at the top, then run setup again.');
  }
  // One weekly trigger, however often setup is run.
  ScriptApp.getProjectTriggers().forEach(function (t) {
    if (t.getHandlerFunction() === 'createSundayAnnouncements') ScriptApp.deleteTrigger(t);
  });
  ScriptApp.newTrigger('createSundayAnnouncements')
    .timeBased()
    .onWeekDay(ScriptApp.WeekDay.SUNDAY)
    .atHour(6)
    .inTimezone('America/Toronto')
    .create();
  createSundayAnnouncements();
}

function createSundayAnnouncements() {
  const props = PropertiesService.getScriptProperties();
  const url = props.getProperty('TEE_ADMIN_URL') || TEE_ADMIN_URL;
  const key = props.getProperty('ANNOUNCEMENTS_KEY');
  if (!key) throw new Error('No key saved yet: run setup first.');

  const res = UrlFetchApp.fetch(url + '/api/announcements/sunday-doc', {
    headers: { Authorization: 'Bearer ' + key },
    muteHttpExceptions: true,
  });
  if (res.getResponseCode() !== 200) {
    throw new Error('tee-admin answered ' + res.getResponseCode() + ': ' + res.getContentText().slice(0, 300));
  }
  const doc = JSON.parse(res.getContentText());
  const folder = announcementsFolder(doc.folderId, doc.folderName);

  // Already made for this Sunday (e.g. setup was run again): leave it alone.
  const existing = folder.getFilesByName(doc.title);
  while (existing.hasNext()) {
    if (!existing.next().isTrashed()) return;
  }

  const created = DocumentApp.create(doc.title);
  const body = created.getBody();
  doc.paragraphs.forEach(function (p, i) {
    const text = p.style === 'blank' ? '' : p.text;
    const para = i === 0 ? body.getParagraphs()[0].setText(text) : body.appendParagraph(text);
    para.setHeading(DocumentApp.ParagraphHeading.NORMAL);
    if (text) para.editAsText().setBold(p.style === 'bold');
  });
  created.saveAndClose();
  DriveApp.getFileById(created.getId()).moveTo(folder);
}

/** The folder by id when one is set; else the named folder at the top of My Drive, made if missing. */
function announcementsFolder(folderId, folderName) {
  if (folderId) return DriveApp.getFolderById(folderId);
  const root = DriveApp.getRootFolder();
  const found = root.getFoldersByName(folderName);
  while (found.hasNext()) {
    const f = found.next();
    if (!f.isTrashed()) return f;
  }
  return root.createFolder(folderName);
}
`

/** A JS single-quoted string literal's inside, safely. */
function quoted(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'").replace(/[\r\n]+/g, ' ')
}

export function appsScriptSource(opts: { siteUrl: string; ecclesia: string; key?: string }): string {
  return TEMPLATE.replace('__ECCLESIA__', opts.ecclesia.replace(/\*\//g, '* /').replace(/[\r\n]+/g, ' '))
    .replace('__SITE_URL__', quoted(opts.siteUrl.replace(/\/+$/, '')))
    .replace('__KEY__', quoted(opts.key ?? KEY_PLACEHOLDER))
}
