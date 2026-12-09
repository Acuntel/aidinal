'use strict';
// The task notes Claude Code writes in a session's transcript when a background task reports: a queued_command
// attachment whose commandMode is task-notification, holding <task-notification> with task-id, tool-use-id,
// output-file, status, summary and, for a Monitor's line, event. A note without a status (a Monitor event) says the task
// is still running and never ends it. Pure.
const path = require('path');

const ID = /^[A-Za-z0-9_-]{1,128}$/;
const STATUS = /^[a-z_]{1,20}$/;
const PATH_MAX = 1024;
const SUMMARY_MAX = 300;
const EVENT_MAX = 200;
const NOTE_MAX = 64 * 1024;
const OPEN = '<task-notification>';

const str = v => (typeof v === 'string' ? v : '');
const isObj = v => Boolean(v) && typeof v === 'object' && !Array.isArray(v);
const oneLine = (s, max) => str(s).replace(/\s+/g, ' ').trim().slice(0, max);

// The prompt of a task-notification attachment, as text or as text parts.
function promptOf(record) {
  if (!isObj(record) || record.type !== 'attachment' || !isObj(record.attachment)) return '';
  const a = record.attachment;
  if (a.type !== 'queued_command' || a.commandMode !== 'task-notification') return '';
  if (typeof a.prompt === 'string') return a.prompt;
  if (!Array.isArray(a.prompt)) return '';
  return a.prompt.filter(p => isObj(p) && p.type === 'text').map(p => str(p.text)).join('\n');
}

function tagOf(text, name) {
  const m = new RegExp(`<${name}>([\\s\\S]*?)</${name}>`).exec(text);
  return m ? m[1].trim() : '';
}

const timeOf = record => {
  const at = Date.parse(str(record.attachment.timestamp) || str(record.timestamp));
  return Number.isFinite(at) ? at : 0;
};

/**
 * One task note, or null when the record is not one or names no task.
 * @param {object} record one parsed line of a session transcript
 * @returns {{taskId: string, toolUseId: string, outputFile: string, status: string, event: string, summary: string, at: number}|null}
 */
function parse(record) {
  const text = promptOf(record).slice(0, NOTE_MAX);
  if (!text.includes(OPEN)) return null;
  const taskId = tagOf(text, 'task-id');
  if (!ID.test(taskId)) return null;
  const toolUseId = tagOf(text, 'tool-use-id');
  const outputFile = tagOf(text, 'output-file');
  const status = tagOf(text, 'status').toLowerCase();
  return {
    taskId,
    toolUseId: ID.test(toolUseId) ? toolUseId : '',
    outputFile: outputFile.length <= PATH_MAX && path.isAbsolute(outputFile) ? outputFile : '',
    status: STATUS.test(status) ? status : '',
    event: oneLine(tagOf(text, 'event'), EVENT_MAX),
    summary: oneLine(tagOf(text, 'summary'), SUMMARY_MAX),
    at: timeOf(record),
  };
}

module.exports = { parse };
